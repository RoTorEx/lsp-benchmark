// The navigation commands. Each returns plain data; cli.ts renders it.
import fs from 'node:fs';
import path from 'node:path';
import { bareName, kindOf, lineOf, QueryError, Resolver, type Target } from './resolve.ts';
import type { DocumentSymbol, Location, Position, Session } from './session.ts';

export type Query = {
  command: string;
  symbol?: string;
  file?: string;
  kind?: string;
  max?: number;
  includeDecl?: boolean;
};
/** `line` and `col` are 1-based, like editors and ripgrep. */
export type Hit = { path: string; line: number; col: number; text: string; [extra: string]: unknown };
export type Answer = { target?: string; total: number; results: Hit[]; warnings: string[]; [extra: string]: unknown };

const SIGNATURE_LINES = 5;
const MAX_LINE = 160;
const MAX_HOVER_LINES = 20;
const MAX_JSDOC_LINES = 4;
const MAX_DESCRIBED = 5; // def and hover describe a few same-named symbols instead of failing.
const OUTLINE_CHILDREN = new Set([2, 3, 5, 10, 11]);

// Servers also report `this`, array literals and import or export specifiers of the right type.
const DECLARATION = /\b(class|function\s*\*?|const|let|var)\s+$/;
const IMPLEMENTING_EXPRESSION = /^(\{|\(|<|async\b|function\b|class\b|[\w$]+\s*=>)/;

/** Text before a name inside a doc tag, such as {@link Name}. Servers count those as references. */
const DOC_TAG = /(\/\*\*|^\s*\*).*@\w+/;

const clip = (text: string) => (text.length > MAX_LINE ? `${text.slice(0, MAX_LINE - 1)}…` : text);
const keyOf = (file: string, at: Position) => `${file}:${at.line}:${at.character}`;
const keysOf = (targets: Target[]) => new Set(targets.flatMap((t) => t.positions.map((at) => keyOf(t.file, at))));
const byPlace = (a: Hit, b: Hit) => (a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line || a.col - b.col);

export class Queries {
  private session: Session;
  private resolver: Resolver;

  constructor(session: Session) {
    this.session = session;
    this.resolver = new Resolver(session);
  }

  async run(query: Query): Promise<Answer> {
    const { command } = query;
    if (query.file) query.file = this.checkedFile(query.file);
    if (command === 'outline') return this.outline(query.file!);
    if (command === 'check') return this.check(query.file);
    const targets = await this.resolver.resolve(query.symbol!, query.file, query.kind);
    if (command === 'def') return this.def(targets);
    if (command === 'hover') return this.hover(targets);
    if (targets.length > 1)
      throw new QueryError(`${query.symbol} is ambiguous; add --file, --kind or Class.member`, 3, targets);
    return command === 'refs' ? this.refs(targets[0], query.includeDecl ?? false) : this.impls(targets[0]);
  }

  private checkedFile(file: string): string {
    const absolute = path.resolve(this.session.workspace.root, file);
    const real = fs.existsSync(absolute) ? fs.realpathSync(absolute) : absolute;
    const relative = path.relative(this.session.workspace.root, real);
    if (relative.startsWith('..')) throw new QueryError(`${file} is outside ${this.session.workspace.root}`, 2);
    if (!fs.existsSync(real)) throw new QueryError(`no such file: ${file}`, 2);
    return relative;
  }

  private inDocTag(file: string, at: Position): boolean {
    return DOC_TAG.test(lineOf(this.session.text(file), at.line).slice(0, at.character));
  }

  private hit(file: string, at: Position): Hit {
    const text = clip(lineOf(this.session.text(file), at.line).trim());
    return { path: file, line: at.line + 1, col: at.character + 1, text };
  }

  private describe(target: Target): string {
    const [at] = target.positions;
    const inherited = target.inheritedBy ? `, inherited by ${target.inheritedBy}` : '';
    return `${target.name} (${target.kind} ${target.file}:${at.line + 1}:${at.character + 1}${inherited})`;
  }

  /** Hits in ignored or installed files are noise to an agent, and depend on what happens to be loaded. */
  private tracked(locations: Location[]): Location[] {
    const unique = new Map<string, Location>();
    let hidden = 0;
    for (const location of locations) {
      if (this.session.workspace.files.has(location.file)) unique.set(keyOf(location.file, location.range.start), location);
      else hidden++;
    }
    if (hidden) this.session.log(`hid ${hidden} hits in ignored or installed files`);
    return [...unique.values()];
  }

  private async locate(method: string, target: Target, extra?: object): Promise<Location[]> {
    const found = await Promise.all(
      target.probes.map((at) => this.session.locations(method, target.file, at, extra)),
    );
    return this.tracked(found.flat());
  }

  private def(targets: Target[]): Answer {
    const results = targets.map((target) => {
      const [at] = target.positions;
      const lines = this.session.text(target.file).split('\n');
      const end = Math.max(target.range.end.line, at.line);
      const signature = lines.slice(at.line, Math.min(end + 1, at.line + SIGNATURE_LINES)).map(clip);
      return {
        ...this.hit(target.file, at),
        name: target.name,
        kind: target.kind,
        endLine: end + 1,
        ...(target.inheritedBy && { inheritedBy: target.inheritedBy }),
        signature,
      };
    });
    return { total: results.length, results: results.sort(byPlace), warnings: [] };
  }

  private async hover(targets: Target[]): Promise<Answer> {
    const results: Hit[] = [];
    for (const target of targets.slice(0, MAX_DESCRIBED)) {
      const [at] = target.positions;
      this.session.openFile(target.file);
      const hover = await this.session.client!.request('textDocument/hover', {
        textDocument: { uri: this.session.uri(target.file) },
        position: at,
      });
      const markdown: string = hover?.contents?.value ?? '';
      const [, signature = '', docs = ''] = /```\w*\n([\s\S]*?)\n```([\s\S]*)/.exec(markdown) ?? [];
      const type = signature.split('\n');
      const jsdoc = docs.split('\n').map((line) => line.trim()).filter(Boolean);
      results.push({
        ...this.hit(target.file, at),
        name: target.name,
        kind: target.kind,
        type: [...type.slice(0, MAX_HOVER_LINES), ...(type.length > MAX_HOVER_LINES ? ['…'] : [])].join('\n'),
        docs: jsdoc.slice(0, MAX_JSDOC_LINES).map(clip).join('\n'),
      });
    }
    return { total: targets.length, results, warnings: [] };
  }

  private async refs(target: Target, includeDecl: boolean): Promise<Answer> {
    const name = target.name.split('.').at(-1)!;
    await this.session.cover(name);
    const found = await this.locate('references', target, { context: { includeDeclaration: true } });
    const own = keysOf([target]);
    const kept = found.filter(({ file, range: { start } }) => {
      if (own.has(keyOf(file, start))) return includeDecl;
      return !this.inDocTag(file, start);
    });
    const related = await this.relatedMembers(target);
    if (!related) {
      const results = kept.map((ref) => this.hit(ref.file, ref.range.start)).sort(byPlace);
      return { target: this.describe(target), total: results.length, results, warnings: [] };
    }

    // Servers report every member connected through a shared interface, so a
    // sibling class's method shows up too. Ask what each reference resolves to.
    const results: Hit[] = [];
    let unrelated = 0;
    await Promise.all(
      kept.map(async (ref) => {
        const definitions = await this.session.locations('definition', ref.file, ref.range.start);
        const keys = [keyOf(ref.file, ref.range.start), ...definitions.map((def) => keyOf(def.file, def.range.start))];
        if (keys.some((key) => own.has(key))) results.push(this.hit(ref.file, ref.range.start));
        else {
          const via = keys.map((key) => related.get(key)).find(Boolean);
          if (via) results.push({ ...this.hit(ref.file, ref.range.start), via });
          else unrelated++;
        }
      }),
    );
    if (unrelated) this.session.log(`dropped ${unrelated} references to unrelated members named ${name}`);
    const direct = results.filter((result) => !result.via).length;
    return { target: this.describe(target), total: results.length, direct, results: results.sort(byPlace), warnings: [] };
  }

  /** Positions of the same member on base and derived types, or undefined for non-members. */
  private async relatedMembers(target: Target): Promise<Map<string, string> | undefined> {
    const parts = target.name.split('.');
    const name = parts.pop()!;
    if (!parts.length) return undefined;
    const owners = await this.resolver.resolve(parts.join('.'), target.file).catch(() => []);
    if (!owners.some(({ kind }) => kind === 'class' || kind === 'interface')) return undefined;

    const related = new Map<string, string>();
    const visited = new Set<string>();
    const queue = [...owners];
    for (let owner = queue.pop(); owner; owner = queue.pop()) {
      const key = `${owner.file}:${owner.name}`;
      if (visited.has(key)) continue;
      visited.add(key);
      for (const base of await this.resolver.bases(owner)) {
        queue.push(base);
        const member = await this.resolver.resolve(`${base.name}.${name}`, base.file).catch(() => []);
        for (const item of keysOf(member)) related.set(item, member[0].name);
      }
    }
    for (const { file, range } of await this.locate('implementation', target)) {
      const member = await this.resolver.targetAt({ file, range });
      related.set(keyOf(file, range.start), member?.name ?? `${name} override`);
    }
    return related;
  }

  private async impls(target: Target): Promise<Answer> {
    const own = keysOf([target]);
    const isMember = target.name.includes('.');
    const results = new Map<string, Hit>();
    const covered = new Set<string>();
    // A subclass of an implementation need not mention the interface, so load
    // the projects that name each class found until nothing new turns up.
    for (let names = [target.name.split('.')[0]]; names.length; ) {
      let opened = 0;
      for (const name of names) {
        covered.add(name);
        opened += await this.session.cover(name);
      }
      if (covered.size > names.length && !opened) break;
      names = [];
      for (const { file, range } of await this.locate('implementation', target)) {
        const key = keyOf(file, range.start);
        const line = lineOf(this.session.text(file), range.start.line);
        const isDeclared = isMember || DECLARATION.test(line.slice(0, range.start.character));
        const isExpression = IMPLEMENTING_EXPRESSION.test(line.slice(range.start.character));
        if (own.has(key) || results.has(key) || !(isDeclared || isExpression)) continue;
        results.set(key, this.hit(file, range.start));
        const owner = (await this.resolver.targetAt({ file, range }))?.name.split('.')[0];
        if (owner && !covered.has(owner) && !names.includes(owner)) names.push(owner);
      }
    }
    const warnings =
      this.session.backend.name === 'tsgo'
        ? []
        : ['typescript-language-server may miss implementations outside the declaring project'];
    return { target: this.describe(target), total: results.size, results: [...results.values()].sort(byPlace), warnings };
  }

  private async outline(file: string): Promise<Answer> {
    const text = this.session.text(file);
    const lines = text.split('\n');
    const results: Hit[] = [];
    const visit = (symbols: DocumentSymbol[], depth: number): void => {
      const ordered = [...symbols].sort((a, b) => a.range.start.line - b.range.start.line);
      for (const symbol of ordered) {
        const { line, character } = symbol.selectionRange.start;
        const source = lines[line] ?? '';
        if (/callback$/.test(symbol.name) || /^\s*import\b/.test(source)) continue;
        results.push({
          path: file,
          line: line + 1,
          col: character + 1,
          text: clip(source.trim()),
          name: bareName(symbol),
          kind: kindOf(symbol, text),
          endLine: symbol.range.end.line + 1,
          exported: /^\s*export\b/.test(source),
          depth,
        });
        if (OUTLINE_CHILDREN.has(symbol.kind)) visit(symbol.children ?? [], depth + 1);
      }
    };
    visit(await this.session.symbols(file), 0);
    return { target: file, total: results.length, results, warnings: [] };
  }

  private async check(file?: string): Promise<Answer> {
    const files = file ? [file] : [...this.session.workspace.files.keys()];
    const results: Hit[] = [];
    for (const item of files) {
      this.session.openFile(item);
      for (const { range, code, message } of await this.diagnostics(item)) {
        // After a reference search tsserver reports broken {@link} tags, which tsc never does.
        if (this.inDocTag(item, range.start)) continue;
        const summary = clip(`error TS${code}: ${message.split('\n')[0]}`);
        results.push({ path: item, line: range.start.line + 1, col: range.start.character + 1, text: summary });
      }
    }
    return { target: file ?? 'workspace', total: results.length, results: results.sort(byPlace), warnings: [] };
  }

  private async diagnostics(file: string): Promise<{ range: { start: Position }; code: unknown; message: string }[]> {
    const client = this.session.client!;
    if (this.session.backend.name === 'tsgo') {
      const report = await client.request('textDocument/diagnostic', { textDocument: { uri: this.session.uri(file) } });
      return (report?.items ?? []).filter((item: any) => item.severity === 1);
    }
    const args = { file: path.resolve(this.session.workspace.root, file) };
    const found: any[] = [];
    for (const command of ['syntacticDiagnosticsSync', 'semanticDiagnosticsSync']) {
      const params = { command: 'typescript.tsserverRequest', arguments: [command, args] };
      const response = await client.request('workspace/executeCommand', params);
      found.push(...(response?.body ?? []).filter((item: any) => item.category === 'error'));
    }
    return found.map(({ start, code, text }) => ({
      range: { start: { line: start.line - 1, character: start.offset - 1 } },
      code,
      message: text,
    }));
  }
}

