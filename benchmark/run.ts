// ripgrep versus lsp-nav on the same questions, graded by benchmark/oracle.ts.
// Runs strictly one process at a time. Writes benchmark/results.json and the
// generated tables in BENCHMARK.md; the prose there is written by hand.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTasks, type Task } from './oracle.ts';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const TARGETS = path.join(REPO, '.bench-targets');
const BIN = path.join(REPO, 'bin/lsp-nav');
const TASKS_PER_SCENARIO = 12;
const REPEATS = 3;
const MAX_LOAD = Number(process.env.BENCH_MAX_LOAD ?? 6);
const RG = ['-t', 'ts', '-n', '--no-heading', '--color=never', '--max-columns=160', '--max-columns-preview'];
const env = { ...process.env, LSP_NAV_STATE_DIR: path.join(os.tmpdir(), 'lsp-nav-bench') };

type Step = { output: string; ms: number };
type Result = { calls: number; bytes: number; ms: number; recall: number; noise: number; hits: number; failed?: boolean };

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const squash = (text: string) => text.replace(/[\s;]/g, '');
const escape = (text: string) => text.replace(/[$]/g, '\\$&');

function execute(command: string, args: string[], cwd: string, input?: string): Step & { status: number | null } {
  const started = performance.now();
  const stdio: any = [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'];
  const { stdout, stderr, status } = spawnSync(command, args, { cwd, env, input, stdio, encoding: 'utf8', maxBuffer: 1 << 28 });
  // An agent sees both streams.
  return { output: stdout + stderr, ms: performance.now() - started, status };
}

const placesIn = (output: string): string[] =>
  output.split('\n').flatMap((line) => /^([^\s:][^:]*:\d+):/.exec(line)?.[1] ?? []);

/** `slack` accepts a hit up to that many lines below the truth: a wrapped class header. */
function grade(task: Task, steps: Step[], slack = 0): Result {
  const hits = [...new Set(steps.flatMap((step) => placesIn(step.output)))];
  const near = (place: string): string[] => {
    const [file, line] = place.split(/:(?=\d+$)/);
    return Array.from({ length: slack + 1 }, (_, back) => `${file}:${Number(line) - back}`);
  };
  const truth = new Set(task.truth);
  const accepted = new Set([...task.truth, ...task.neutral]);
  const found = new Set(hits.flatMap(near).filter((place) => truth.has(place)));
  return {
    calls: steps.length,
    bytes: sum(steps.map((step) => Buffer.byteLength(step.output))),
    ms: sum(steps.map((step) => step.ms)),
    recall: found.size / truth.size,
    noise: hits.length ? hits.filter((hit) => !near(hit).some((place) => accepted.has(place))).length / hits.length : 0,
    hits: hits.length,
  };
}

const rg = (root: string, args: string[]) => execute('rg', [...RG, ...args], root);

/** rg -lw <type> | xargs rg <pattern>: one shell command, so one call. */
function rgInFilesNaming(root: string, type: string, pattern: string): Step {
  const files = execute('rg', ['-t', 'ts', '-l0', type], root);
  const names = files.output.split('\0').filter(Boolean);
  if (!names.length) return files;
  const search = execute('rg', [...RG, '--with-filename', pattern, ...names], root);
  return { output: search.output, ms: files.ms + search.ms };
}

/** Bounded reads around each hit, one call per file, numbered like an agent's file reader. */
function readAround(root: string, search: Step, context: number): Step[] {
  const byFile = new Map<string, Set<number>>();
  for (const place of placesIn(search.output)) {
    const [file, line] = place.split(/:(?=\d+$)/);
    if (!byFile.has(file)) byFile.set(file, new Set());
    for (let at = Number(line) - context; at <= Number(line) + context; at++) byFile.get(file)!.add(at);
  }
  return [...byFile].map(([file, wanted]) => read(root, file, [...wanted].sort((a, b) => a - b)));
}

function read(root: string, file: string, lines: number[]): Step {
  const started = performance.now();
  const text = fs.readFileSync(path.join(root, file), 'utf8').split('\n');
  const output = lines.filter((line) => line > 0 && line <= text.length).map((line) => `${line}\t${text[line - 1]}`).join('\n');
  return { output, ms: performance.now() - started };
}

/** Search only, then search plus the reads needed to tell true hits from noise. */
function ripgrep(root: string, task: Task): { search: Result; verified: Result; exhaustive?: Result; complete?: Result } {
  const name = escape(task.member);
  if (task.scenario === 'impls') {
    const steps: Step[] = [];
    const known = new Set<string>();
    for (let bases = [name]; bases.length; ) {
      const header = `class\\s+\\w+[^{;]*\\b(extends|implements)\\s[^{;]*\\b(${bases.join('|')})\\b[^{]*\\{|interface\\s+\\w+[^{;]*\\bextends\\s[^{;]*\\b(${bases.join('|')})\\b`;
      const step = rg(root, ['-U', header]);
      steps.push(step);
      const next = [...step.output.matchAll(/\b(?:class|interface)\s+([\w$]+)/g)].map((match) => escape(match[1]));
      bases = [...new Set(next)].filter((item) => !known.has(item));
      for (const base of bases) known.add(base);
    }
    const search = grade(task, steps, 3);
    return { search, verified: search }; // The header itself settles the question.
  }
  if (task.scenario === 'signature') {
    const modifiers = '(public|private|protected|static|async|override|abstract|export|default|get|set)';
    const step = task.owner
      ? rgInFilesNaming(root, `(class|interface)\\s+${escape(task.owner)}\\b`, `^\\s*(${modifiers}\\s+)*\\*?\\s*${name}\\s*[<(]`)
      : rg(root, [`\\bfunction\\*?\\s+${name}\\b`]);
    const line = Number(task.truth[0].split(':').at(-1));
    // An annotated signature needs a few lines; an inferred one needs the body.
    const end = Math.min(task.annotated ? line + 7 : task.bodyEnd!, line + 60);
    const body = read(root, task.file, Array.from({ length: end - line + 1 }, (_, index) => line + index));
    const search = grade(task, [step]);
    // The matched line often shows the whole signature, and then there is nothing to read.
    if (squash(step.output).includes(squash(`): ${task.returns}`))) return { search, verified: search };
    return { search, verified: { ...search, calls: 2, bytes: search.bytes + Buffer.byteLength(body.output), ms: search.ms + body.ms } };
  }
  const everywhere = rg(root, ['-w', name]);
  if (task.scenario === 'unique') {
    const search = grade(task, [everywhere]);
    return { search, verified: search }; // One declaration in the repository: nothing to tell apart.
  }
  const focused = rgInFilesNaming(root, `\\b${escape(task.owner!)}\\b`, `\\.${name}\\b`);
  const search = grade(task, [focused]);
  const reads = readAround(root, focused, 5);
  const verified = {
    ...search,
    calls: 1 + reads.length,
    bytes: search.bytes + sum(reads.map((step) => Buffer.byteLength(step.output))),
    ms: search.ms + sum(reads.map((step) => step.ms)),
  };
  const exhaustive = grade(task, [everywhere]);
  // Generous to rg: a real agent cannot tell that its first search was incomplete.
  const complete = search.recall === 1 ? search : { ...exhaustive, calls: 2, bytes: search.bytes + exhaustive.bytes, ms: search.ms + exhaustive.ms };
  return { search, verified, exhaustive, complete };
}

const COMMAND = { impls: 'impls', refs: 'refs', signature: 'hover', unique: 'refs' } as const;

function lspNav(root: string, task: Task, backend: string): { result: Result; typeMatches?: boolean } {
  const base = [COMMAND[task.scenario], task.symbol, '--backend', backend];
  const steps = [execute(BIN, base, root)];
  if (steps[0].output.includes('is ambiguous')) {
    base.push('--file', task.file);
    steps.push(execute(BIN, base, root));
  }
  // The default cap hides results past 50; a second call lists everything.
  const total = /^(\d+) (?:refs?|impls?)/m.exec(steps.at(-1)!.output)?.[1];
  if (/more; raise --max/.test(steps.at(-1)!.output)) steps.push(execute(BIN, [...base, '--max', total!], root));
  const result = { ...grade(task, steps), failed: steps.at(-1)!.status === 4 };
  if (task.scenario !== 'signature') return { result };
  return { result, typeMatches: squash(steps.at(-1)!.output).includes(squash(`: ${task.returns}`).slice(0, 80)) };
}

const stop = (root: string) => execute(BIN, ['stop', '--root', root], REPO);
const status = (root: string) => JSON.parse(execute(BIN, ['status', '--root', root, '--json'], REPO).output).daemons[0];

async function quiet(): Promise<number> {
  const deadline = Date.now() + 15 * 60_000;
  while (os.loadavg()[0] > MAX_LOAD && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5000));
  return Number(os.loadavg()[0].toFixed(1));
}

async function measure(root: string, tasks: Task[], backend: string, repeats: number) {
  const loadBefore = await quiet();
  const [first] = tasks;
  const cold: number[] = [];
  const coldDef: number[] = [];
  for (let run = 0; run < repeats; run++) {
    stop(root);
    coldDef.push(execute(BIN, ['def', first.symbol, '--file', first.file, '--backend', backend], root).ms);
    stop(root);
    cold.push(execute(BIN, ['impls', first.symbol, '--file', first.file, '--backend', backend], root).ms);
  }
  const firstPass = tasks.map((task) => lspNav(root, task, backend));
  const warm: number[][] = tasks.map(() => []);
  for (let run = 0; run < repeats; run++) tasks.forEach((task, index) => warm[index].push(lspNav(root, task, backend).result.ms));
  const { rssMb, backend: name } = status(root);
  stop(root);
  return {
    backend: name,
    load: [loadBefore, Number(os.loadavg()[0].toFixed(1))],
    coldDefMs: median(coldDef),
    coldImplsMs: median(cold),
    rssMb,
    perTask: firstPass.map(({ result, typeMatches }, index) => ({ ...result, firstMs: result.ms, ms: median(warm[index]), typeMatches })),
  };
}

async function changes(root: string, task: Task) {
  const load = await quiet();
  const ask = (at = root) => {
    const step = execute(BIN, ['refs', task.symbol, '--file', task.file, '--max', '1000'], at);
    return { ms: step.ms, total: Number(/^(\d+)/.exec(step.output)?.[1] ?? 0), recall: grade(task, [step]).recall, output: step.output };
  };
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
  stop(root);
  ask();
  const warm = median(Array.from({ length: REPEATS }, () => ask().ms));
  const before = ask().total;

  const edited = task.truth[0].split(':')[0];
  const source = fs.readFileSync(path.join(root, edited), 'utf8');
  const line = source.split('\n')[Number(task.truth[0].split(':')[1]) - 1];
  fs.writeFileSync(path.join(root, edited), `// shifted\n${source}`);
  const oneFile = ask();
  const shifted = oneFile.output.includes(`${edited}:${Number(task.truth[0].split(':')[1]) + 1}:`);
  git('checkout', '-q', '--', edited);
  ask();

  const files = execFileSync('git', ['-C', root, 'ls-files', 'packages/**/*.ts'], { encoding: 'utf8' }).trim().split('\n').slice(0, 200);
  for (const file of files) fs.appendFileSync(path.join(root, file), '\n// touched\n');
  const manyFiles = ask();
  git('checkout', '-q', '--', '.');
  const restored = ask();
  stop(root);

  const worktree = `${root}-worktree`;
  git('worktree', 'add', '-q', '--detach', worktree);
  const cold = ask(worktree);
  const second = ask(worktree);
  stop(worktree);
  git('worktree', 'remove', '--force', worktree);
  return {
    load, symbol: task.symbol, warmMs: warm, editOneMs: oneFile.ms, editOneCorrect: shifted && oneFile.total === before,
    line: line.trim(), editManyMs: manyFiles.ms, filesTouched: files.length, editManyCorrect: manyFiles.total === before && restored.total === before,
    worktreeColdMs: cold.ms, worktreeWarmMs: second.ms, worktreeRecall: cold.recall, worktreeLeak: cold.output.includes(root),
  };
}

type Row = { repo: string; task: Task; rg: ReturnType<typeof ripgrep>; lsp: any; fallback: any };
const tokens = (bytes: number) => Math.round(bytes / 4);
const percent = (value: number) => `${Math.round(value * 100)}%`;
const mean = (values: number[]) => (values.length ? sum(values) / values.length : 0);
const TITLES = {
  impls: '1. Implementations of an interface or abstract class',
  refs: '2. References to a method with a common name',
  signature: '3. Signature and return type',
  unique: 'Control: references to a uniquely named type',
};

function tables(rows: Row[], repos: any[], change: any): string {
  const out: string[] = [];
  const table = (header: string[], body: (string | number)[][]) =>
    out.push(`| ${header.join(' | ')} |`, `|${header.map((_, index) => (index ? ' ---: ' : ' --- ')).join('|')}|`, ...body.map((row) => `| ${row.join(' | ')} |`), '');

  out.push('### Answer cost and quality', '');
  for (const scenario of Object.keys(TITLES) as (keyof typeof TITLES)[]) {
    const group = rows.filter((row) => row.task.scenario === scenario);
    const line = (name: string, pick: (row: Row) => Result) => {
      const results = group.map(pick);
      return [name, (sum(results.map((r) => r.calls)) / group.length).toFixed(1), tokens(sum(results.map((r) => r.bytes))), tokens(median(results.map((r) => r.bytes))),
        percent(mean(results.map((r) => r.recall))), `${results.filter((r) => r.recall === 1).length}/${group.length}`, percent(mean(results.map((r) => r.noise))), Math.round(median(results.map((r) => r.ms)))];
    };
    out.push(`**${TITLES[scenario]}** (${group.length} tasks)`, '');
    const body = [line(scenario === 'refs' ? '`rg`, files naming the type' : '`rg`, search', (row) => row.rg.search)];
    if (scenario === 'refs' || scenario === 'signature') body.push(line('`rg` + bounded reads', (row) => row.rg.verified));
    if (scenario === 'refs') body.push(line('`rg`, widened until complete', (row) => row.rg.complete!));
    body.push(line('`lsp-nav`', (row) => row.lsp));
    table(['Workflow', 'Calls per task', 'Tokens, total', 'Tokens, median', 'Mean recall', 'Complete answers', 'Mean noise', 'Median ms'], body);
  }

  out.push('### Token saving of `lsp-nav`', '');
  const versus = (group: Row[], pick: (row: Row) => Result) =>
    `${percent(1 - sum(group.map((row) => row.lsp.bytes)) / sum(group.map((row) => pick(row).bytes)))} / ` +
    percent(median(group.map((row) => 1 - row.lsp.bytes / Math.max(1, pick(row).bytes))));
  table(['Scenario (total / median task)', 'vs first `rg` search', 'vs `rg` widened until complete', 'vs `rg` + bounded reads'],
    (Object.keys(TITLES) as (keyof typeof TITLES)[]).map((scenario) => {
      const group = rows.filter((row) => row.task.scenario === scenario);
      return [TITLES[scenario], versus(group, (row) => row.rg.search), scenario === 'refs' ? versus(group, (row) => row.rg.complete!) : '-',
        scenario === 'refs' || scenario === 'signature' ? versus(group, (row) => row.rg.verified) : '-'];
    }));

  out.push('### Latency and memory', '');
  table(['Repository', 'Backend', 'Cold `def`, ms', 'Cold `impls`, ms', 'First-touch median, ms', 'Warm median, ms', 'Warm worst, ms', 'RSS after all tasks, MB', 'Mean recall', 'Failed tasks', 'Load avg'],
    repos.flatMap((repo) => [repo.native, repo.fallback].map((run: any) => [repo.name, run.backend, Math.round(run.coldDefMs), Math.round(run.coldImplsMs), Math.round(median(run.perTask.map((t: any) => t.firstMs))),
      Math.round(median(run.perTask.map((t: any) => t.ms))), Math.round(Math.max(...run.perTask.map((t: any) => t.ms))), run.rssMb, percent(mean(run.perTask.map((t: any) => t.recall))), `${run.perTask.filter((t: any) => t.failed).length}/${run.perTask.length}`, run.load.join(' → ')])));

  out.push('### Edits and worktrees', '', `\`refs ${change.symbol}\` in ${change.repo}, load average ${change.load}:`, '');
  table(['Event', 'Next answer, ms', 'Correct'], [
    ['Nothing changed (warm)', Math.round(change.warmMs), 'yes'],
    ['One file edited', Math.round(change.editOneMs), change.editOneCorrect ? 'yes' : '**no**'],
    [`${change.filesTouched} files edited`, Math.round(change.editManyMs), change.editManyCorrect ? 'yes' : '**no**'],
    ['New worktree, cold, no `node_modules`', Math.round(change.worktreeColdMs), `recall ${percent(change.worktreeRecall)}, ${change.worktreeLeak ? '**paths leaked**' : 'no leaked paths'}`],
    ['Same worktree, warm', Math.round(change.worktreeWarmMs), '-'],
  ]);
  return out.join('\n');
}

async function main() {
  const repos: any[] = [];
  const rows: Row[] = [];
  let change: any;
  for (const name of ['nest', 'excalidraw']) {
    const root = fs.realpathSync(path.join(TARGETS, name));
    console.error(`${name}: building ground truth`);
    const { tasks, loc, files } = await buildTasks(root, TASKS_PER_SCENARIO);
    console.error(`${name}: ${tasks.length} tasks; ripgrep`);
    const searches = tasks.map((task) => ripgrep(root, task));
    console.error(`${name}: lsp-nav with tsgo`);
    const native = await measure(root, tasks, 'tsgo', REPEATS);
    console.error(`${name}: lsp-nav with typescript-language-server`);
    const fallback = await measure(root, tasks, 'typescript-language-server', 1);
    if (name === 'nest') {
      console.error(`${name}: edits and worktrees`);
      change = { repo: name, ...(await changes(root, tasks.find((task) => task.scenario === 'refs' && task.truth.length > 10)!)) };
    }
    const commit = execFileSync('git', ['-C', root, 'rev-parse', '--short=10', 'HEAD'], { encoding: 'utf8' }).trim();
    repos.push({ name, commit, loc, files, native, fallback });
    tasks.forEach((task, index) => rows.push({ repo: name, task, rg: searches[index], lsp: native.perTask[index], fallback: fallback.perTask[index] }));
  }
  const machine = `${os.cpus()[0].model}, ${os.cpus().length} cores, ${Math.round(os.totalmem() / 2 ** 30)} GB`;
  fs.writeFileSync(path.join(REPO, 'benchmark/results.json'), `${JSON.stringify({ machine, node: process.version, repos, change, rows }, null, 1)}\n`);
  const report = path.join(REPO, 'BENCHMARK.md');
  const marked = /(<!-- generated:start -->\n)[\s\S]*(<!-- generated:end -->)/;
  const text = fs.existsSync(report) ? fs.readFileSync(report, 'utf8') : '<!-- generated:start -->\n<!-- generated:end -->\n';
  const generated = tables(rows, repos, change);
  fs.writeFileSync(report, text.replace(marked, (_, start, end) => `${start}\n${generated}\n${end}`));
  console.log(generated);
}

try {
  await main();
} finally {
  execute(BIN, ['stop', '--all'], REPO);
}
