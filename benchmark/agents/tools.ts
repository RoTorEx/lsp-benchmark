// The tool under test for one run: started fresh, warmed by one trial call, stopped afterwards.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { SAME_SERVER, LANE, repos, TOOLS, WARM, workspace, type Group } from './config.ts';
import { relay } from './relay.ts';

const run = promisify(execFile);
/** Every copy of every repository has its own port, so that servers can run side by side. */
const portOf = (repo: string) => 24400 + 10 * repos().findIndex(({ name }) => name === repo) + LANE;
const START_MINUTES = 15;
export const BASE_PATH = [path.join(TOOLS, 'bin'), '/opt/homebrew/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':');
const NAV = path.join(TOOLS, 'lsp-nav/bin');
const RUST = path.join(TOOLS, 'rust');
const isRust = (repo: string) => repos().find(({ name }) => name === repo)!.language === 'Rust';
/** For the agents' own commands: `swift` that never asks for the keychain, and `yarn` as the project itself carries it. The servers are not started with them. */
const OWN_COMMANDS: Record<string, string> = { openactual: 'yarn-bin' };
export const agentPath = (repo: string, first = ''): string =>
  first + (repos().find(({ name }) => name === repo)!.language === 'Swift' ? `${path.join(TOOLS, 'swift-bin')}:` : '') + (OWN_COMMANDS[repo] ? `${path.join(TOOLS, OWN_COMMANDS[repo])}:` : '') + shellEnv(repo).PATH;
/** The same Rust toolchain and downloaded packages for the shell of every group and for both tools. */
/** Its build with full debug information is too large for three copies. Agents and both servers get the same setting, or each would build everything again. */
const SMALL_DEBUG = new Set(['openlapce', 'opengoose']);
/** Goose names an older Rust in rust-toolchain.toml. It gets the shared one like every other project, for agents and both servers. */
const TOOLCHAIN: Record<string, string> = { opengoose: '1.100.1' };
const extraEnv = (repo: string): Record<string, string> => ({
  ...(SMALL_DEBUG.has(repo) && { CARGO_PROFILE_DEV_DEBUG: '0' }),
  ...(TOOLCHAIN[repo] && { RUSTUP_TOOLCHAIN: TOOLCHAIN[repo] }),
});
export const shellEnv = (repo: string): Record<string, string> =>
  isRust(repo)
    ? { PATH: `${RUST}/cargo/bin:${BASE_PATH}`, RUSTUP_HOME: `${RUST}/rustup`, CARGO_HOME: `${RUST}/cargo`, CARGO_NET_OFFLINE: 'true', ...extraEnv(repo) }
    : { PATH: BASE_PATH };
const navEnv = (repo: string): Record<string, string> => ({
  LSP_NAV_STATE_DIR: path.join(TOOLS, 'state'),
  LSP_NAV_IDLE_MS: String(3 * 3_600_000),
  ...(SAME_SERVER.has(repo) && { LSP_NAV_BACKEND: 'typescript-language-server' }), // tsserver 5.9.3, as in Serena.
});

export type Prepared = {
  env: Record<string, string>;
  mcp: object;
  allow: string[];
  warm: { ms: number; found: number } | undefined;
  /** False when the server died, for example because the memory guard ended it. */
  alive(): Promise<boolean>;
  stop(): Promise<void>;
};

const nothing: Prepared = { env: {}, mcp: {}, allow: [], warm: undefined, alive: async () => true, stop: async () => {} };

/** A server may answer from half an index without saying so: ask until the number is there and stays the same. */
async function complete(least: number, ask: () => Promise<number>): Promise<number> {
  const end = Date.now() + START_MINUTES * 60_000;
  for (let before = -1; ; ) {
    const found = await ask();
    if (found >= least && found === before) return found;
    if (Date.now() > end) throw new Error(`the index is not complete: ${found} references instead of ${least}`);
    if (found < least) await new Promise((resolve) => setTimeout(resolve, 5000));
    before = found;
  }
}

async function lspNav(repo: string): Promise<Prepared> {
  const root = workspace('B', repo);
  const env = { ...process.env, ...navEnv(repo), GOMEMLIMIT: '6GiB', ...shellEnv(repo), PATH: `${NAV}:${shellEnv(repo).PATH}` };
  const call = (...args: string[]) =>
    run(path.join(NAV, 'lsp-nav'), [...args, '--root', root], { env, timeout: START_MINUTES * 60_000 }).then(({ stdout }) => stdout);
  await call('stop');
  const { type, member, file, least = 1 } = WARM[repo];
  const started = performance.now();
  const found = await complete(least, async () => Number(/^(\d+) refs?/.exec(await call('refs', type ? `${type}.${member}` : member, '--file', file))?.[1] ?? 0));
  const servers = async () => /pid \d+, server pid \d+/.exec(await call('status'))?.[0];
  const before = await servers();
  return {
    env: { ...navEnv(repo), PATH: agentPath(repo, `${NAV}:`) },
    mcp: {},
    allow: [],
    warm: { ms: performance.now() - started, found },
    alive: async () => (await servers()) === before,
    stop: async () => void (await call('stop')),
  };
}

async function serena(repo: string, log: string): Promise<Prepared> {
  const root = workspace('C', repo);
  const out = fs.openSync(log, 'w');
  const socket = path.join(TOOLS, `state/sourcekit-${portOf(repo)}.sock`);
  const isSwift = repos().find(({ name }) => name === repo)!.language === 'Swift';
  const closeRelay = isSwift ? relay(socket, root, (await run('/usr/bin/xcrun', ['--find', 'sourcekit-lsp'])).stdout.trim()) : () => {};
  const env = { ...process.env, SOURCEKIT_SOCKET: socket, ...(isRust(repo) && { RUST_HOME: RUST, ...extraEnv(repo) }) };
  const child = spawn(path.join(TOOLS, 'serena/start.sh'), [root, String(portOf(repo))], { cwd: root, env, detached: true, stdio: ['ignore', out, out] });
  const stop = async () => {
    closeRelay();
    const gone = new Promise((resolve) => child.once('exit', resolve));
    if (child.exitCode !== null) return;
    process.kill(-child.pid!, 'SIGTERM');
    const killer = setTimeout(() => process.kill(-child.pid!, 'SIGKILL'), 15_000);
    await gone;
    clearTimeout(killer);
  };
  const url = `http://127.0.0.1:${portOf(repo)}/mcp`;
  try {
    const { type, member, file, least: all = 1, leastSerena: least = all } = WARM[repo];
    const probe = [path.join(TOOLS, 'serena/warm.py'), url, type ? `${type}/${member}` : member, file];
    const started = performance.now();
    const found = await complete(least, async () => {
      const { stdout } = await run(path.join(TOOLS, 'serena/venv/bin/python'), probe, { timeout: START_MINUTES * 60_000 });
      return JSON.parse(stdout).found;
    });
    return { env: {}, mcp: { serena: { type: 'http', url } }, allow: ['mcp__serena'], warm: { ms: performance.now() - started, found }, alive: async () => child.exitCode === null && child.signalCode === null, stop };
  } catch (error) {
    await stop();
    const lines = ((error as any).stderr ?? (error as Error).message).split('\n').filter((line: string) => /\w/.test(line));
    throw new Error(`Serena did not answer: ${lines.at(-1)}`);
  }
}

export const prepare = (group: Group, repo: string, log: string): Promise<Prepared> =>
  group === 'A' ? Promise.resolve(nothing) : group === 'B' ? lspNav(repo) : serena(repo, log);

const LSP_NAV_SEARCH = /\blsp-nav\s+(def|refs|impls|hover|outline)\b/g;
const SERENA_SEARCH = /\bs\.lsp\.(find_\w+|get_symbols_overview)\b/g;

/** Calls that searched the code with the tool, and the questions in them. Reading its manual, editing and checking for errors are not searches. */
export function toolUses(group: Group, calls: { name: string; input: any }[]): { calls: number; questions: number } {
  const texts = calls.flatMap(({ name, input }) =>
    group === 'B' && name === 'Bash' ? [input.command.match(LSP_NAV_SEARCH)]
    : group === 'C' && name === 'mcp__serena__serena_repl' ? [(input.code ?? '').match(SERENA_SEARCH)]
    : [],
  ); // prettier-ignore
  const found = texts.filter((match) => match !== null);
  return { calls: found.length, questions: found.reduce((sum, match) => sum + match.length, 0) };
}
