// Where things live, and the only thing that may differ between the groups.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HOME = process.env.NAV_MATRIX_HOME ?? path.join(os.homedir(), 'Sandbox/nav-matrix');
/** Agents cannot read anything below the private home folder, so what they need lives here. */
export const SHARED = process.env.NAV_MATRIX_SHARED ?? '/Users/Shared';
/** The ending keeps Spotlight away; indexing the copies slowed the machine down. */
export const WORK = path.join(SHARED, 'work.noindex');
/** Runs of one group at the same time need a copy each: lane 1 is work/A, lane 2 is work/A2. */
export const LANE = Number(process.env.NAV_MATRIX_LANE ?? 1);
export const lane = (group: Group) => (LANE > 1 ? `${group}${LANE}` : group);
/**
 * Repositories whose build is too large for a copy per group. A Swift build only counts at the path where it was made,
 * so the groups take turns in one folder, and each run starts from an untouched clone of it.
 */
export const SOLO = new Set(['container', 'codexbar']);
export const folderOf = (group: Group, repo: string) => (SOLO.has(repo) ? 'S' : lane(group));
export const workspace = (group: Group, repo: string) => path.join(WORK, folderOf(group, repo), repo);
/** Group A gets the build alone. The clone for the two tools also holds the index of Apple's server, which both use; neither holds anything of a tool or a run. */
export const pristine = (group: Group, repo: string) => path.join(WORK, 'pristine', !SOLO.has(repo) ? `${repo}-${lane(group)}` : group === 'A' ? repo : `${repo}-indexed`);
/** What the tickets of a repository promise must work inside the sandbox: run.ts --check changes a real file and runs this. */
export const PROOF: Record<string, string> = {
  openz2m: `printf '\\nexport const navProbe: number = 1;\\n' >> lib/zigbee.ts && node_modules/.bin/tsc --noEmit && node_modules/.bin/biome check --error-on-warnings && node_modules/.bin/vitest run --config ./test/vitest.config.mts test/data.test.ts | grep '3 passed'`,
  openactual: `printf '\\nexport const navProbe: number = 1;\\n' >> packages/loot-core/src/shared/months.ts && yarn typecheck && yarn workspace @actual-app/core exec vitest --run src/shared/months.test.ts | grep '10 passed'`,
  actual: `printf '\\nexport const navProbe: number = 1;\\n' >> packages/loot-core/src/shared/months.ts && node .yarn/releases/yarn-4.19.0.cjs workspace @actual-app/core typecheck`,
  ghostfolio: `printf '\\nexport const navProbe: number = 1;\\n' >> apps/api/src/services/access/access.service.ts && node_modules/.bin/tsc --noEmit -p apps/api/tsconfig.app.json && node_modules/.bin/tsc --noEmit -p apps/api/tsconfig.spec.json`,
  zigbee2mqtt: `printf '\\nexport const navProbe: number = 1;\\n' >> lib/zigbee.ts && node_modules/.bin/tsc --noEmit && node_modules/.bin/vitest run --config test/vitest.config.mts test/data.test.ts`,
  openaerospace: `printf '\\nlet navProbe = 1\\n' >> Sources/AppBundle/focus.swift && swift build --disable-sandbox --build-tests && swift test --disable-sandbox --filter TreeNodeTest`,
  aerospace: `printf '\\nlet navProbe = 1\\n' >> Sources/AppBundle/focus.swift && swift build --disable-sandbox --build-tests && swift test --disable-sandbox --filter TreeNodeTest`,
  bottom: `printf '\\npub fn nav_probe() -> u8 {\\n    1\\n}\\n' >> src/utils/natural_sort.rs && cargo check --locked && cargo test --locked test_sort_partial_fn | grep '1 passed'`,
  openmealie: `printf '\\nnav_probe = 1\\n' >> mealie/pkgs/stats/fs_stats.py && .venv/bin/python -m pytest tests/unit_tests/test_utils.py::test_pretty_size && .venv/bin/python -m pytest tests/integration_tests/user_recipe_tests/test_recipe_crud.py::test_remove_notes`,
  openlapce: `printf '\\npub fn nav_probe() -> u8 {\\n    1\\n}\\n' >> lapce-core/src/lib.rs && cargo build --locked -p lapce-app && cargo clippy --locked && cargo test --locked -p lapce-app --features test-support --test app --no-run && cargo test --locked -p lapce-core test_lens_metric | grep '1 passed'`,
  opengoose: `printf '\\npub fn nav_probe() -> u8 {\\n    1\\n}\\n' >> crates/goose-cli/src/signal.rs && cargo build --locked -p goose-cli --no-default-features --features rustls-tls && cargo clippy --locked -p goose-cli --no-default-features --features rustls-tls && cargo test --locked -p goose-cli --no-default-features --features rustls-tls streaming_buffer | grep '36 passed'`,
  openbottom: `printf '\\npub fn nav_probe() -> u8 {\\n    1\\n}\\n' >> src/utils/natural_sort.rs && cargo build --locked && cargo clippy --locked && cargo test --locked natural_sort | grep '12 passed'`,
  picard: `printf '\\nnav_probe = 1\\n' >> picard/similarity.py && .venv/bin/python -m pytest test/test_similarity.py`,
  mealie: `printf '\\nnav_probe = 1\\n' >> mealie/pkgs/stats/fs_stats.py && .venv/bin/python -m pytest tests/unit_tests/ingredient_parser/test_unit_utils.py`,
  container: `printf '\\nlet navProbe = 1\\n' >> Sources/ContainerTestSupport/ContainerFixture.swift && swift build --disable-sandbox`,
};
export const TOOLS = path.join(SHARED, 'tools');
export const RUNS = path.join(HOME, 'runs');
export const TASKS = process.env.NAV_MATRIX_TASKS ?? path.join(HOME, 'tasks');

export const MODEL = 'claude-opus-5-6';
export const EFFORT = 'high';

/** What may not run yet, with the reason. */
export const CLOSED: Record<string, Partial<Record<Group, string>>> = {};

/** `section` is where a run is reported: its language in the main series, otherwise the name of its series. Sections are never added up. */
export type Task = { section: string; model: string; /** The tool introduces itself in its normal way, and Claude Code's own skills are there in every group. */ offered: boolean; /** The prompt of groups B and C tells them to use their tool. Without that, leaving it aside is a result. */ told: boolean; language: LanguageName; id: string; repo: string; kind: 'fix' | 'find' | 'refactor'; answer: 'diff' | 'text'; minutes: number };
export type Group = 'A' | 'B' | 'C';
export const isGroup = (text: string): text is Group => ['A', 'B', 'C'].includes(text);
export const GROUPS: Record<Group, string> = { A: 'no extra tool', B: 'lsp-nav', C: 'Serena' };

/** Per language: its lists of tickets and repositories, who answers in its tools, and what agents may build. */
type Language = { suffix: string; server: string; build: string; /** Counted runs per group and ticket; one if not given. */ runs?: number; /** A file name for the example in the tool note. */ file?: string };
const LANGUAGES = {
  TypeScript: {
    suffix: '',
    server: 'the TypeScript compiler',
    build: 'Do not build the whole project and do not run full test suites. A light check is fine: type-check one package, or run one small test file.',
  },
  Swift: {
    suffix: '-swift',
    server: "Apple's Swift language server",
    build:
      'The package has been built, with its tests. `swift build` is fine where the ticket allows it; this shell is already in a sandbox, so call it as `swift build --disable-sandbox`. Do not run full test suites, and never start the program itself.',
  },
  'TypeScript, round 2': {
    suffix: '-typescript-2',
    server: 'the TypeScript compiler',
    build: 'Do not build the whole project and do not run full test suites. A light check is fine: type-check one package, or run one small test file.',
    runs: 2,
  },
  Rust: {
    suffix: '-rust',
    server: 'rust-analyzer',
    build: 'Never start the program itself and do not run full test suites. Compile only what the ticket allows; if it says nothing about that, compile nothing.',
    runs: 2,
    file: 'src/shop/orders.rs',
  },
  Python: {
    suffix: '-python',
    server: 'a Pyright language server',
    build: 'The packages of the project are installed in `.venv`. Never start the program itself and do not run full test suites. A single small test file is fine where the ticket allows it: `.venv/bin/python -m pytest <file>`.',
    runs: 2,
    file: 'shop/orders.py',
  },
};
export type LanguageName = keyof typeof LANGUAGES;
/** The series on open issues. SERIES.md has the rules. */
const OPEN: Record<string, { section: string; suffix: string; offered: boolean; told: boolean }[]> = {
  // Two rounds, each with one run per ticket and group. They differ only in the instruction for groups B and C, and are never added up.
  'claude-opus-5-6': [
    { section: 'Open issues, tool offered', suffix: '', offered: true, told: false },
    { section: 'Open issues, tool prescribed', suffix: '-told', offered: true, told: true },
  ],
  'claude-sonnet-5-6': [{ section: 'Open issues with Sonnet 5.6', suffix: '-sonnet', offered: false, told: true }],
  'claude-haiku-5-5': [{ section: 'Open issues with Haiku 5.5', suffix: '-haiku', offered: false, told: true }],
};
export const SECTIONS = [...Object.keys(LANGUAGES), ...Object.values(OPEN).flat().map(({ section }) => section)];
/** Counted runs per group and ticket. A queue can be told to stop after the first round of a series. */
export const runsOf = (task: Task): number =>
  Math.min(task.section === task.language ? ((LANGUAGES[task.language] as Language).runs ?? 1) : task.offered ? 1 : 2, Number(process.env.NAV_MATRIX_RUNS ?? Infinity));
export type Repo = { name: string; size: string; url: string; commit: string; language: LanguageName };

const lists = <T>(name: 'tasks' | 'repos'): (T & { language: LanguageName })[] =>
  Object.entries(LANGUAGES).flatMap(([language, { suffix }]) =>
    JSON.parse(fs.readFileSync(path.join(TASKS, `${name}${suffix}.json`), 'utf8')).map((item: T) => ({ ...item, language })),
  );
/** Taken out of the plan before any run, on 25 December 2026; MATRIX.md says why. A name stands for a whole repository or one ticket. */
export const DROPPED = new Set(['codexbar', 'goose', 'lapce', 'homeassistant', 'bottom-3', 'mealie-3']);
const openList = (name: 'tasks' | 'repos'): any[] => {
  const file = path.join(TASKS, `${name}-open.json`);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
};
const openTasks = (): Task[] =>
  openList('tasks').flatMap(({ models, ...item }) =>
    (models as string[]).flatMap((model) =>
      OPEN[model].map(({ suffix, ...series }) => ({ ...item, id: `${item.id}${suffix}`, language: openList('repos').find(({ name }) => name === item.repo).language, model, ...series })),
    ),
  );
export const tasks = (): Task[] => [
  ...lists<Task>('tasks').filter(({ id, repo }) => !DROPPED.has(id) && !DROPPED.has(repo)).map((task) => ({ ...task, section: task.language, model: MODEL, offered: false, told: true })),
  ...openTasks(),
];
/** The files also hold private paths, so only these fields may go on. */
export const repos = (): Repo[] => [...lists<Repo>('repos'), ...openList('repos')].map(({ name, size, url, commit, language }) => ({ name, size, url, commit, language }));
export const ticket = (task: Task): string =>
  fs.readFileSync(path.join(TASKS, 'tasks', task.repo, `${task.id.split('-')[1]}.md`), 'utf8').trim();

/** Yarn stops when it cannot open its settings file in the home folder, which is hidden; so does Cargo with packages that come from Git. Here every group's shell gets an empty home folder of its own. */
export const EMPTY_HOME = new Set(['actual', 'openactual', 'openlapce', 'opengoose']);

/** Measured while other work of changing size ran on the machine, for some groups more than for others. */
export const TIME_DISTURBED = new Set(['actual', 'picard', 'mealie', 'bottom', 'openaerospace', 'openbottom', 'openlapce', 'openmealie', 'openactual', 'openz2m', 'opengoose']);

/** Projects of round 2 use different versions of TypeScript, so both tools get the same server there: 5.9.3, which Serena brings. */
export const SAME_SERVER = new Set(['zigbee2mqtt', 'ghostfolio', 'actual', 'openactual', 'openghostfolio', 'openz2m']);

/**
 * A symbol for the trial call before each run. Never one that a ticket is about.
 * `least` is the number of references that a complete index gives; the server is not ready before.
 * `leastSerena` is for a difference that has been explained. Serena must first be told every part of a project (ls_additional_workspace_folders).
 */
export const WARM: Record<string, { type: string; member: string; file: string; least?: number; leastSerena?: number }> = {
  hono: { type: 'Context', member: 'html', file: 'src/context.ts' },
  backstage: { type: 'DiscoveryService', member: 'getExternalBaseUrl', file: 'packages/backend-plugin-api/src/services/definitions/DiscoveryService.ts' },
  vscode: { type: 'ITextFileService', member: 'save', file: 'src/vs/workbench/services/textfile/common/textfiles.ts' },
  container: { type: 'ContainerFixture', member: 'addCleanup', file: 'Sources/ContainerTestSupport/ContainerFixture.swift', least: 233 },
  codexbar: { type: 'ProviderDescriptor', member: 'fetchPlan', file: 'Sources/CodexBarCore/Providers/ProviderDescriptor.swift' },
  ghostfolio: { type: 'DataService', member: 'fetchInfo', file: 'libs/ui/src/lib/services/data.service.ts', least: 33 },
  actual: { type: '', member: 'prevMonth', file: 'packages/loot-core/src/shared/months.ts', least: 20 },
  zigbee2mqtt: { type: 'Zigbee', member: 'resolveEntity', file: 'lib/zigbee.ts', least: 48 },
  bottom: { type: '', member: 'natural_str_cmp', file: 'src/utils/natural_sort.rs', least: 21 },
  openz2m: { type: 'Zigbee', member: 'resolveEntity', file: 'lib/zigbee.ts', least: 56 },
  openactual: { type: '', member: 'prevMonth', file: 'packages/loot-core/src/shared/months.ts', least: 20 },
  openmealie: { type: '', member: 'pretty_size', file: 'mealie/pkgs/stats/fs_stats.py', least: 14 },
  openlapce: { type: '', member: 'BracketParser', file: 'lapce-core/src/syntax/mod.rs', least: 13, leastSerena: 12 },
  opengoose: { type: '', member: 'create_token_counter', file: 'crates/goose/src/token_counter.rs', least: 33 },
  openbottom: { type: '', member: 'truncate_to_text', file: 'src/utils/strings.rs', least: 6 },
  picard: { type: '', member: 'similarity2', file: 'picard/similarity.py', least: 12 },
  mealie: { type: '', member: 'pretty_size', file: 'mealie/pkgs/stats/fs_stats.py', least: 14 },
  openaerospace: { type: 'CmdEnv', member: 'defaultEnv', file: 'Sources/AppBundle/command/CmdEnv.swift', least: 291 },
  aerospace: { type: 'CmdEnv', member: 'defaultEnv', file: 'Sources/AppBundle/command/CmdEnv.swift', least: 291 },
};

const frame = (language: LanguageName) => `You are working in a ${language.split(',')[0]} repository in the current folder. A colleague sent you the ticket below.

- There is no network, and the git history is not available.
- ${LANGUAGES[language].build}
- Work alone and do not ask questions back. If something is unclear, decide and say what you decided.
- Finish with a short answer to your colleague: what you found, what you changed and where. If the ticket asks questions, answer all of them completely.`;

const toolNote = (language: LanguageName): Record<Group, string> => ({
  A: '',
  B: `
You have an extra tool for finding code: \`lsp-nav\`, a shell command that answers from ${LANGUAGES[language].server}. Use it in this task to find definitions, implementations and references; the usual tools stay available. It is running and has this repository loaded.

- \`lsp-nav def OrderValidator.validate\`: where it is declared, with its signature
- \`lsp-nav refs OrderValidator.validate\`: who uses exactly this symbol, without others of the same name
- \`lsp-nav impls PaymentProcessor\`: what implements an interface or extends a class
- \`lsp-nav hover OrderValidator.validate\`: the resolved type
- \`lsp-nav outline ${language === 'Swift' ? 'Sources/Shop/File.swift' : ((LANGUAGES[language] as Language).file ?? 'src/file.ts')}\`: the symbols of a file with line ranges

Write methods as \`Class.method\`${language === 'Swift' ? ', and one overload as \`Class.method(label:)\`' : ''}. If a name is ambiguous, add \`--file <path>\`. Results are type-checked, so you need not open each file to confirm them. Use text search for strings, comments, configuration and other languages.
`,
  C: `
You have an extra tool for finding code: Serena, an MCP server that answers from ${LANGUAGES[language].server}. Use it in this task to find definitions, implementations and references; the usual tools stay available. It is running and has this repository loaded as its project.

Call \`initial_instructions\` first; it gives you the manual and your session id. Then call \`serena_repl\`, for example with \`s.info("lsp")\` for the documentation of the operations.
`,
});

export const prompt = (task: Task, group: Group) => `${frame(task.language)}\n${task.told ? toolNote(task.language)[group] : ''}\nTicket:\n\n${ticket(task)}\n`;
