// Turns "Class.method" into exact declaration positions, so callers never
// handle line and column numbers.
import type { DocumentSymbol, Location, Position, Range, Session } from './session.ts';
import { wordPattern } from './workspace.ts';

const KINDS: Record<number, string> = {
  2: 'module', 3: 'namespace', 5: 'class', 6: 'method', 7: 'property', 8: 'field', 9: 'constructor', 10: 'enum',
  11: 'interface', 12: 'function', 13: 'variable', 14: 'const', 19: 'object', 22: 'enum member', 26: 'type parameter',
}; // prettier-ignore
const CONTAINERS = new Set([2, 3, 5, 10, 11, 19]);
const MAX_USAGE_PROBES = 40;
const MAX_HERITAGE_DEPTH = 6;

export type Target = {
  name: string; // Qualified: Class.method
  kind: string;
  file: string;
  /** Overloads and merged declarations of one symbol share a target. */
  positions: Position[];
  /** One position per distinct symbol: overloads collapse, a type and a const of one name do not. */
  probes: Position[];
  range: Range;
  inheritedBy?: string;
};

export class QueryError extends Error {
  readonly code: number;
  readonly candidates?: Target[];
  constructor(message: string, code: number, candidates?: Target[]) {
    super(message);
    this.code = code;
    this.candidates = candidates;
  }
}

type Found = { symbol: DocumentSymbol; parents: DocumentSymbol[] };

/** Server names carry decorations: "getOr<T>()" or, for tsserver, "(get) size". */
export const bareName = (symbol: DocumentSymbol) => symbol.name.replace(/^\((get|set)\) /, '').replace(/[<(].*$/s, '');

export const lineOf = (text: string, line: number) => text.split('\n', line + 1)[line] ?? '';

function* walk(symbols: DocumentSymbol[], parents: DocumentSymbol[] = []): Generator<Found> {
  for (const symbol of symbols) {
    yield { symbol, parents };
    yield* walk(symbol.children ?? [], [...parents, symbol]);
  }
}

/** Servers disagree on aliases and constants ("class", "variable"); the source does not. */
export function kindOf(symbol: DocumentSymbol, text: string): string {
  const { line, character } = symbol.selectionRange.start;
  const keyword = /\b(type|const)\s+$/.exec(lineOf(text, line).slice(0, character))?.[1];
  return keyword ?? KINDS[symbol.kind] ?? 'symbol';
}

/** The exact token, because some servers select the whole declaration. */
function snap(symbol: DocumentSymbol, name: string, text: string): Position {
  const { line, character } = symbol.selectionRange.start;
  const offset = wordPattern(name).exec(lineOf(text, line).slice(character))?.index ?? 0;
  return { line, character: character + offset };
}

const contains = (range: Range, at: Position) =>
  (range.start.line < at.line || (range.start.line === at.line && range.start.character <= at.character)) &&
  (range.end.line > at.line || (range.end.line === at.line && range.end.character >= at.character));

export class Resolver {
  private session: Session;
  constructor(session: Session) {
    this.session = session;
  }

  private toTarget({ symbol, parents }: Found, file: string): Target {
    const text = this.session.text(file);
    const owners = parents.filter((parent) => CONTAINERS.has(parent.kind)).map(bareName);
    const name = bareName(symbol);
    const at = snap(symbol, name, text);
    return {
      name: [...owners, name].join('.'),
      kind: kindOf(symbol, text),
      file,
      positions: [at],
      probes: [at],
      range: symbol.range,
    };
  }

  /** Matches of a qualified name in one file: exported scope first, then members, then locals. */
  private async inFile(parts: string[], file: string): Promise<{ target: Target; tier: number }[]> {
    const found: { target: Target; tier: number }[] = [];
    for (const item of walk(await this.session.symbols(file))) {
      if (bareName(item.symbol) !== parts.at(-1)) continue;
      const owners = item.parents.map(bareName);
      const wanted = parts.slice(0, -1);
      if (wanted.some((part, index) => owners[owners.length - wanted.length + index] !== part)) continue;
      const nested = item.parents.some((parent) => !CONTAINERS.has(parent.kind));
      const tier = nested ? 2 : item.parents.length > wanted.length ? 1 : 0;
      const target = this.toTarget(item, file);
      const same = found.find((other) => other.target.name === target.name && other.tier === tier);
      if (same) absorb(same.target, target);
      else found.push({ target, tier });
    }
    return found;
  }

  private async inFiles(parts: string[], files: string[], kind?: string, minTier = 0): Promise<Target[]> {
    const found = (await Promise.all(files.map((file) => this.inFile(parts, file))))
      .flat()
      .filter(({ tier }) => tier >= minTier)
      .filter(({ target }) => !kind || target.kind === kind);
    const best = Math.min(...found.map(({ tier }) => tier));
    return found.filter(({ tier }) => tier === best).map(({ target }) => target);
  }

  /** The declaration that encloses a location reported by the server. */
  async targetAt({ file, range }: Location): Promise<Target | undefined> {
    let best: Found | undefined;
    for (const item of walk(await this.session.symbols(file)))
      if (contains(item.symbol.selectionRange, range.start)) best = item;
    return best && this.toTarget(best, file);
  }

  async resolve(query: string, file?: string, kind?: string): Promise<Target[]> {
    const parts = query.split('.');
    if (!parts.every((part) => /^[\w$#]+$/.test(part)))
      throw new QueryError(`"${query}" is not a symbol name; use Name or Class.member`, 2);
    const targets = file ? await this.fromFile(parts, file, kind) : await this.fromWorkspace(parts, kind);
    if (targets.length) return targets;
    const scope = file ? ` visible in ${file}` : '';
    throw new QueryError(`no ${kind ?? 'symbol'} named ${query}${scope}`, 1);
  }

  private async fromFile(parts: string[], file: string, kind?: string): Promise<Target[]> {
    const declared = await this.inFiles(parts, [file], kind);
    if (declared.length) return declared;
    return (await this.inherited(parts, [file])) ?? (await this.fromUsage(parts, file, kind));
  }

  private async fromWorkspace(parts: string[], kind?: string): Promise<Target[]> {
    const { workspace } = this.session;
    const [first] = parts;
    const name = parts.at(-1)!;
    // Reading declarations out of cached text is complete and loads nothing.
    // workspace/symbol only sees loaded projects and stops at 256 matches.
    const declares = wordPattern(first);
    const keyword = new RegExp(
      `\\b(?:class|interface|type|enum|function\\s*\\*?|const|let|var|namespace|module)\\s+${declares.source}`,
    );
    const files = workspace.matching(first, keyword);
    const declared = await this.inFiles(parts, files, kind);
    if (parts.length > 1) {
      if (declared.length) return declared;
      const inherited = await this.inherited(parts, files);
      if (inherited) return inherited;
    } else {
      const members = new RegExp(
        `(?:^|[;{,(])\\s*(?:(?:public|private|protected|static|abstract|async|readonly|override|declare|get|set)\\s+|\\*\\s*)*` +
          `${declares.source}\\s*[?!]?\\s*[(:<=;]`,
        'm',
      );
      // An exported declaration is what a bare name means. A file-private one
      // competes with members of the same name, so report the ambiguity.
      const topLevel = declared.filter((target) => target.name === name);
      const exported = topLevel.filter((target) =>
        target.positions.some((at) => /^\s*export\b/.test(lineOf(this.session.text(target.file), at.line))),
      );
      if (exported.length) return exported;
      const found = [...topLevel, ...(await this.inFiles(parts, workspace.matching(name, members), kind, 1))];
      if (found.length) return found;
    }
    return this.fromIndex(parts, kind);
  }

  /** `Sub.method` where the member is declared by a base class or interface. */
  private async inherited(parts: string[], files: string[], depth = 0): Promise<Target[] | undefined> {
    if (parts.length < 2 || depth > MAX_HERITAGE_DEPTH) return undefined;
    for (const owner of await this.inFiles(parts.slice(0, -1), files)) {
      for (const base of await this.bases(owner)) {
        const baseParts = [...base.name.split('.'), parts.at(-1)!];
        const own = await this.inFiles(baseParts, [base.file]);
        const found = own.length ? own : await this.inherited(baseParts, [base.file], depth + 1);
        if (found) return found.map((target) => ({ ...target, inheritedBy: owner.name }));
      }
    }
    return undefined;
  }

  /** Direct base classes and interfaces, read from the heritage clause. */
  async bases(owner: Target): Promise<Target[]> {
    if (owner.kind !== 'class' && owner.kind !== 'interface') return [];
    const lines = this.session.text(owner.file).split('\n');
    const found: Target[] = [];
    for (const start of owner.positions) {
      let depth = 0; // Type arguments are not bases.
      let inClause = false;
      scan: for (let line = start.line; line <= owner.range.end.line || line === start.line; line++) {
        const text = lines[line] ?? '';
        const tokens = /[\w$]+|=>|[<>{]/g;
        tokens.lastIndex = line === start.line ? start.character : 0;
        for (let token = tokens.exec(text); token; token = tokens.exec(text)) {
          if (token[0] === '<') depth++;
          else if (token[0] === '>') depth--;
          else if (depth > 0) continue;
          else if (token[0] === '{') break scan;
          else if (token[0] === 'extends' || token[0] === 'implements') inClause = true;
          else if (inClause && token[0] !== '=>') {
            const at = { line, character: token.index };
            for (const location of await this.session.locations('definition', owner.file, at)) {
              const base = await this.targetAt(location);
              if (base) found.push(base);
            }
          }
        }
      }
    }
    return found;
  }

  /** `--file` may name a file that only uses the symbol: follow a usage to its declaration. */
  private async fromUsage(parts: string[], file: string, kind?: string): Promise<Target[]> {
    const lines = this.session.text(file).split('\n');
    const pattern = wordPattern(parts.at(-1)!, 'g');
    let probes = 0;
    for (const [line, text] of lines.entries()) {
      for (const match of text.matchAll(pattern)) {
        if (++probes > MAX_USAGE_PROBES) return [];
        const at = { line, character: match.index };
        const targets: Target[] = [];
        for (const location of await this.session.locations('definition', file, at)) {
          const target = await this.targetAt(location);
          if (!target || (kind && target.kind !== kind)) continue;
          if (`.${target.name}`.endsWith(`.${parts.join('.')}`)) targets.push(target);
        }
        if (targets.length) return merge(targets);
      }
    }
    return [];
  }

  /** Last resort for declarations the text patterns miss, such as destructured exports. */
  private async fromIndex(parts: string[], kind?: string): Promise<Target[]> {
    const name = parts.at(-1)!;
    await this.session.cover(name);
    const symbols: any[] = (await this.session.client!.request('workspace/symbol', { query: name })) ?? [];
    const files = new Set(
      symbols.filter((symbol) => bareName(symbol) === name).map((symbol) => this.session.file(symbol.location.uri)),
    );
    return this.inFiles(parts, [...files].filter((file) => this.session.workspace.files.has(file)), kind);
  }
}

function absorb(target: Target, other: Target): void {
  target.positions.push(...other.positions);
  if (other.kind !== target.kind) target.probes.push(...other.probes);
}

function merge(targets: Target[]): Target[] {
  const merged = new Map<string, Target>();
  for (const target of targets) {
    const key = `${target.file}\0${target.name}`;
    const same = merged.get(key);
    if (same) absorb(same, target);
    else merged.set(key, target);
  }
  return [...merged.values()];
}
