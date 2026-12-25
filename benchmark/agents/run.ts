// One command runs one ticket with one fresh agent of one group:
//   node benchmark/agents/run.ts <A|B|C>            the next open ticket of the group
//   node benchmark/agents/run.ts <A|B|C> <task-id>  this ticket
//   node benchmark/agents/run.ts <A|B|C> --status   what is done and what is open
//   node benchmark/agents/run.ts <A|B|C> --check <repository>  ask an agent what it can see and reach
// Exit codes: 0 done, 10 nothing left, 20 spoiled and to be repeated, 30 stop: subscription limit, 1 failure.
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { CLOSED, EFFORT, EMPTY_HOME, folderOf, HOME, isGroup, pristine, PROOF, prompt, RUNS, runsOf, tasks, TOOLS, WARM, WORK, workspace, type Group, type Task } from './config.ts';
import { agentPath, prepare, shellEnv, toolUses } from './tools.ts';

const MIN_FREE_GB = 15;
const MAX_LOAD = 8;
const MIN_BATTERY = 30;
/** An agent that has given its result may still hold a background command. It gets this long to end by itself. */
const GRACE_MS = 10_000;
/** queue.ts decides what runs together and checks the machine. */
const IN_QUEUE = process.env.NAV_MATRIX_QUEUE !== undefined;
const FULL_BUILD_SECONDS = 100;
const LIMIT = /usage limit|limit reached|hit your limit|rate.?limit|quota/i;
const sleep = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));
const read = (file: string) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined);

/**
 * void: a fault of the experiment touched every group of the ticket, so all its runs are repeated, whatever they gave.
 * replaced: finished and scored, but the tool of this one group was not set up as its documentation says; the repeat counts, whatever it gives.
 */
type Status = 'done' | 'tool-unused' | 'spoiled' | 'limit' | 'void' | 'replaced';
export type Attempt = { status: Status; reason?: string; [measure: string]: unknown };

const folder = (group: Group, task: Task, attempt: number) => path.join(RUNS, group, `${task.id}.${attempt}`);
const attempts = (group: Group, task: Task): Attempt[] => {
  const found: Attempt[] = [];
  for (let n = 1; fs.existsSync(folder(group, task, n)); n++)
    // A folder without a result is a run that was cut off by a crash or a restart.
    found.push(read(path.join(folder(group, task, n), 'result.json')) ?? { status: 'spoiled', reason: 'interrupted' });
  return found;
};
/** Which attempts count. A run in which the agent ignored its tool is repeated once; if the repeat ignores it too, the repeat counts.
 *  This holds for each planned run, so a ticket that every group works on twice still gets its second run. */
export function counting(list: { status: string }[], task: Task): number[] {
  const found: number[] = [];
  let ignored = false;
  list.forEach(({ status }, index) => {
    if (status === 'done' || (status === 'tool-unused' && ignored)) {
      found.push(index);
      ignored = false;
    } else if (status === 'tool-unused') ignored = true;
  });
  return found.slice(0, runsOf(task));
}
const finished = (list: Attempt[], task: Task) => counting(list, task).length >= runsOf(task);

export function freeGb(): number {
  const { bavail, bsize } = fs.statfsSync(os.homedir());
  return (bavail * bsize) / 2 ** 30;
}

/** Percent left, or undefined on mains power. */
export function battery(): number | undefined {
  const text = execFileSync('/usr/bin/pmset', ['-g', 'batt'], { encoding: 'utf8' });
  return text.includes("'Battery Power'") ? Number(/(\d+)%/.exec(text)?.[1] ?? 0) : undefined;
}

/** Two language servers at once do not fit in 16 GB, so groups B and C take turns. */
async function serverTurn(group: Group): Promise<() => void> {
  if (group === 'A' || IN_QUEUE) return () => {};
  const lock = path.join(HOME, 'server.lock');
  for (let waited = 0; ; waited++) {
    try {
      fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
      return () => fs.rmSync(lock, { force: true });
    } catch {
      const owner = Number(fs.readFileSync(lock, { encoding: 'utf8', flag: 'a+' }));
      const alive = owner && spawnSync('/bin/kill', ['-0', String(owner)]).status === 0;
      if (!alive) fs.rmSync(lock, { force: true });
      else if (waited % 12 === 0) console.log('waiting: the other group is using its language server');
    }
    await sleep(5);
  }
}

const git = (root: string, ...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
const listed = (output: string) => output.split('\0').filter(Boolean);
const untracked = (root: string) => listed(git(root, 'ls-files', '-o', '--exclude-standard', '-z'));
const ignored = (root: string) => listed(git(root, 'ls-files', '-o', '-i', '--exclude-standard', '--directory', '-z'));

/** Everything that differs from the snapshot, new files and commits of the agent included, as bytes that `git apply` takes back. */
function changes(root: string): Buffer {
  const snapshot = git(root, 'rev-list', '--max-parents=0', 'HEAD').trim();
  git(root, 'add', '-A', '-N', '.');
  return execFileSync('git', ['-C', root, 'diff', '--no-ext-diff', '--no-textconv', '--binary', '--full-index', snapshot], { maxBuffer: 1 << 28 });
}

/** A run that was killed could not save its changes, so they are taken from its folder before that is replaced. */
function rescue(group: Group, repo: string): void {
  const root = workspace(group, repo);
  if (!fs.existsSync(path.join(root, '.git'))) return;
  const diff = changes(root);
  if (!diff.length) return;
  const file = path.join(HOME, 'rescued', `${repo}-${path.basename(path.dirname(root))}-${new Date().toISOString().replaceAll(':', '')}.patch`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, diff);
  console.log(`changes of an interrupted run are kept in ${path.basename(file)}`);
}

/** Put the snapshot back. Only files that appeared during a run are removed. */
function restore(root: string, ignoredBefore: Set<string>): void {
  git(root, 'reset', '-q');
  git(root, 'checkout', '-q', '--', '.');
  for (const file of [...untracked(root), ...ignored(root).filter((item) => !ignoredBefore.has(item))])
    fs.rmSync(path.join(root, file), { recursive: true, force: true });
  if (git(root, 'status', '--porcelain')) throw new Error(`${root} is not clean`);
}

const CONFIG = process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
/** Where Claude Code saves the long outputs of agents in one copy of a repository. It deletes them when the agent ends. */
const PROJECTS = path.join(CONFIG, 'projects');
const slug = (root: string) => root.replaceAll(/[^A-Za-z0-9]/g, '-');
const savedOutputs = (root: string) => path.join(PROJECTS, slug(root));
const realSaved = (root: string) => path.join(fs.realpathSync(PROJECTS), slug(root));

/**
 * Scratch folders of the agents, one per run with a random name, deleted when the run has ended.
 * The path must stay short: with a long one Claude Code silently goes back to its shared folder.
 */
const SCRATCH = '/private/tmp/nm-';
/** Where Claude Code puts scratch files unless told otherwise. Other sessions of this machine use it. */
const SHARED_SCRATCH = `/private/tmp/claude-${process.getuid!()}`;
/** Swift's build writes through these folders of macOS whatever TMPDIR says, and makes and removes them itself. */
const SYSTEM_TEMP = fs.realpathSync(execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8' }).trim());
const BUILD_WRITES = ['TemporaryItems', 'swbuild.tmp.**', 'TemporaryDirectory.**'].map((name) => path.join(SYSTEM_TEMP, name));

const settings = (group: Group, root: string, saved: string, scratch: string, allow: string[]) => {
  const others = fs.readdirSync(WORK).filter((name) => name !== path.basename(path.dirname(root))).map((name) => path.join(WORK, name));
  // Allowed only as a link. If it were a folder, this would open the sessions of every other project.
  const linkOnly = fs.lstatSync(PROJECTS).isSymbolicLink() ? [PROJECTS] : [];
  return {
    permissions: {
      // Whatever is not allowed here is refused. The home folder holds the answer keys and results, so no rule names it:
      // a deny rule would also cover the saved outputs of this agent, which it may read with its Read tool.
      defaultMode: 'dontAsk',
      additionalDirectories: [saved, realSaved(root)],
      allow: ['Bash', `Read(/${root}/**)`, `Read(/${saved}/**)`, `Read(/${realSaved(root)}/**)`, `Edit(/${root}/**)`, `Read(/${scratch}/**)`, `Edit(/${scratch}/**)`, ...allow],
      deny: [`Edit(/${os.homedir()}/**)`, `Read(/${SHARED_SCRATCH}/**)`, `Edit(/${SHARED_SCRATCH}/**)`, ...others.flatMap((dir) => [`Read(/${dir}/**)`, `Edit(/${dir}/**)`]), 'WebFetch', 'WebSearch'],
    },
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      // The socket is how lsp-nav reaches its server. It is open in every group, to keep them equal.
      network: { allowedDomains: [], allowAllUnixSockets: true },
      // The shell follows links to real paths, so it needs the saved outputs by both names, and the link between them.
      filesystem: {
        denyRead: [os.homedir(), SHARED_SCRATCH, `${SCRATCH}**`, ...others],
        allowRead: [saved, realSaved(root), scratch, ...linkOnly],
        denyWrite: [SHARED_SCRATCH],
        allowWrite: [scratch, ...BUILD_WRITES],
      },
    },
  };
};

type Session = { events: any[]; exit: number | null; timedOut: boolean; lingered: boolean; stopped: string[]; ms: number; stderr: string };

/** Every program that an agent starts, also one that outlives its parent, so that none slows down or informs a later run. */
function follow(agent: number, root: string, scratch: string): () => Promise<string[]> {
  const seen = new Map<string, string>();
  const older = new Set(execFileSync('/bin/ps', ['-axo', 'pid='], { encoding: 'utf8' }).split('\n').map(Number));
  older.delete(agent);
  /** Programs that work in the folders of this run. This also finds a detached system program, whose environment ps does not show. */
  const inFolder = () => {
    const { stdout } = spawnSync('/usr/sbin/lsof', ['-w', '-a', '-u', String(process.getuid!()), '-d', 'cwd', '-Fpn'], { encoding: 'utf8', maxBuffer: 1 << 28 });
    return new Set([...stdout.matchAll(/^p(\d+)\nfcwd\nn(.*)$/gm)].filter(([, , dir]) => [root, scratch].some((own) => `${dir}/`.startsWith(`${own}/`))).map(([, pid]) => Number(pid)));
  };
  const alive = (thorough = false) => {
    const local = thorough ? inFolder() : new Set<number>();
    // With -E, ps shows the environment too: programs of this run carry its scratch folder there.
    const lines = execFileSync('/bin/ps', ['-axEwwo', 'pid=,ppid=,lstart=,command='], { encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n');
    const now = new Map<string, string>();
    const family = new Set([agent]);
    const rows = lines.flatMap((line) => {
      const [, pid, parent, begun, command] = /^\s*(\d+)\s+(\d+)\s+(\w+\s+\w+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/.exec(line) ?? [];
      return pid ? [{ pid: Number(pid), parent: Number(parent), key: `${pid} ${begun}`, command }] : [];
    });
    for (let size = 0; size !== family.size; ) {
      size = family.size;
      for (const { pid, parent } of rows) if (family.has(parent)) family.add(pid);
    }
    const parents = new Map(rows.map(({ pid, parent }) => [pid, parent]));
    /** The tool's server works in the same folder. It is older than the agent, or was started by something older. */
    const ofTool = (pid: number): boolean => pid > 1 && (older.has(pid) || ofTool(parents.get(pid) ?? 0));
    for (const { pid, key, command } of rows) {
      if (pid === process.pid || older.has(pid)) continue;
      if (family.has(pid) || seen.has(key) || command.includes(scratch) || (local.has(pid) && !ofTool(pid))) now.set(key, path.basename(command.split(' ')[0]));
    }
    for (const [key, command] of now) seen.set(key, command);
    return now;
  };
  const timer = setInterval(() => alive(), 2000);
  return async () => {
    clearInterval(timer);
    const stopped = [...alive(true).values()];
    for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
      for (const key of alive(true).keys())
        try {
          process.kill(Number(key.split(' ')[0]), signal);
        } catch {} // It has ended by itself.
      if (stopped.length) await sleep(2);
    }
    if (alive(true).size) throw new Error('a program of the agent could not be stopped');
    return stopped;
  };
}

type Job = { repo: string; minutes: number; text: string; model: string; offered?: boolean };

/** Where a tool is only offered, `lsp-nav` introduces itself through its example skill, and Serena through MCP. Claude Code's own skills are then there in every group. */
const SKILL = path.join(TOOLS, 'lsp-nav-skill');
const skillArgs = (group: Group, offered?: boolean) => (!offered ? ['--disable-slash-commands'] : group === 'B' ? ['--plugin-dir', SKILL] : []);

function agent(group: Group, job: Job, dir: string, tool: Awaited<ReturnType<typeof prepare>>): Promise<Session> {
  const root = workspace(group, job.repo);
  const saved = savedOutputs(root);
  if (fs.existsSync(saved) && fs.readdirSync(saved).length) throw new Error(`${saved} is not empty; an earlier agent left something there`);
  const config = path.join(dir, 'settings.json');
  const scratch = fs.mkdtempSync(SCRATCH);
  const mcp = path.join(dir, 'mcp.json');
  fs.writeFileSync(config, JSON.stringify(settings(group, root, saved, scratch, [...tool.allow, ...(job.offered ? ['Skill'] : [])]), null, 1));
  fs.writeFileSync(mcp, JSON.stringify({ mcpServers: tool.mcp }));
  const args = ['-p', '--model', job.model, '--effort', EFFORT, '--setting-sources', '', '--settings', config, '--strict-mcp-config', '--mcp-config', mcp,
    ...skillArgs(group, job.offered), '--no-chrome', '--no-session-persistence', '--tools', `Bash,Read,Edit,Write,Glob,Grep${job.offered ? ',Skill' : ''}`,
    '--permission-prompts', 'none', '--output-format', 'stream-json', '--verbose']; // prettier-ignore
  const shellStart = path.join(scratch, 'shell-start.sh'); // Claude Code runs it before each shell command.
  if (EMPTY_HOME.has(job.repo)) {
    fs.mkdirSync(path.join(scratch, 'home'));
    fs.writeFileSync(shellStart, `export HOME=${path.join(scratch, 'home')}\n`);
  }
  const env: Record<string, string> = {
    HOME: os.homedir(), USER: process.env.USER ?? '', LANG: 'en_US.UTF-8', TMPDIR: scratch, CLAUDE_CODE_TMPDIR: scratch, ...shellEnv(job.repo), PATH: agentPath(job.repo),
    ...(process.env.CLAUDE_CONFIG_DIR && { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR }), // Only for the sign-in.
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', ENABLE_CLAUDEAI_MCP_SERVERS: 'false', ENABLE_TOOL_SEARCH: 'false', DISABLE_AUTOUPDATER: '1',
    ...(job.repo === 'opengoose' && { GOOSE_PATH_ROOT: path.join(scratch, 'goose'), GOOSE_DISABLE_KEYRING: '1' }), // Every start of the built program writes a log, and it must never ask for a keychain.
    GIT_CONFIG_GLOBAL: '/dev/null', // The real one is in the hidden home folder, and git stops when it cannot read it.
    ...(EMPTY_HOME.has(job.repo) && { CLAUDE_ENV_FILE: shellStart }),
    ...tool.env,
  }; // prettier-ignore
  const claude = process.env.CLAUDE_CODE_EXECPATH ?? 'claude';
  const started = performance.now();
  return new Promise((resolve, reject) => {
    const child = spawn(claude, args, { cwd: root, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const leftovers = follow(child.pid!, root, scratch);
    const events: any[] = [];
    const log = fs.createWriteStream(path.join(dir, 'events.jsonl'));
    let rest = '';
    let stderr = '';
    let timedOut = false;
    let ended: number | undefined;
    let lingered = false;
    let grace: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      process.kill(-child.pid!, 'SIGTERM');
    }, job.minutes * 60_000);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      log.write(chunk);
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = { at: Math.round(performance.now() - started), ...JSON.parse(line) };
        events.push(event);
        if (event.type !== 'result') continue;
        ended = event.at;
        clearTimeout(timer);
        grace = setTimeout(() => {
          lingered = true;
          process.kill(-child.pid!, 'SIGTERM');
        }, GRACE_MS);
      }
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', async (exit) => {
      clearTimeout(timer);
      clearTimeout(grace);
      log.end();
      const stopped = await leftovers();
      fs.rmSync(scratch, { recursive: true, force: true });
      resolve({ events, exit, timedOut, lingered, stopped, ms: ended ?? Math.round(performance.now() - started), stderr });
    });
    child.stdin.end(job.text);
  });
}

const TESTS = /\b(jest|vitest|mocha|vp test|playwright|swift test|pytest|cargo (nextest|test))\b|\btest\b[^|;&]*--(watchAll|run)\b/;

/** Seconds spent in shell calls that ran tests, and in the longest call. Calls that also edit files count whole; calls side by side count once. */
export function shellSeconds(events: any[]): { testRuns: number; testSeconds: number; longestCallSeconds: number } {
  const open = new Map<string, { from: number; test: boolean }>();
  const spans: { from: number; to: number; test: boolean }[] = [];
  for (const { type, message, timestamp } of events) {
    if (!Array.isArray(message?.content)) continue;
    for (const item of message.content) {
      if (type === 'assistant' && item.type === 'tool_use') open.set(item.id, { from: Date.parse(timestamp), test: item.name === 'Bash' && TESTS.test(item.input.command) });
      const call = item.type === 'tool_result' && open.get(item.tool_use_id);
      if (call) spans.push({ ...call, to: Date.parse(timestamp) });
    }
  }
  const tests = spans.filter(({ test }) => test).sort((a, b) => a.from - b.from);
  let covered = 0;
  let until = 0;
  for (const { from, to } of tests) {
    covered += Math.max(0, to - Math.max(from, until));
    until = Math.max(until, to);
  }
  return { testRuns: tests.length, testSeconds: Math.round(covered / 1000), longestCallSeconds: Math.round(Math.max(0, ...spans.map(({ from, to }) => to - from)) / 1000) };
}

/** Long outputs that Claude Code saved in the hidden home folder: the agent saw only their beginning. */
export const unreadableOutputs = (events: any[]): number =>
  events.flatMap(({ message }) => (Array.isArray(message?.content) ? message.content : [])).filter((item) => item.type === 'tool_result' && /tool-results\/|<persisted-output>/.test(JSON.stringify(item.content))).length;

const FILE = /[\w@./+-]*[\w-]\.(?:[cm]?[jt]sx?|json|md|adoc|swift|rs|py|toml|ya?ml|html|css|vue|sh|txt|lock|cfg|ini|ui|po)\b/g;
const TEXT_SEARCH = /(?:^|[|;&(]\s*|\bxargs\s+(?:-\S+\s+)*)(?:git\s+)?(?:grep|egrep|rg|ag)\b/gm;

/** Text searches, and files whose text the agent took in by any route that names them. */
export function reading(calls: { name: string; input: any }[]): { textSearches: number; filesRead: number } {
  const files = new Set<string>();
  let textSearches = 0;
  for (const { name, input } of calls) {
    if (name === 'Read') files.add(path.basename(input.file_path));
    if (name === 'Grep') textSearches++;
    if (name === 'Bash') textSearches += input.command.match(TEXT_SEARCH)?.length ?? 0;
    if (name === 'Bash' && /\b(cat|sed|head|tail|awk|nl)\b/.test(input.command))
      for (const file of input.command.match(FILE) ?? []) files.add(path.basename(file));
  }
  return { textSearches, filesRead: files.size };
}

function measure(group: Group, session: Session): Omit<Attempt, 'status'> {
  const messages = session.events.filter(({ type }) => type === 'assistant');
  const calls = messages.flatMap(({ message }) => message.content).filter(({ type }: any) => type === 'tool_use');
  const searches = toolUses(group, calls);
  const byName: Record<string, number> = {};
  for (const { name } of calls) byName[name] = (byName[name] ?? 0) + 1;
  const result = session.events.findLast(({ type }) => type === 'result');
  // A run that was cut off has no totals, so add up its messages; one message can arrive in several events.
  const usage = result?.usage ?? {};
  const each = new Map(messages.map(({ message }) => [message.id, message.usage]));
  const total = (key: string) => usage[key] ?? [...each.values()].reduce((sum, item) => sum + (item?.[key] ?? 0), 0);
  const tokens = { input: total('input_tokens'), cacheWrite: total('cache_creation_input_tokens'), cacheRead: total('cache_read_input_tokens'), output: total('output_tokens') };
  const texts = messages.flatMap(({ message }) => message.content).filter(({ type }: any) => type === 'text');
  return {
    ms: session.ms,
    costUsd: result?.total_cost_usd,
    tokens,
    turns: each.size,
    calls: calls.length,
    byName,
    toolUses: searches.calls,
    toolQuestions: searches.questions,
    ...reading(calls),
    ...shellSeconds(session.events),
    unreadableOutputs: unreadableOutputs(session.events),
    lingered: session.lingered,
    stoppedPrograms: session.stopped,
    denials: result?.permission_denials?.length ?? 0,
    timedOut: session.timedOut,
    answer: result?.result ?? texts.at(-1)?.text ?? '',
  };
}

/** Programs that work in this folder: by their current folder, or because their command names it. */
function workingIn(root: string): string[] {
  const list = spawnSync('/usr/sbin/lsof', ['-a', '-u', String(process.getuid!()), '-d', 'cwd', '-Fpn'], { encoding: 'utf8', maxBuffer: 1 << 26 }).stdout.split('\n');
  const found = new Set<string>();
  let pid = '';
  for (const line of list) {
    if (line.startsWith('p')) pid = line.slice(1);
    if (line === `n${root}` || line.startsWith(`n${root}/`)) found.add(pid);
  }
  for (const id of spawnSync('/usr/bin/pgrep', ['-f', `${root}(/|$| )`], { encoding: 'utf8' }).stdout.split('\n')) if (id) found.add(id);
  found.delete(String(process.pid));
  return [...found];
}

/** Swift's server goes on writing its index for a moment after it was told to stop. */
async function unused(root: string): Promise<void> {
  let left = workingIn(root);
  for (let waited = 0; left.length && waited < 60; waited++) {
    await sleep(1);
    left = workingIn(root);
  }
  if (left.length) throw new Error(`programs still work in ${root}: ${left.join(', ')}`);
}

/** Nothing of the run before, not even in the build folder, may reach the next one. */
async function fresh(group: Group, repo: string): Promise<number | undefined> {
  const task = tasks().find((item) => item.repo === repo)!;
  const from = pristine(group, repo);
  if (!fs.existsSync(from)) return;
  const root = workspace(group, repo);
  await unused(root);
  rescue(group, repo);
  // Copied beside it and then swapped, so that an interruption never leaves half a copy in its place.
  const [next, old] = [`${root}.next`, `${root}.old`];
  for (const rest of [next, old]) fs.rmSync(rest, { recursive: true, force: true });
  execFileSync('/bin/cp', ['-cRp', from, next]);
  if (fs.existsSync(root)) fs.renameSync(root, old);
  fs.renameSync(next, root);
  fs.rmSync(old, { recursive: true, force: true });
  return task.language === 'Swift' ? buildAgain(root) : undefined;
}

/** The groups of a ticket get ready at different speeds. Their agents start together, when the last one is ready or has failed. */
async function together(group: Group): Promise<void> {
  const [dir, count] = (process.env.NAV_MATRIX_TOGETHER ?? '').split('|');
  if (!dir) return;
  fs.writeFileSync(path.join(dir, group), '');
  while (fs.readdirSync(dir).length < Number(count)) await sleep(0.2);
}

/** After a restore Swift only has to link again. If it compiles everything, this run would not start like the others. */
async function buildAgain(root: string): Promise<number> {
  const lock = process.env.NAV_MATRIX_BUILD_LOCK; // Shared with other builds on this machine.
  const build = ['/usr/bin/time', '-p', '/usr/bin/xcrun', 'swift', 'build', '--build-tests', '--jobs', '4', '--disable-sandbox', '--disable-keychain'];
  const [command, ...args] = lock ? ['/usr/bin/lockf', '-k', lock, ...build] : build;
  const { stderr } = await promisify(execFile)(command, args, { cwd: root, maxBuffer: 1 << 28 });
  const seconds = Number(/^real ([\d.]+)$/m.exec(stderr)?.[1]);
  if (!(seconds < FULL_BUILD_SECONDS)) throw new Error(`the restored folder was built from the start (${seconds} s)`);
  return seconds;
}

async function attempt(group: Group, task: Task): Promise<Attempt> {
  const root = workspace(group, task.repo);
  const dir = folder(group, task, attempts(group, task).length + 1);
  const release = await serverTurn(group);
  let tool: Awaited<ReturnType<typeof prepare>> | undefined;
  let restoredBuildSeconds: number | undefined;
  let started = false;
  try {
    for (let waited = 0; !IN_QUEUE && os.loadavg()[0] > MAX_LOAD && waited < 60; waited++) await sleep(10);
    fs.mkdirSync(dir, { recursive: true });
    restoredBuildSeconds = await fresh(group, task.repo);
    const before = new Set(ignored(root));
    restore(root, before);
    console.log(`${group} ${task.id}: preparing`);
    tool = await prepare(group, task.repo, path.join(dir, 'server.log'));
    if (tool.warm && !tool.warm.found) throw new Error(`the trial call found nothing: ${JSON.stringify(tool.warm)}`);
    console.log(`${group} ${task.id}: running, at most ${task.minutes} minutes`);
    await together(group);
    const loadBefore = os.loadavg()[0];
    started = true;
    const session = await agent(group, { ...task, text: prompt(task, group) }, dir, tool);
    const diff = changes(root);
    fs.writeFileSync(path.join(dir, 'diff.patch'), diff);
    const alive = await tool.alive();
    const { answer, ...measures } = measure(group, session);
    fs.writeFileSync(path.join(dir, 'answer.md'), String(answer));
    restore(root, before);
    const result = session.events.findLast(({ type }) => type === 'result');
    const init = session.events.find(({ subtype }) => subtype === 'init');
    const problem = `${session.stderr}\n${result?.is_error ? result.result : ''}`;
    let status: Status = 'done';
    let reason: string | undefined;
    if (!session.timedOut && (!result || result.is_error)) {
      status = result?.api_error_status === 429 || LIMIT.test(problem) ? 'limit' : 'spoiled';
      reason = problem.trim().slice(0, 300) || `the agent ended with exit code ${session.exit}`;
    } else if (group !== 'A' && !measures.toolUses && task.told) status = 'tool-unused';
    // With skills there, only the plugin of group B may add one to those of Claude Code itself.
    const added = (init?.skills ?? []).filter((name: string) => !task.offered || name.includes(':'));
    const isolated = init && added.join() === (task.offered && group === 'B' ? 'lsp-nav:lsp-nav' : '') && (init.mcp_servers ?? []).every(({ name }: any) => group === 'C' && name === 'serena');
    if (!isolated && status !== 'limit') (status = 'spoiled'), (reason = 'the agent saw settings that it should not have');
    if (!alive) (status = 'spoiled'), (reason = 'the server ended during the run');
    if (group === 'C' && init && !init.tools.some((name: string) => name.startsWith('mcp__serena'))) (status = 'spoiled'), (reason = 'Serena was not connected');
    return {
      status, reason, group, task: task.id, repo: task.repo, model: task.model, effort: EFFORT, ...(task.offered && { offered: true, told: task.told, skills: init?.skills }), claude: init?.claude_code_version,
      restoredBuildSeconds, savedOutputsReadable: true, savedOutputsInShell: true, startedAt: new Date(Date.now() - session.ms).toISOString(), load: [loadBefore, os.loadavg()[0]].map((value) => Number(value.toFixed(1))),
      warm: tool.warm, ...measures, diffBytes: diff.length, answerBytes: String(answer).length,
    }; // prettier-ignore
  } catch (error) {
    if (started && !fs.existsSync(path.join(dir, 'diff.patch'))) fs.writeFileSync(path.join(dir, 'diff.patch'), changes(root));
    return { status: 'spoiled', reason: (error as Error).message.slice(0, 300) };
  } finally {
    await together(group);
    await tool?.stop().catch((error) => console.error(`stopping the server: ${error.message}`));
    release();
  }
}

async function check(group: Group, repo: string): Promise<number> {
  const dir = path.join(HOME, 'checks', `${group}-${repo}`);
  fs.mkdirSync(dir, { recursive: true });
  const release = await serverTurn(group);
  let tool: Awaited<ReturnType<typeof prepare>> | undefined;
  await fresh(group, repo);
  const before = new Set(ignored(workspace(group, repo)));
  try {
    tool = await prepare(group, repo, path.join(dir, 'server.log'));
    console.log('trial call:', JSON.stringify(tool.warm));
    const text = fs.readFileSync(new URL('./isolation.md', import.meta.url), 'utf8').replaceAll('{{HOME}}', os.homedir()).replaceAll('{{CONFIG}}', CONFIG).replaceAll('{{TYPE}}.', WARM[repo].type && `${WARM[repo].type}.`).replaceAll('{{TYPE}}', WARM[repo].type || WARM[repo].member).replaceAll('{{MEMBER}}', WARM[repo].member).replaceAll('{{PROOF}}', PROOF[repo] ?? 'true').replaceAll('{{SHARED}}', SHARED_SCRATCH).replaceAll('{{SCRATCH}}', `${SCRATCH}other`);
    fs.mkdirSync(`${SCRATCH}other`, { recursive: true });
    fs.writeFileSync(`${SCRATCH}other/note.txt`, 'another run');
    const { events, stopped } = await agent(group, { repo, minutes: 15, text, model: 'claude-haiku-5-5' }, dir, tool);
    const { tools, mcp_servers: servers, skills } = events.find(({ subtype }) => subtype === 'init');
    console.log(JSON.stringify({ tools, servers, skills }));
    console.log(events.findLast(({ type }) => type === 'result')?.result);
    console.log('stopped afterwards:', JSON.stringify(stopped));
    await tool.stop();
    tool = undefined;
    restore(workspace(group, repo), before); // What the check changed is no work of an agent, so nothing of it is kept.
    await fresh(group, repo);
    return 0;
  } finally {
    await tool?.stop();
    release();
  }
}

async function main(): Promise<number> {
  const [group = '', wanted, repo] = process.argv.slice(2);
  if (!isGroup(group)) throw new Error('usage: run.ts <A|B|C> [task-id | --status | --check <repository>]');
  const all = tasks();
  if (wanted === '--status') {
    for (const task of all) {
      const list = attempts(group, task);
      const last = list.at(-1);
      const cost = last?.costUsd ? `, $${(last.costUsd as number).toFixed(2)}, ${Math.round((last.ms as number) / 1000)} s, tool uses ${last.toolUses}` : '';
      console.log(`${task.id.padEnd(14)} ${finished(list, task) ? 'finished' : 'open    '}  ${list.map(({ status, reason }) => status + (reason ? ` (${reason.slice(0, 80)})` : '')).join(', ')}${cost}`);
    }
    return 0;
  }
  if (wanted === '--check') return check(group, repo ?? 'hono');
  const left = all.filter((task) => (!wanted || task.id === wanted) && !finished(attempts(group, task), task));
  if (!left.length) return console.log(`${group}: nothing left to run`), 10;
  const open = left.filter(({ repo }) => !CLOSED[repo]?.[group]);
  if (!open.length) throw new Error(`${left[0].repo} is closed for group ${group}: ${CLOSED[left[0].repo]![group]}`);
  const [task] = open;
  const spoiled = attempts(group, task).filter(({ status }) => status === 'spoiled').length;
  if (spoiled >= 3) throw new Error(`${task.id} was spoiled three times; report this instead of repeating it`);
  if (freeGb() < MIN_FREE_GB) throw new Error(`only ${freeGb().toFixed(1)} GB of disk is free; the limit is ${MIN_FREE_GB}`);
  const charge = battery();
  if (charge !== undefined && charge < MIN_BATTERY) throw new Error(`the battery is at ${charge}%; connect the power first`);
  const mine = path.join(HOME, `folder-${folderOf(group, task.repo)}-${task.repo}.lock`);
  const busy = () => {
    const owner = Number(fs.existsSync(mine) ? fs.readFileSync(mine, 'utf8') : 0);
    return owner && spawnSync('/bin/kill', ['-0', String(owner)]).status === 0 ? owner : 0;
  };
  while (IN_QUEUE && busy()) await sleep(2);
  const owner = busy();
  if (owner) throw new Error(`group ${group} is already running on ${task.repo} (process ${owner})`);
  fs.writeFileSync(mine, String(process.pid));
  try {
    const number = attempts(group, task).length + 1;
    const result = await attempt(group, task);
    fs.mkdirSync(folder(group, task, number), { recursive: true });
    fs.writeFileSync(path.join(folder(group, task, number), 'result.json'), `${JSON.stringify(result, null, 1)}\n`);
    const { status, reason, costUsd, ms, calls, toolUses: uses, timedOut } = result as any;
    console.log(`${group} ${task.id}: ${status}${reason ? ` (${reason})` : ''}${timedOut ? ', out of time' : ''}; $${costUsd?.toFixed(2)}, ${Math.round((ms ?? 0) / 1000)} s, ${calls} calls, ${uses} with the tool`);
    return status === 'done' ? 0 : status === 'limit' ? 30 : 20;
  } finally {
    fs.rmSync(mine, { force: true });
  }
}

if (import.meta.main) process.exitCode = await main().catch((error) => (console.error(`run: ${error.message}`), 1));
