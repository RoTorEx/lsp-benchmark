// All open runs of one or more repositories. Each ticket starts for the three groups at the same moment, so that
// they share the same busy or quiet minutes; the next ticket of that repository starts when all three have ended.
// In a repository with one shared folder (SOLO in config.ts) the groups take turns instead.
//   node benchmark/agents/queue.ts <repository>[:tickets at once] ...
// NAV_MATRIX_MODEL chooses the model, Opus if not given; NAV_MATRIX_RUNS=1 stops after the first run of every ticket.
// NAV_MATRIX_ROUND=2 takes the second round on open issues, in which groups B and C are told to use their tool.
// A ticket starts only if its three runs fit into the rest of the 5-hour limit; otherwise the queue waits.
// Exit codes: 0 everything counts, 20 something is left, 30 a check stopped it. Start it again to go on; finished runs are never repeated.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CLOSED, HOME, MODEL, RUNS, runsOf, SOLO, tasks, type Group } from './config.ts';
import { battery, freeGb } from './run.ts';

const MIN_FREE_GB = 15;
const MIN_BATTERY = 30;
const MEMORY_MB = 9000;
/** Measured on 25 December 2026: 1 % of the 5-hour limit was about $1.80 of runs, with the other sessions on this account included. */
const LIMIT_USD = 175;
const LIMIT_KEEP = 0.02;
const RUN_USD = 2.5;

type Limits = { used: number; /** When the 5-hour window ends, in ms, or 0 when nothing is known of it. */ shortUntil: number; weekUsed: number; /** When the full window ends, in ms, or 0 when none is full. */ fullUntil: number };

/** What an agent reported last about the 5-hour and the weekly limit. Windows that have ended since count as empty. */
function limits(): Limits {
  let newest = { at: 0, info: undefined as any };
  for (const file of fs.readdirSync(RUNS, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('events.jsonl'))) {
    const at = fs.statSync(path.join(RUNS, file)).mtimeMs;
    if (at < newest.at) continue;
    for (const line of fs.readFileSync(path.join(RUNS, file), 'utf8').split('\n')) if (line.includes('"rate_limit_event"')) newest = { at, info: JSON.parse(line).rate_limit_info };
  }
  const { five_hour: short, seven_day: week } = newest.info?.unifiedWindows ?? {};
  const open = [short, week].filter((window) => window && window.resetsAt * 1000 > Date.now());
  const full = open.filter(({ utilization, status }) => utilization >= 1 || status === 'rejected');
  const used = (window: any) => (open.includes(window) ? window.utilization : 0);
  return { used: used(short), shortUntil: open.includes(short) ? short.resetsAt * 1000 : 0, weekUsed: used(week), fullUntil: Math.max(0, ...full.map(({ resetsAt }) => resetsAt * 1000)) };
}

const pause = (seconds: number) => new Promise((resolve) => setTimeout(resolve, seconds * 1000));
const clock = (at: number) => new Date(at).toLocaleString('sv-SE', { timeZone: 'Europe/Warsaw' }).slice(0, 16);

/** The limits may be used up completely. Then nothing starts until the window has ended; the queue goes on by itself. */
async function untilReset(refused: boolean): Promise<void> {
  // Refused without a time: look again after ten minutes.
  const until = Math.max(limits().fullUntil && limits().fullUntil + 60_000, refused ? Date.now() + 600_000 : 0);
  if (until <= Date.now()) return;
  console.log(`the usage limit is reached; waiting until ${clock(until)}`);
  while (Date.now() < until) await pause(30);
}

/** What a run of this ticket has cost so far; if there was none, one of its repository, or a usual one. */
function usualCost(id: string): number {
  const ticket = /^(.*-\d+)(-[a-z]+)?$/.exec(id)![1];
  const costs = (begin: string) =>
    ['A', 'B', 'C'].flatMap((group) => fs.readdirSync(path.join(RUNS, group)).filter((name) => name.startsWith(begin)).map((name) => path.join(RUNS, group, name, 'result.json')))
      .filter((file) => fs.existsSync(file)).map((file) => Number(JSON.parse(fs.readFileSync(file, 'utf8')).costUsd ?? 0)).filter((cost) => cost > 0); // prettier-ignore
  const known = [costs(`${ticket}.`).concat(costs(`${ticket}-`)), costs(`${ticket.replace(/\d+$/, '')}`)].find((list) => list.length) ?? [RUN_USD];
  return known.reduce((total, cost) => total + cost, 0) / known.length;
}

/** No ticket is cut in the middle: it starts only if its runs, and those under way in other queues, fit into the rest of the window. */
async function untilFits(id: string, runs: number): Promise<void> {
  for (let told = false; ; told = true) {
    const { used, shortUntil } = limits();
    const need = (runs * usualCost(id) + agentsNow() * RUN_USD) / LIMIT_USD;
    if (!shortUntil || used + need <= 1 - LIMIT_KEEP) return;
    if (!told) console.log(`${id} waits for the limit: ${(100 * used).toFixed(0)} % used, about ${(100 * need).toFixed(0)} % needed, new window at ${clock(shortUntil)}`);
    await pause(30);
  }
}

const pressure = () => Number(execFileSync('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { encoding: 'utf8' }));
const agentsNow = () => spawnSync('/usr/bin/pgrep', ['-f', 'agents/run\\.ts [ABC] '], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).length;

/** The only projects whose checks are light enough to run beside a compiler or a type check of a large project. */
const LIGHT = new Set(['openmealie', 'openz2m']);
/** Tickets of heavy projects that agents of any queue are working on now. */
const heavyNow = (): string[] => {
  const commands = spawnSync('/bin/ps', ['-axo', 'command'], { encoding: 'utf8' }).stdout;
  return [...new Set([...commands.matchAll(/agents\/run\.ts [ABC] (\S+?-\d+\S*)/g)].map(([, id]) => id))].filter((id) => !LIGHT.has(id.replace(/-\d+.*$/, '')));
};

/** Two heavy tickets never run side by side: 16 GB are not enough for the compilers of both. */
async function heavyFree(id: string, repo: string): Promise<void> {
  if (LIGHT.has(repo)) return;
  for (let told = false; ; told = true) {
    const others = heavyNow();
    if (!others.length) return;
    if (!told) console.log(`${id} waits for ${others.join(', ')}`);
    await pause(10 + 10 * Math.random()); // Not in step with another waiting queue.
  }
}

/** At "warning" a ticket does not start beside a full ticket of another queue: at "critical" the guard would stop every server. */
async function memoryFree(id: string): Promise<void> {
  for (let told = false; pressure() >= 2 && agentsNow() > 1; told = true) {
    if (!told) console.log(`${id} waits for memory`);
    await pause(15);
  }
}

const account = () => JSON.parse(execFileSync(process.env.CLAUDE_CODE_EXECPATH ?? 'claude', ['auth', 'status', '--json'], { encoding: 'utf8' })).orgId;
const swapMb = () => Number(/used = ([\d.]+)M/.exec(execFileSync('/usr/sbin/sysctl', ['-n', 'vm.swapusage'], { encoding: 'utf8' }))?.[1]);

function problems(): string[] {
  const charge = battery();
  return [
    account() !== fs.readFileSync(path.join(HOME, 'expected-org'), 'utf8').trim() && 'the signed-in account is not the agreed one',
    freeGb() < MIN_FREE_GB && `only ${freeGb().toFixed(1)} GB of disk is free`,
    charge !== undefined && charge <= MIN_BATTERY && `the battery is at ${charge}%`,
  ].filter((text) => text !== false);
}

type Place = { repo: string; lane: number; tickets: string[] };
const ALL: Group[] = ['A', 'B', 'C'];
const places: Place[] = process.argv.slice(2).flatMap((argument) => {
  const [repo, lanes = '1'] = argument.split(':');
  const all = tasks().filter((task) => task.repo === repo && task.model === (process.env.NAV_MATRIX_MODEL ?? MODEL) && (task.offered && task.told) === (process.env.NAV_MATRIX_ROUND === '2'));
  // First every ticket once, then the second runs, so that a pause leaves whole rounds.
  const tickets = Array.from({ length: all.length ? runsOf(all[0]) : 0 }, () => all.map(({ id }) => id)).flat();
  if (!tickets.length) throw new Error(`no tickets for ${repo}`);
  return Array.from({ length: Number(lanes) }, (_, index) => ({ repo, lane: index + 1, tickets })); // Shared list.
});
if (!places.length) throw new Error('usage: queue.ts <repository>[:tickets at once] ...');
const names = [...new Set(places.map(({ repo }) => repo))];

let stopped = false;
let left = 0;
const started = Date.now();
const label = `queue-${names.join('+')}-${started}`;
const guard = spawn(path.join(HOME, 'harness/guard.sh'), [label, String(MEMORY_MB), '/Users/Shared/tools/'], { stdio: 'ignore' });
const swapBefore = swapMb();
/** While this file exists, runs are being measured; others can keep heavy work away from them. */
const SIGN = path.join(HOME, 'MEASURING');
fs.writeFileSync(SIGN, `${names.join(', ')}, since ${new Date().toISOString()}\n`);
process.on('exit', () => {
  const others = spawnSync('/usr/bin/pgrep', ['-f', 'agents/queue.ts'], { encoding: 'utf8' }).stdout.split('\n').filter((pid) => pid && Number(pid) !== process.pid);
  if (!others.length) fs.rmSync(SIGN, { force: true });
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(1));

/** `gate` is a folder where each group says that it is ready; run.ts lets the agents begin when all have. */
function start(group: Group, id: string, lane: number, gate?: { dir: string; count: number }): Promise<number> {
  const env = { ...process.env, NAV_MATRIX_QUEUE: '1', NAV_MATRIX_LANE: String(lane), ...(gate && { NAV_MATRIX_TOGETHER: `${gate.dir}|${gate.count}` }) };
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(import.meta.dirname, 'run.ts'), group, id], { stdio: 'inherit', env });
  return new Promise((resolve) =>
    child.on('close', (value) => {
      if (gate) fs.writeFileSync(path.join(gate.dir, group), ''); // Also one that had nothing to do must not hold up the others.
      resolve(value ?? 1);
    }),
  );
}

/** One place works through the tickets of its repository, three agents at a time, or one after another in a shared folder. */
async function work({ repo, lane, tickets }: Place): Promise<void> {
  let round = 0;
  for (let id = tickets.shift(); id && !stopped; id = tickets.shift()) {
    await untilReset(false);
    await untilFits(id, ALL.filter((group) => !CLOSED[repo]?.[group]).length);
    await heavyFree(id, repo);
    await memoryFree(id);
    const found = problems();
    if (found.length) {
      stopped = true;
      tickets.unshift(id);
      console.error(`stopped before ${id}: ${found.join('; ')}`);
      return;
    }
    // Another group begins with each ticket, so that none is always the first.
    const order = ALL.map((_, index) => ALL[(index + round) % ALL.length]).filter((group) => !CLOSED[repo]?.[group]);
    round++;
    const codes: number[] = [];
    if (SOLO.has(repo)) for (const group of order) codes.push(await start(group, id, lane));
    else {
      const gate = { dir: fs.mkdtempSync(path.join(HOME, 'gate-')), count: order.length };
      codes.push(...(await Promise.all(order.map((group) => start(group, id, lane, gate)))));
      fs.rmSync(gate.dir, { recursive: true });
    }
    if (codes.includes(30)) await untilReset(true); // Cut off by the limit: named, not counted, and run again.
    // run.ts skips what is finished, and refuses after three spoiled runs.
    if (codes.includes(20) || codes.includes(30) || stopped) tickets.push(id);
    else if (codes.some((code) => code !== 0 && code !== 10)) left++;
  }
}

await Promise.all(places.map(work));
guard.kill();
const sumLeft = names.reduce((total, repo) => total + places.find((place) => place.repo === repo)!.tickets.length, 0);
const lines = fs.readFileSync(path.join(HOME, 'logs', `guard-${label}.tsv`), 'utf8').trim().split('\n');
const samples = lines.filter((line) => line.includes('\t')).map((line) => line.split('\t').map(Number));
const record = {
  repos: process.argv.slice(2), agentsAtOnce: places.reduce((total, { repo }) => total + (SOLO.has(repo) ? 1 : ALL.length), 0), started: new Date(started).toISOString(), minutes: Number(((Date.now() - started) / 60_000).toFixed(1)), stopped, left: left + sumLeft,
  peakToolMb: Math.max(...samples.map((sample) => sample[1])), worstPressure: Math.max(...samples.map((sample) => sample[2])), swapMb: [swapBefore, swapMb()].map(Math.round),
  lowestDiskGb: Math.min(...samples.map((sample) => sample[3])), highestLoad: Math.max(...samples.map((sample) => sample[4])), killedByGuard: lines.filter((line) => line.startsWith('KILLED')).length,
  battery: battery() ?? 'mains', limitUsed: limits().used, weekUsed: limits().weekUsed,
}; // prettier-ignore
fs.appendFileSync(path.join(HOME, 'slices.jsonl'), `${JSON.stringify(record)}\n`);
console.log(JSON.stringify(record));
process.exitCode = stopped ? 30 : record.left ? 20 : 0;
