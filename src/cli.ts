import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { knownRoots, query, status, stop } from './client.ts';
import { findRoot } from './paths.ts';
import type { Hit, Query } from './queries.ts';
import { VERSION } from './version.ts';

const DEFAULT_MAX = 50;
const MAX_CANDIDATES = 10;
const KIND_NAMES = ['interface', 'function', 'class', 'type', 'method', 'property', 'enum', 'const', 'variable'];

const OPTIONS = {
  root: { type: 'string', help: '--root <dir>', text: 'workspace (default: the enclosing repository or worktree)' },
  json: { type: 'boolean', help: '--json', text: 'print one JSON object' },
  verbose: { type: 'boolean', short: 'v', help: '-v, --verbose', text: 'daemon and backend details on stderr' },
  backend: { type: 'string', help: '--backend <name>', text: 'tsgo or typescript-language-server' },
  file: { type: 'string', help: '--file <path>', text: 'file that declares or uses the symbol' },
  kind: { type: 'string', help: '--kind <kind>', text: KIND_NAMES.join(' | ') },
  max: { type: 'string', help: '--max <n>', text: `print at most n results (default ${DEFAULT_MAX})` },
  'include-decl': { type: 'boolean', help: '--include-decl', text: 'also list the declaration itself' },
  all: { type: 'boolean', help: '--all', text: 'every workspace' },
  help: { type: 'boolean', help: '--help', text: 'show help' },
  version: { type: 'boolean', short: 'V', help: '-V, --version', text: 'print the version' },
} as const;
type Option = keyof typeof OPTIONS;

const COMMON: Option[] = ['root', 'json', 'verbose', 'backend', 'help'];
const COMMANDS: Record<string, { args: string; about: string; options: Option[] }> = {
  def: { args: '<symbol>', about: 'where a symbol is declared, with its signature', options: ['file', 'kind', 'max'] },
  refs: { args: '<symbol>', about: 'references to exactly this symbol', options: ['file', 'kind', 'max', 'include-decl'] },
  impls: { args: '<symbol>', about: 'implementations of an interface, class or method', options: ['file', 'kind', 'max'] },
  hover: { args: '<symbol>', about: 'resolved type and JSDoc', options: ['file', 'kind'] },
  outline: { args: '<file>', about: 'symbols in a file with line ranges', options: ['max'] },
  check: { args: '[file]', about: 'type errors in a file or the whole workspace', options: ['max'] },
  status: { args: '', about: 'running daemons', options: [] },
  stop: { args: '', about: 'stop the daemon for this workspace, or all', options: ['all'] },
};

class UsageError extends Error {}

const table = (rows: [string, string][]) => {
  const width = Math.max(...rows.map(([left]) => left.length));
  return rows.map(([left, right]) => `  ${left.padEnd(width)}  ${right}`).join('\n');
};

function help(command?: string): string {
  const describe = (names: Option[]) => table(names.map((name) => [OPTIONS[name].help, OPTIONS[name].text]));
  if (command) {
    const { args, about, options } = COMMANDS[command];
    return `lsp-nav ${command}${args && ` ${args}`} — ${about}\n\nOptions:\n${describe([...options, ...COMMON])}`;
  }
  const commands = Object.entries(COMMANDS).map(([name, { args, about }]): [string, string] => [`${name} ${args}`, about]);
  return [
    'lsp-nav — semantic TypeScript navigation by symbol name',
    `Commands:\n${table(commands)}`,
    'A symbol is Name or Class.member. Run lsp-nav <command> --help for options.',
    `Options:\n${describe([...COMMON, 'version'])}`,
    'Exit codes: 0 found, 1 nothing found, 2 usage, 3 ambiguous symbol, 4 failure',
  ].join('\n\n');
}

const place = ({ path, line, col }: Hit) => `${path}:${line}:${col}`;
const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const indent = (text: string) => text.split('\n').map((line) => `  ${line}`).join('\n');

function render(command: string, answer: any, shown: Hit[]): string {
  const lines: string[] = [];
  const rest = answer.total - shown.length;
  if (command === 'def') {
    for (const hit of shown as any[]) {
      const inherited = hit.inheritedBy ? ` (inherited by ${hit.inheritedBy})` : '';
      lines.push(`${place(hit)}  ${hit.kind} ${hit.name}${inherited}, lines ${hit.line}-${hit.endLine}`);
      lines.push(...hit.signature.map((line: string) => `  ${line}`));
    }
  } else if (command === 'hover') {
    for (const hit of shown as any[]) {
      lines.push(place(hit), indent(hit.type));
      if (hit.docs) lines.push(indent(hit.docs));
    }
  } else if (command === 'outline') {
    for (const hit of shown as any[]) {
      const name = `${hit.exported ? 'export ' : ''}${hit.kind} ${hit.name}`;
      lines.push(`${'  '.repeat(hit.depth)}${name} ${hit.line}${hit.endLine > hit.line ? `-${hit.endLine}` : ''}`);
    }
  } else {
    const nouns: Record<string, string> = { refs: 'ref', impls: 'impl', check: 'error' };
    const via = answer.total - (answer.direct ?? answer.total);
    const split = via ? ` (${answer.direct} direct, ${via} through a base or derived type)` : '';
    lines.push(`${plural(answer.total, nouns[command])}${split}: ${answer.target}`);
    for (const hit of shown) lines.push(`${place(hit)}  ${hit.text}${hit.via ? `  [via ${hit.via}]` : ''}`);
  }
  if (rest > 0) lines.push(`… ${rest} more; raise --max to see them`);
  return lines.join('\n');
}

function parse(argv: string[]) {
  const options = Object.fromEntries(
    Object.entries(OPTIONS).map(([name, option]) => [
      name,
      { type: option.type, ...('short' in option && { short: option.short }) },
    ]),
  ) as Record<string, { type: 'string' | 'boolean'; short?: string }>;
  try {
    return parseArgs({ args: argv, options, allowPositionals: true, strict: true });
  } catch (error) {
    throw new UsageError((error as Error).message.split('. ')[0]);
  }
}

async function showStatus(root: string | undefined, json: boolean): Promise<number> {
  const roots = root ? [root] : knownRoots();
  const daemons = (await Promise.all(roots.map((item) => status(item)))).filter(Boolean);
  if (json) console.log(JSON.stringify({ daemons }));
  else if (!daemons.length) console.log('no daemon running');
  for (const item of json ? [] : daemons)
    console.log(
      `${item.root}\n  pid ${item.pid}, server pid ${item.serverPid ?? 'none'}, ${item.backend}\n` +
        `  ${item.files} files indexed, ${item.rssMb} MB RSS, up ${item.uptimeSeconds} s, ` +
        `stops after ${item.idleTimeoutSeconds} s idle`,
    );
  return 0;
}

async function stopDaemons(roots: string[], json: boolean): Promise<number> {
  const pids = (await Promise.all(roots.map((item) => stop(item)))).filter((pid) => pid !== undefined);
  if (json) console.log(JSON.stringify({ stopped: pids }));
  else console.log(pids.length ? `stopped ${plural(pids.length, 'daemon')}: pid ${pids.join(', ')}` : 'no daemon running');
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parse(argv);
  const flags = values as Partial<Record<Option, any>>;
  if (flags.version) return console.log(VERSION), 0;
  const [command, argument, ...extra] = positionals;
  if (command && !Object.hasOwn(COMMANDS, command)) throw new UsageError(`unknown command "${command}"`);
  if (flags.help) return console.log(help(command)), 0;
  if (!command) throw new UsageError('missing command');

  const spec = COMMANDS[command];
  for (const name of Object.keys(flags) as Option[])
    if (![...spec.options, ...COMMON].includes(name)) throw new UsageError(`${command} does not accept --${name}`);
  if (extra.length || (argument && !spec.args)) throw new UsageError(`unexpected argument "${extra[0] ?? argument}"`);
  if (!argument && spec.args.startsWith('<')) throw new UsageError(`${command} needs ${spec.args}`);
  const max = flags.max === undefined ? DEFAULT_MAX : Number(flags.max);
  if (!Number.isInteger(max) || max < 1) throw new UsageError('--max needs a positive integer');
  if (flags.kind && !KIND_NAMES.includes(flags.kind)) throw new UsageError(`--kind is one of ${KIND_NAMES.join(', ')}`);

  if (command === 'stop' && flags.all) return stopDaemons(knownRoots(), flags.json);
  let root: string;
  try {
    root = fs.realpathSync(flags.root ?? findRoot(process.cwd()));
  } catch {
    if (command === 'stop' && flags.root) root = path.resolve(flags.root); // Its worktree may be gone already.
    else throw new UsageError(`no such directory: ${flags.root}`);
  }
  if (command === 'status') return showStatus(flags.root && root, flags.json);
  if (command === 'stop') return stopDaemons([root], flags.json);
  if (!fs.statSync(root).isDirectory()) throw new UsageError(`not a directory: ${flags.root}`);

  // Accept a path relative to the shell's directory as well as to the root.
  const locate = (file: string) => (!flags.root && fs.existsSync(file) ? path.resolve(file) : file);
  const takesFile = command === 'outline' || command === 'check';
  const file = takesFile ? argument : flags.file;
  const request: Query = {
    command,
    symbol: takesFile ? undefined : argument,
    file: file && locate(file),
    kind: flags.kind,
    includeDecl: flags['include-decl'],
  };
  const response = await query(root, request, flags.backend ?? process.env.LSP_NAV_BACKEND);
  if (flags.verbose) for (const line of response.diagnostics ?? []) console.error(`lsp-nav: ${line}`);
  if (!response.ok) {
    const candidates = (response.candidates ?? []).map((item: any) => ({
      name: item.name,
      kind: item.kind,
      path: item.file,
      line: item.positions[0].line + 1,
    }));
    if (flags.json) console.log(JSON.stringify({ command, error: response.error, candidates }));
    else {
      console.error(`lsp-nav: ${response.error}`);
      for (const item of candidates.slice(0, MAX_CANDIDATES)) console.error(`  ${item.path}:${item.line}  ${item.kind} ${item.name}`);
      if (candidates.length > MAX_CANDIDATES) console.error(`  … ${candidates.length - MAX_CANDIDATES} more`);
    }
    return response.code;
  }
  const { answer, backend } = response;
  const shown = answer.results.slice(0, max);
  for (const warning of answer.warnings) console.error(`lsp-nav: warning: ${warning}`);
  if (flags.json) console.log(JSON.stringify({ command, query: argument, root, backend, shown: shown.length, ...answer, results: shown }));
  else console.log(render(command, answer, shown));
  return answer.total || takesFile ? 0 : 1;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  const usage = error instanceof UsageError;
  console.error(`lsp-nav: ${(error as Error).message}${usage ? '\nRun lsp-nav --help for usage.' : ''}`);
  process.exitCode = usage ? 2 : 4;
}
