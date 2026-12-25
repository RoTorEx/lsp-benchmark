// Writes SUMMARY.md and summary.csv: every ticket by language, repository and series. Reads only results.json, so it runs on any machine.
import fs from 'node:fs';
import path from 'node:path';

type Group = 'A' | 'B' | 'C';
type Run = { section: string; language: string; repo: string; size: string; task: string; kind: string; group: Group; model: string; score: { points: number; of: number; wrong: number }; tokens: number; costUsd: number; calls: number; toolCalls: number };
type Repo = { name: string; url: string };

const here = import.meta.dirname;
const root = path.join(here, '../..');
const { repos, runs }: { repos: Repo[]; runs: Run[] } = JSON.parse(fs.readFileSync(path.join(here, 'results.json'), 'utf8'));

const GROUPS: Group[] = ['A', 'B', 'C'];
const NAMES: Record<Group, string> = { A: 'no extra tool', B: 'lsp-nav', C: 'Serena' };
const LANGUAGES = ['TypeScript', 'Python', 'Rust', 'Swift'];
/** Series in the order of the report. Every section that is not listed belongs to the main series. */
const SERIES: Record<string, string> = {
  main: 'Main, Opus 5.6, told',
  'Open issues, tool offered': 'Open, Opus 5.6, offered',
  'Open issues, tool prescribed': 'Open, Opus 5.6, told',
  'Open issues with Sonnet 5.6': 'Open, Sonnet 5.6, told',
  'Open issues with Haiku 5.5': 'Open, Haiku 5.5, told',
};
const TITLES: Record<string, string> = {
  'hono-1': 'Route parameter `__proto__` gets lost',
  'hono-2': '`[object Promise]` when a component calls `use()`',
  'hono-3': 'What would matching routes by host take?',
  'backstage-1': 'People keep the rights of a group they left',
  'backstage-2': 'GitLab login popup appears after every reload',
  'backstage-3': 'What breaks if `keys()` returns a `Set`?',
  'vscode-1': 'Open Recent opens files in a new window',
  'vscode-2': 'AI features are off, but MCP registries are asked',
  'vscode-3': 'What does renaming a diff editor setting touch?',
  'container-1': 'Ordinary commands must leave cluster nodes alone',
  'container-2': 'Check names in requests to the services',
  'container-3': 'Where would a forwarding DNS handler go?',
  'aerospace-1': 'Focus jumps to the wrong window',
  'aerospace-2': 'What if binding a node no longer marks it as recent?',
  'aerospace-3': 'Rename one of two functions named `run`',
  'zigbee2mqtt-1': 'What happens when a device is renamed?',
  'zigbee2mqtt-2': 'A complete list of the bridge requests',
  'ghostfolio-1': 'Which requests ignore the time limit?',
  'ghostfolio-2': 'Rename methods shared by providers and services',
  'actual-1': 'Split `db.runQuery` into reading and writing',
  'actual-2': 'Could queries know the type of their rows?',
  'bottom-1': 'Show the group of a process',
  'bottom-2': 'Can the old options in `[flags]` go?',
  'picard-1': 'File dialogs remember the last folder',
  'picard-2': 'What happens to scripts when a plugin is off?',
  'picard-3': 'Give `update()` of the items its own name',
  'mealie-1': 'Public pages: a crafted filter shows private recipes',
  'mealie-2': 'Who may change a recipe, and where is it checked?',
  'openaerospace-1': '[1341](https://github.com/nikitabobko/AeroSpace/issues/1341): `--empty=no` in commands',
  'openaerospace-2': '[1162](https://github.com/nikitabobko/AeroSpace/issues/1162): `--monitor-pattern` for `list-monitors`',
  'openaerospace-3': '[1880](https://github.com/nikitabobko/AeroSpace/issues/1880): `focus-monitor-back-and-forth`',
  'openbottom-1': '[1345](https://github.com/ClementTsang/bottom/issues/1345): start with the last selected widget',
  'openbottom-2': '[405](https://github.com/ClementTsang/bottom/issues/405): process filter from the configuration',
  'openlapce-1': '[1065](https://github.com/lapce/lapce/issues/1065): reopen a closed tab',
  'openlapce-2': '[1884](https://github.com/lapce/lapce/issues/1884): save when the focus is lost',
  'openlapce-3': '[2146](https://github.com/lapce/lapce/issues/2146): highlight shell scripts by their first line',
  'openmealie-1': 'Renaming a recipe with a very long name fails',
  'openactual-1': '[1827](https://github.com/actualbudget/actual/issues/1827): a repeated import updates the amount',
  'opengoose-1': '[12255](https://github.com/aaif-goose/goose/issues/12255): configurable commands',
  'openz2m-1': '[30204](https://github.com/Koenkk/zigbee2mqtt/issues/30204): bridge health as Home Assistant sensors',
};

const seriesOf = (run: Run) => (run.section in SERIES ? run.section : 'main');
const languageOf = (run: Run) => run.language.replace(/, round 2$/, '');
const urlOf = (run: Run) => repos.find(({ name }) => name === run.repo)!.url;
const projectOf = (run: Run) => urlOf(run).split('/').at(-1)!;
const ticketOf = (run: Run) => run.task.replace(/-(told|sonnet|haiku)$/, '');
const titleOf = (run: Run) => TITLES[ticketOf(run)] ?? fail(`no title for ${run.task}`);
const kindOf = (run: Run) => (run.kind === 'find' ? 'question' : 'change');
function fail(message: string): never {
  throw new Error(message);
}

const unique = <T>(items: T[]) => [...new Set(items)];
const sum = (items: number[]) => items.reduce((total, item) => total + item, 0);
const of = (list: Run[], group: Group) => list.filter((run) => run.group === group);
const total = (list: Run[], group: Group, field: 'tokens' | 'costUsd') => sum(of(list, group).map((run) => run[field]));
const points = (list: Run[], group: Group) => sum(of(list, group).map(({ score }) => score.points));
const short = (value: number) => String(Number(value.toFixed(2)));
const ratio = (list: Run[], group: Group, field: 'tokens' | 'costUsd') => (total(list, group, field) / total(list, 'A', field)).toFixed(2);
/** Every ticket counts once: the geometric mean of the ratios. */
const perTicket = (list: Run[], group: Group, field: 'tokens' | 'costUsd') => {
  const ratios = unique(list.map(({ task }) => task)).map((task) => {
    const same = list.filter((run) => run.task === task);
    return Math.log(total(same, group, field) / total(same, 'A', field));
  });
  return Math.exp(sum(ratios) / ratios.length).toFixed(2);
};
const all = (cell: (group: Group) => string) => GROUPS.map(cell).join(' / ');
const row = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`;
const table = (head: string[], rows: (string | number)[][]) => [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n');

const NUMBERS = ['Points A / B / C', 'Tokens A / B / C, million', 'B to A', 'C to A', 'Cost A / B / C, $', 'B to A', 'C to A'];
/** `each` divides by the number of runs, so tickets with one and two runs can be compared. */
const numbers = (list: Run[], each = false) => {
  const count = each ? of(list, 'A').length : 1;
  if (unique(GROUPS.map((group) => of(list, group).length)).length > 1) fail(`uneven groups: ${list[0].task}`);
  return [
    `${all((group) => short(points(list, group) / count))} of ${sum(of(list, 'A').map(({ score }) => score.of)) / count}`,
    all((group) => (total(list, group, 'tokens') / count / 1e6).toFixed(2)),
    ratio(list, 'B', 'tokens'),
    ratio(list, 'C', 'tokens'),
    all((group) => (total(list, group, 'costUsd') / count).toFixed(2)),
    ratio(list, 'B', 'costUsd'),
    ratio(list, 'C', 'costUsd'),
  ];
};
const tickets = (list: Run[]) => unique(list.map(ticketOf)).length;
const inSeries = (series: string) => runs.filter((run) => seriesOf(run) === series);
const keys = Object.keys(SERIES);

const bySeries = keys.map((series) => {
  const list = inSeries(series);
  return [SERIES[series], tickets(list), list.length, all((group) => short(points(list, group))) + ` of ${short(sum(of(list, 'A').map(({ score }) => score.of)))}`, perTicket(list, 'B', 'tokens'), perTicket(list, 'B', 'costUsd'), perTicket(list, 'C', 'tokens'), perTicket(list, 'C', 'costUsd')];
});
const split = (names: (list: Run[]) => string[], name: (run: Run) => string) =>
  keys.flatMap((series) => {
    const list = inSeries(series);
    return names(list).map((value) => {
      const part = list.filter((run) => name(run) === value);
      return { series, value, part };
    });
  });
const byLanguage = split((list) => LANGUAGES.filter((language) => list.some((run) => languageOf(run) === language)), languageOf)
  .sort((a, b) => LANGUAGES.indexOf(a.value) - LANGUAGES.indexOf(b.value))
  .map(({ series, value, part }) => [value, SERIES[series], tickets(part), part.length, ...numbers(part)]);
const byRepo = split((list) => unique(list.map(urlOf)), urlOf)
  .sort((a, b) => LANGUAGES.indexOf(languageOf(a.part[0])) - LANGUAGES.indexOf(languageOf(b.part[0])) || projectOf(a.part[0]).localeCompare(projectOf(b.part[0])) || keys.indexOf(a.series) - keys.indexOf(b.series))
  .map(({ series, value, part }) => [languageOf(part[0]), `[${projectOf(part[0])}](${value})`, SERIES[series], tickets(part), part.length, ...numbers(part)]);
const byTicket = (language: string) => {
  const list = runs.filter((run) => languageOf(run) === language);
  return unique(list.map(({ task }) => task))
    .map((task) => list.filter((run) => run.task === task))
    .sort(([a], [b]) => projectOf(a).localeCompare(projectOf(b)) || ticketOf(a).localeCompare(ticketOf(b)) || keys.indexOf(seriesOf(a)) - keys.indexOf(seriesOf(b)))
    .map((part) => [projectOf(part[0]), ticketOf(part[0]), titleOf(part[0]), kindOf(part[0]), SERIES[seriesOf(part[0])], of(part, 'A').length, ...numbers(part, true)]);
};

const text = `# Summary of the benchmark

<!-- Generated by \`node benchmark/agents/summary.ts\`. Do not edit. -->

${runs.length} runs of fresh agents on ${tickets(runs)} tickets from ${unique(runs.map(urlOf)).length} repositories in ${unique(runs.map(languageOf)).length} languages. Three groups got the same tickets: **A** ${NAMES.A}, **B** \`${NAMES.B}\`, **C** ${NAMES.C}.

- **Main** series: tickets chosen by hand, many of them because many places have to be found. **Open** series: issues that were open at that time.
- **Told**: groups B and C had to use their tool. **Offered**: the tool was there, and the prompt did not mention it.
- "B to A" is the use of group B divided by that of group A: 0.80 means a fifth less, 1.10 a tenth more.
- One ticket proves little: two runs of the same group differed by up to 2.25 times. The report with all limits is [MATRIX.md](MATRIX.md), the same numbers for a spreadsheet are in [summary.csv](summary.csv).

## Series

Here every ticket counts once, whatever its size (geometric mean).

${table(['Series', 'Tickets', 'Runs', 'Points A / B / C', 'Tokens, B to A', 'Cost, B to A', 'Tokens, C to A', 'Cost, C to A'], bySeries)}

## Languages

Here and in the next table the ratios divide the sums, so large tickets weigh more.

${table(['Language', 'Series', 'Tickets', 'Runs', ...NUMBERS], byLanguage)}

## Repositories

${table(['Language', 'Repository', 'Series', 'Tickets', 'Runs', ...NUMBERS], byRepo)}

## Tickets

Points, tokens and cost are the mean of one run. "Runs" is the number per group.

${LANGUAGES.map((language) => `### ${language}\n\n${table(['Repository', 'Ticket', 'Task', 'Kind', 'Series', 'Runs', ...NUMBERS], byTicket(language))}`).join('\n\n')}
`;
fs.writeFileSync(path.join(root, 'SUMMARY.md'), text);

const quote = (value: string | number) => (/[",\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value));
const plain = (title: string) => title.replace(/\[(\d+)\]\([^)]*\)/, '#$1').replaceAll('`', '');
const lines = [
  ['language', 'repository', 'url', 'size', 'ticket', 'task', 'kind', 'series', 'model', 'group', 'tool', 'points', 'points_max', 'wrong_claims', 'tokens', 'cost_usd', 'calls', 'tool_calls'],
  ...runs.map((run) => [languageOf(run), projectOf(run), urlOf(run), run.size, ticketOf(run), plain(titleOf(run)), kindOf(run), SERIES[seriesOf(run)], run.model, run.group, NAMES[run.group], run.score.points, run.score.of, run.score.wrong, run.tokens, run.costUsd.toFixed(4), run.calls, run.toolCalls]),
];
fs.writeFileSync(path.join(root, 'summary.csv'), `${lines.map((line) => line.map(quote).join(',')).join('\n')}\n`);
