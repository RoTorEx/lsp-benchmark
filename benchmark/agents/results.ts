// From finished runs to the table:
//   node benchmark/agents/results.ts blind <repository or ticket> <folder>   write its answers as X, Y and Z, for the reviewer
//   node benchmark/agents/results.ts again <ticket> <folder>   write the repeats of one group, mixed with an old answer of each other group
//   node benchmark/agents/results.ts table   collect runs and scores into results.json and generate MATRIX.md
import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GROUPS, HOME, MODEL, repos as listRepos, RUNS, runsOf, SECTIONS, SOLO, tasks, TIME_DISTURBED, type Group, type Task } from './config.ts';
import { counting, reading, shellSeconds } from './run.ts';

const PROJECT = path.resolve(import.meta.dirname, '../..');
/** Which letter is which group, drawn anew for each ticket. The reviewer must not see this file. */
/** Sentences that a person replaced: { ticket: { letter: [[old, new]] } }. */
const EDITS = path.join(HOME, 'edits.json');
const LETTERS = path.join(HOME, 'letters.json');
/** Per ticket and letter, copied from what the reviewer wrote. */
const SCORES = path.join(HOME, 'scores');
const groups = Object.keys(GROUPS) as Group[];
const json = (file: string) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : undefined);

/** What the reviewer writes for one answer. Points are weighted in the key; "wrong" counts false claims and harmful changes. */
type Score = { points: number; of: number; places?: number; placesOf?: number; wrong: number; note?: string };
type Run = { group: Group; task: Task; /** 1, or 2 where every group works on a ticket twice; 0 for a run that ignored its tool and does not count. */ turn: number; dir: string; result: any; ignored: number; spoiled: number };

/** The runs that count for a ticket: the finished ones, as many as planned, or a repeat in which the agent ignored its tool again. */
function runs(): Run[] {
  const found: Run[] = [];
  for (const task of tasks())
    for (const group of groups) {
      const all: { dir: string; result: any }[] = [];
      for (let n = 1; fs.existsSync(path.join(RUNS, group, `${task.id}.${n}`)); n++) {
        const dir = path.join(RUNS, group, `${task.id}.${n}`);
        all.push({ dir, result: json(path.join(dir, 'result.json')) ?? { status: 'spoiled' } });
      }
      const ignored = all.filter(({ result }) => result.status === 'tool-unused');
      const counted = counting(all.map(({ result }) => result), task).map((index) => all[index]!);
      const spoiled = all.filter(({ result }) => ['spoiled', 'limit'].includes(result.status)).length;
      // What happened to a ticket as a whole belongs to its first row, so that totals do not count it twice.
      counted.forEach((run, index) => found.push({ group, task, turn: index + 1, ...run, ignored: index ? 0 : ignored.length, spoiled: index ? 0 : spoiled }));
    }
  return found;
}

/** Runs that do not count: void (a fault of the experiment touched the whole ticket), replaced (one group's tool was set up wrongly),
 *  limit (cut off by the usage limit) or spoiled (something of the run broke). All in which an agent worked are named. */
const uncounted = tasks().flatMap((task) =>
  groups.flatMap((group) => {
    const found: { task: Task; group: Group; result: any }[] = [];
    for (let n = 1; fs.existsSync(path.join(RUNS, group, `${task.id}.${n}`)); n++) {
      const result = json(path.join(RUNS, group, `${task.id}.${n}`, 'result.json'));
      if (['void', 'replaced', 'limit', 'spoiled'].includes(result?.status) && result.tokens) found.push({ task, group, result });
    }
    return found;
  }),
);

/** Runs that ignored their tool, where the ticket was run again. Named and compared, not counted. */
const setAside = (counted: Run[]): Run[] =>
  tasks().flatMap((task) =>
    groups.flatMap((group) => {
      const found: Run[] = [];
      for (let n = 1; fs.existsSync(path.join(RUNS, group, `${task.id}.${n}`)); n++) {
        const dir = path.join(RUNS, group, `${task.id}.${n}`);
        const result = json(path.join(dir, 'result.json'));
        if (result?.status === 'tool-unused' && !counted.some((run) => run.dir === dir)) found.push({ group, task, turn: 0, dir, result, ignored: 0, spoiled: 0 });
      }
      return found;
    }),
  );

/** Whose answer it is, as letters.json names it: the group, and the turn where there are two. */
const ownerOf = ({ group, task, turn }: Run): string => (runsOf(task) > 1 || !turn ? `${group}${turn}` : group);
const plannedRuns = (task: Task): number => runsOf(task) * groups.length;

/** A group whose first runs on this ticket were replaced. Its repeats are scored in a second package, under fresh letters. */
const repeated = ({ group, task }: Run): boolean =>
  uncounted.some((item) => item.result.status === 'replaced' && item.group === group && item.task.id === task.id);
const AGAIN = '-again';
/** A smaller model is scored after its first runs, because they decide whether second ones follow. Those come in a package of their own. */
const inStages = (task: Task): boolean => task.model !== MODEL;
const SECOND = '-second';

/** Names that only the tools have. Anything less certain is part of some repository, so it is listed for a person to decide. */
const neutral = (text: string) =>
  text
    .replaceAll(/\/Users\/Shared\/work(\.noindex)?\/[ABCS]\d?\//g, '/work/')
    .replaceAll(/`[^`\n]*\blsp-nav\b[^`\n]*`|\blsp-nav( (refs|impls|def|hover|outline|check|status|stop)\b)?/gi, 'search')
    .replaceAll(/`?\b(serena(_repl)?|find_(symbol|referencing_symbols|implementations|declaration)|get_symbols_overview)\b`?/gi, 'search');
const SUSPICIOUS = /\b(search (refs|impls|def|hover|outline)|the tool|MCP|LSP|language server|REPL|semantic|compiler|text search|searching|searched|grep|rg)\b/i;

/** `what` is a repository or one ticket. With `again`: the repeats and one old answer of each other group, so that a repeat does not show its group. */
function blind(what: string, folder: string, again = false, second = false): void {
  const wanted = tasks().filter(({ id, repo }) => id === what || repo === what);
  const isWanted = ({ task }: Run) => wanted.some(({ id }) => id === task.id);
  if (second && !wanted.every(inStages)) throw new Error(`${what} is not scored in stages`);
  const mine = runs().filter((run) => isWanted(run) && (!inStages(run.task) || run.turn === (second ? 2 : 1)));
  if (!folder || !wanted.length || mine.length !== sum(wanted.map((task) => (inStages(task) ? groups.length : plannedRuns(task))))) throw new Error(`${what} is not complete, or no folder was given`);
  if (again) mine.push(...setAside(mine).filter((run) => isWanted(run) && repeated(run)));
  const letters: Record<string, Record<string, string>> = json(LETTERS) ?? {};
  for (const task of wanted) {
    const key = `${task.id}${again ? AGAIN : second ? SECOND : ''}`;
    if (!letters[key]) {
      const here = mine.filter((item) => item.task.id === task.id);
      if (again && !here.some(repeated)) throw new Error(`${task.id} has no repeats`);
      const others = groups.map((group) => here.filter((item) => item.group === group && !repeated(item))).filter((list) => list.length);
      const left = (again ? [...here.filter(repeated), ...others.map((list) => list[randomInt(list.length)])] : here).map(ownerOf);
      letters[key] = Object.fromEntries([...'UVWXYZ'].slice(-left.length).map((letter) => [letter, left.splice(randomInt(left.length), 1)[0]]));
    }
    const dir = path.join(folder, key);
    fs.mkdirSync(dir, { recursive: true });
    for (const [letter, owner] of Object.entries(letters[key])) {
      const run = mine.find((item) => item.task.id === task.id && ownerOf(item) === owner)!;
      const read = (name: string) => neutral(fs.readFileSync(path.join(run.dir, name), 'utf8')).trim();
      const patch = neutral(fs.readFileSync(path.join(run.dir, 'diff.patch'), 'utf8')); // Not trimmed: a last line that is only a space belongs to it.
      let answer = read('answer.md');
      for (const [old, replacement] of json(EDITS)?.[key]?.[letter] ?? []) {
        if (answer.split(old).length !== 2) throw new Error(`${key} ${letter}: this text is not there exactly once: ${old}`);
        answer = answer.replace(old, () => replacement);
      }
      for (const line of answer.split('\n')) {
        const at = line.search(SUSPICIOUS);
        if (at >= 0) console.log(`check ${key} ${letter}: ${line.slice(Math.max(0, at - 90), at + 110)}`);
      }
      const stopped = run.result.timedOut ? 'This run was stopped by the time limit.\n\n' : '';
      fs.writeFileSync(path.join(dir, `${letter}.md`), `${stopped}# Answer\n\n${answer}\n\n# Changes\n\n${patch.trim() ? `\`\`\`diff\n${patch}\`\`\`` : 'None.'}\n`);
    }
  }
  fs.writeFileSync(LETTERS, `${JSON.stringify(letters, null, 1)}\n`);
  console.log(`written to ${folder}`);
}

const scoredAs = (run: Run): string => `${run.task.id}${repeated(run) ? AGAIN : inStages(run.task) && run.turn === 2 ? SECOND : ''}`;
const letterOf = (run: Run) => Object.entries(json(LETTERS)?.[scoredAs(run)] ?? {}).find(([, owner]) => owner === ownerOf(run))?.[0] ?? '';
const number = (value: number) => Math.round(value).toLocaleString('en-US');
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const row = (cells: unknown[]) => `| ${cells.join(' | ')} |`;
const head = (cells: string[]) => [row(cells), row(cells.map(() => '---'))];

const totals = (rows: any[]): string[] => [
    ...head(['Group', 'Runs', 'Points', 'Wrong claims', 'Tokens', 'Cost', 'Time', 'Calls', 'Calls to the tool', 'Runs that ignored the tool']),
    ...groups.map((group) => {
      const mine = rows.filter((item) => item.group === group);
      const scored = mine.flatMap(({ score }) => score ?? []);
      return row([`${group}: ${GROUPS[group]}`, mine.length, scored.length ? `${Number(sum(scored.map((item) => item.points)).toFixed(2))} of ${sum(scored.map((item) => item.of))} (${scored.length} scored)` : 'not scored',
        scored.length ? sum(scored.map((item) => item.wrong)) : '', number(sum(mine.map(({ tokens }) => tokens))), `$${sum(mine.map(({ costUsd }) => costUsd ?? 0)).toFixed(2)}`,
        mine.every(({ timeComparable }) => timeComparable) ? `${number(sum(mine.map(({ seconds }) => seconds)))} s` : 'not compared', sum(mine.map(({ calls }) => calls)), group === 'A' ? '' : sum(mine.map(({ toolCalls }) => toolCalls)), group === 'A' ? '' : sum(mine.map(({ ignoredTool }) => ignoredTool))]); // prettier-ignore
    }),
  ]; // prettier-ignore

/** What a reader must know before the numbers of a smaller model. */
const SMALLER: Record<string, string> = {
  'Open issues with Sonnet 5.6': 'Seven tickets: two each for Swift, Rust and TypeScript, and one for Python, because the open tickets contain only one. That one allows no conclusion of its own for Python.',
  'Open issues with Haiku 5.5': 'Four tickets, one per language, so nothing can be concluded for a single language.',
}; // prettier-ignore

/** The two rounds on open issues. Where the prompt does not mention the tool, the first question is who took it. */
const offered = (rows: any[], told: boolean): string[] => [
  told
    ? 'Second round: does the tool help in ordinary work when it is used? Groups B and C were told to use their tool, in the words of the main series. Everything else is as in the first round, and the prompt of group A is the same. A run that ignored its tool was repeated once.'
    : 'First round: do agents take a tool that nobody mentions? The prompt was the same in all groups. Each tool was there in the way it normally introduces itself, and a run without it counts.', '',
  'There is one run per ticket and group in each round, so chance weighs heavily. The rounds are never averaged; each is compared with its own group A.', '',
  'The plan was changed on 25 December 2026, at 03:01 Warsaw time, after the first runs: at first both rounds were to go without the instruction. In the four runs with a tool on the first two tickets, no agent had searched with it. A second round of the same kind would only have measured chance.', '',
  ...head(['Group', 'Runs that used the tool', 'Calls to it']),
  ...(['B', 'C'] as Group[]).map((group) => {
    const own = rows.filter((item) => item.group === group);
    return row([`${group}: ${GROUPS[group]}`, `${own.filter(({ toolCalls }) => toolCalls).length} of ${own.length}`, sum(own.map(({ toolCalls }) => toolCalls))]);
  }), '',
]; // prettier-ignore
const mean = (values: number[]) => sum(values) / values.length;
/** Two-sided 95 % point of Student's t, by degrees of freedom; between the entries the one before is used, which is the careful side. */
const T95: [number, number][] = [[1, 12.71], [2, 4.303], [3, 3.182], [4, 2.776], [5, 2.571], [6, 2.447], [7, 2.365], [8, 2.306], [9, 2.262], [10, 2.228], [12, 2.179], [15, 2.131], [17, 2.11], [20, 2.086], [25, 2.06], [30, 2.042], [40, 2.021], [60, 2]]; // prettier-ignore

/** Each ticket counts once, whatever its size: the mean of a group on a ticket, divided by the mean of group A there. */
type Measure = 'tokens' | 'costUsd' | 'calls' | 'rounds' | 'textSearches' | 'filesRead' | 'filesChanged';
function ratios(rows: any[], group: Group, key: Measure): number[] {
  return [...new Set(rows.map(({ task }) => task))].flatMap((task) => {
    const of = (wanted: Group) => rows.filter((item) => item.task === task && item.group === wanted).map((item) => item[key] as number);
    const [mine, base] = [of(group), of('A')];
    return mine.length && mine.length === base.length ? [mean(mine) / mean(base)] : [];
  });
}
function ratioCells(values: number[]): unknown[] {
  if (values.length < 2) return [values.length, '', '', ''];
  const logs = values.map(Math.log);
  const middle = mean(logs);
  const error = Math.sqrt(sum(logs.map((value) => (value - middle) ** 2)) / (logs.length - 1) / logs.length);
  const wide = T95.findLast(([freedom]) => freedom <= logs.length - 1)![1] * error;
  return [values.length, Math.exp(middle).toFixed(2), `${Math.exp(middle - wide).toFixed(2)} to ${Math.exp(middle + wide).toFixed(2)}`, `${values.filter((value) => value < 1).length} of ${values.length}`];
}
const ratioTable = (rows: any[]): string[] => [
  ...head(['Group', 'What', 'Tickets', 'Ratio to A', '95 % range', 'Less than A']),
  ...(['B', 'C'] as Group[]).flatMap((group) =>
    (['tokens', 'costUsd', 'calls'] as const).map((key) => row([`${group}: ${GROUPS[group]}`, { tokens: 'tokens', costUsd: 'cost', calls: 'calls' }[key], ...ratioCells(ratios(rows, group, key))])),
  ),
]; // prettier-ignore
const overall = (rows: any[]): string[] => [
  '## Main series, ticket by ticket', '',
  'How much each group used compared with group A on the same ticket: 1 is the same, 0.8 is a fifth less. Every ticket counts once, so a large one does not outweigh the others. Only tickets with the same number of runs in both groups are in.', '',
  ...ratioTable(rows), '',
  'The range treats the tickets as a random sample. They were chosen by hand, several per repository, so read it as a rough guide.', '',
  'Every ticket. "Within" is the largest difference between two runs of the same group on this ticket: 1.95 means that one run used almost twice the tokens of the other. It is known only where every group worked twice. A ratio between groups that is smaller than that can be chance.', '',
  ...head(['Ticket', 'Series', 'Runs per group', 'Tokens B to A', 'Tokens C to A', 'Cost B to A', 'Cost C to A', 'Within']),
  ...[...new Set(rows.map(({ task }) => task))].map((task) => {
    const own = rows.filter((item) => item.task === task);
    const lists = groups.map((group) => own.filter((item) => item.group === group).map(({ tokens }) => tokens as number));
    const cell = (group: Group, key: 'tokens' | 'costUsd') => ratios(own, group, key)[0]?.toFixed(2) ?? 'not complete';
    const within = lists.every((list) => list.length > 1) ? Math.max(...lists.map((list) => Math.max(...list) / Math.min(...list))).toFixed(2) : '';
    return row([task, own[0].section, Math.min(...lists.map((list) => list.length)), cell('B', 'tokens'), cell('C', 'tokens'), cell('B', 'costUsd'), cell('C', 'costUsd'), within]);
  }), '',
]; // prettier-ignore

/** Rank correlation (Spearman): 1 or -1 if one value only ever rises or falls with the other, 0 if they have nothing to do with each other. */
function rankCorrelation(a: number[], b: number[]): number {
  const ranks = (values: number[]) => values.map((value) => mean(values.flatMap((other, at) => (other === value ? [values.filter((item) => item < value).length + values.slice(0, at).filter((item) => item === value).length] : []))));
  const [x, y] = [ranks(a), ranks(b)];
  const off = (values: number[]) => values.map((value) => value - mean(values));
  const [dx, dy] = [off(x), off(y)];
  return sum(dx.map((value, at) => value * dy[at]!)) / Math.sqrt(sum(dx.map((value) => value ** 2)) * sum(dy.map((value) => value ** 2)));
}

/** Changes that the reviewer made up, each a rename or a split across many files. From their notes. */
const WIDE = new Set(['aerospace-3', 'picard-3', 'ghostfolio-2', 'actual-1']);

/** Why the main series and the open issues disagree about `lsp-nav`: what goes with its saving. Looked for after the results were known. */
const why = (main: any[], told: any[], untold: any[]): string[] => {
  const names = (rows: any[]) => [...new Set(rows.map(({ task }) => task as string))];
  const both = [...main, ...told];
  const one = (rows: any[], task: string, group: Group, key: Measure) => mean(rows.filter((item) => item.task === task && item.group === group).map((item) => item[key] as number));
  const middle = (rows: any[], key: Measure) => Math.exp(mean(ratios(rows, 'B', key).map(Math.log))).toFixed(2);
  const average = (rows: any[], key: Measure) => mean(names(rows).map((task) => one(rows, task, 'A', key))).toFixed(0);
  const line = (name: string, rows: any[]) => row([name, names(rows).length, ...(['tokens', 'rounds', 'textSearches', 'filesRead'] as const).map((key) => middle(rows, key)), average(rows, 'textSearches'), average(rows, 'filesRead')]);
  const saving = (rows: any[]) => ratios(rows, 'B', 'tokens');
  const link = (rows: any[], group: Group, key: Measure) => rankCorrelation(names(rows).map((task) => one(rows, task, group, key)), saving(rows)).toFixed(2);
  const of = (rows: any[], key: string, value: string) => rows.filter((item) => item[key] === value);
  const plain = (list: any[]) => (list.length ? `${middle(list, 'tokens')} (${names(list).length})` : '');
  const [x, y] = [saving(main).map(Math.log), saving(told).map(Math.log)];
  const variance = (values: number[]) => sum(values.map((value) => (value - mean(values)) ** 2)) / (values.length - 1) / values.length;
  const wide = 2.1 * Math.sqrt(variance(x) + variance(y)); // Welch; about 20 degrees of freedom.
  const gap = mean(y) - mean(x);
  const chance = saving(untold);
  const rounds = rankCorrelation(ratios(both, 'B', 'rounds'), saving(both)).toFixed(2);
  return [
    '## Why the two series disagree about `lsp-nav`', '',
    `In the main series \`lsp-nav\` needed ${middle(main, 'tokens')} times the tokens of group A, on the open issues ${middle(told, 'tokens')} times. **This section is an observation made afterwards, not a proof:** the questions were asked when the results were known, and many were asked.`, '',
    `The gap is probably not chance alone: the open issues lie ${Math.exp(gap).toFixed(2)} times higher (95 % range ${Math.exp(gap - wide).toFixed(2)} to ${Math.exp(gap + wide).toFixed(2)}). But a single ticket says little. In the first round on the same open issues no agent used \`lsp-nav\`, and still the ratio of single tickets went from ${Math.min(...chance).toFixed(2)} to ${Math.max(...chance).toFixed(2)}.`, '',
    '### What the tool replaced', '',
    'Ratios of group B to group A, every ticket counting once. "Rounds" are the answers of the model: with each, the whole conversation is read again, and that is most of the tokens.', '',
    ...head(['Tickets', 'Number', 'Tokens', 'Rounds', 'Text searches', 'Files read', 'Text searches of A', 'Files read by A']),
    line('Main series, questions', of(main, 'kind', 'find')), line('Main series, changes', of(main, 'kind', 'fix')), line('Open issues, all changes', told), '',
    `The saving comes with fewer rounds (rank correlation of the two ratios over all ${names(both).length} tickets: ${rounds}). In the main series the agents made fewer text searches when they had the tool, and read slightly fewer files. On the open issues they searched as much as without it, and the questions to the tool came on top.`, '',
    '### What does not explain it', '',
    'Tokens of B to A by kind and size, with the number of tickets:', '',
    ...head(['', 'Questions', 'Changes', 'Small', 'Medium', 'Large and huge']),
    ...([['Main series', main], ['Open issues', told]] as const).map(([name, rows]) => row([name, plain(of(rows, 'kind', 'find')), plain(of(rows, 'kind', 'fix')), plain(of(rows, 'size', 'small')), plain(of(rows, 'size', 'medium')), plain(rows.filter(({ size }) => size === 'large' || size === 'huge'))])), '',
    'Changes saved tokens in the main series too, and the size of the project makes no clear difference. How much an agent without the tool searches and reads does not tell either whether the tool will help. Rank correlation with the ratio of tokens; minus means: the more, the greater the saving. Group C is the fairer source, because a long run of A by chance makes B look good:', '',
    ...head(['Measured in', 'Text searches, main', 'Files read, main', 'Text searches, open', 'Files read, open']),
    ...(['A', 'C'] as Group[]).map((group) => row([`group ${group}`, link(main, group, 'textSearches'), link(main, group, 'filesRead'), link(told, group, 'textSearches'), link(told, group, 'filesRead')])), '',
    `With ${names(main).length} and ${names(told).length} tickets, values below about 0.37 and 0.58 are what chance gives.`, '',
    '### How the tickets were chosen', '',
    'The reviewer who scored them also chose them, or proposed them, and told us the rules from their notes:', '',
    '- Main series, questions: made up by the reviewer. One per project in the first round asks for all places; most of the later ones ask who implements, who calls and what breaks.',
    '- Main series, wide changes: four made up by the reviewer, who chose them because they rename or split something that many files use.',
    '- Main series, repairs: already made by the projects. For Swift, Rust and Python the reviewer looked for repairs with at least four changed source files; not every one has that many.',
    '- Open issues: something that a user notices, open, taken by nobody as far as the issue page showed, small enough for one run, and testable. The number of places played no part, and there is no question among them.', '',
    ...head(['Tickets', 'Number', 'Tokens B to A', '95 % range']),
    ...([['Main series, questions', of(main, 'kind', 'find')], ['Main series, wide changes', main.filter(({ task }) => WIDE.has(task))], ['Main series, repairs', of(main, 'kind', 'fix').filter(({ task }) => !WIDE.has(task))], ['Open issues', told]] as const).map(([name, rows]) => row([name, ...ratioCells(saving(rows)).slice(0, 3)])), '',
    'So the saving is largest where the tickets were chosen for many places or relations, and absent where they were not. **It holds for that kind of work, not for everyday tickets in general.** The series differ in at least three ways at once: questions or none, the breadth of the change, and the way of choosing. Which of them makes the difference, this experiment cannot say.', '',
    'The number of changed files alone does not settle it. Rank correlation between the files that a change touches and the ratio of tokens, changes only, measured in group C:', '',
    `- Main series, ${names(of(main, 'kind', 'fix')).length} changes: ${link(of(main, 'kind', 'fix'), 'C', 'filesChanged')}. The more files, the greater the saving.`,
    `- Open issues, ${names(told).length} changes: ${link(told, 'C', 'filesChanged')}. The other way round.`, '',
    'Both values are within what chance gives with so few tickets.', '',
    '**What would test it:** new tickets, chosen by one written rule and sorted before any run by the number of places that the solution has to find or change, half of them many and half few, from the same repositories; at least three runs per ticket and group; and the expectation written down first.', '',
    '### Every ticket', '',
    ...head(['Ticket', 'Series', 'Kind', 'Size', 'Tokens B to A', 'Rounds B to A', 'Text searches of A', 'Files read by A']),
    ...names(both).map((task) => ({ task, own: both.filter((item) => item.task === task) })).sort((a, b) => saving(a.own)[0]! - saving(b.own)[0]!)
      .map(({ task, own }) => row([task, told.includes(own[0]) ? 'open' : 'main', own[0].kind === 'find' ? 'question' : 'change', own[0].size, saving(own)[0]!.toFixed(2), ratios(own, 'B', 'rounds')[0]!.toFixed(2), one(own, task, 'A', 'textSearches').toFixed(0), one(own, task, 'A', 'filesRead').toFixed(0)])), '',
  ];
}; // prettier-ignore

/** The main series in one table. */
const closing = (rows: any[]): string[] => {
  const all = (list: any[], key: 'tokens' | 'costUsd') => sum(list.map((item) => item[key] ?? 0));
  const cells = (name: string, mine: any[]) =>
    groups.map((group) => {
      const own = mine.filter((item) => item.group === group);
      const base = mine.filter((item) => item.group === 'A');
      const share = (key: 'tokens' | 'costUsd') => (group === 'A' ? '' : (all(own, key) / all(base, key)).toFixed(2));
      const points = `${Number(sum(own.map(({ score }) => score?.points ?? 0)).toFixed(2))} of ${sum(own.map(({ score }) => score?.of ?? 0))}`;
      return row([name, `${group}: ${GROUPS[group]}`, own.length, points, sum(own.map(({ score }) => score?.wrong ?? 0)), number(all(own, 'tokens')), share('tokens'), `$${all(own, 'costUsd').toFixed(2)}`, share('costUsd')]);
    });
  const languages = [...new Set(rows.map(({ language }) => language as string))];
  return [
    '## Main series: result', '',
    ...head(['Language', 'Group', 'Runs', 'Points', 'Wrong claims', 'Tokens', 'Tokens to A', 'Cost', 'Cost to A']),
    ...languages.flatMap((name) => cells(name, rows.filter(({ language }) => language === name))),
    ...cells('**All**', rows), '',
    'The columns "to A" divide the sums, so large tickets weigh more here than in the comparison ticket by ticket below.', '',
  ];
}; // prettier-ignore

const pointsOf = (rows: any[], group: Group) => {
  const scores = rows.filter((item) => item.group === group).flatMap(({ score }) => score ?? []);
  return `${Number(sum(scores.map(({ points }) => points)).toFixed(2))} of ${sum(scores.map(({ of }) => of))}`;
};

/** One page that can be read alone. */
const front = (rows: any[]): string[] => {
  const main = rows.filter(({ section, language }) => section === language);
  const at = (name: string) => rows.filter(({ section }) => section === name);
  const [untold, told, sonnet, haiku] = [at('Open issues, tool offered'), at('Open issues, tool prescribed'), at('Open issues with Sonnet 5.6'), at('Open issues with Haiku 5.5')];
  const names = (list: any[]) => [...new Set(list.map(({ task }) => task as string))];
  const cell = (list: any[], group: Group, key: Measure) => { const [, middle, range] = ratioCells(ratios(list, group, key)); return `${middle} (${range})`; };
  const part = (list: any[], group: Group, key: Measure) => ratioCells(ratios(list, group, key))[1];
  const used = (group: Group) => `${untold.filter((item) => item.group === group && item.toolCalls).length} of ${untold.filter((item) => item.group === group).length}`;
  // Sonnet and Opus on the same tickets, without a tool.
  const same = names(sonnet).map((task) => task.replace(/-sonnet$/, ''));
  const cost = (list: any[]) => mean(list.filter(({ group }) => group === 'A').map(({ costUsd }) => costUsd as number));
  const small = mean(same.map((task) => cost(sonnet.filter((item) => item.task === `${task}-sonnet`))));
  const large = mean(same.map((task) => cost(told.filter((item) => item.task === `${task}-told`))));
  const kind = (value: string) => main.filter((item) => item.kind === value);
  return [
    '## In one page', '',
    `**The question:** is it worth giving a coding agent a tool that knows the code, instead of leaving it to text search? ${rows.length} fresh agents worked on the same tickets in three groups: without an extra tool (A), with \`lsp-nav\` (B) and with Serena (C). A reviewer who did not know the group scored every answer.`, '',
    '**The answer in short:** `lsp-nav` saved a fifth of the tokens in the main series, where many tickets were chosen because many places have to be found, and nothing on ordinary open issues. Serena saved nothing with the two larger models. Quality was the same in all groups.', '',
    'Ratios to group A on the same ticket, every ticket counting once; 0.80 means a fifth less. In brackets the 95 % range.', '',
    ...head(['Series', 'Tickets', 'Runs per ticket and group', 'Points A / B / C', 'Tokens, lsp-nav', 'Cost, lsp-nav', 'Tokens, Serena', 'Cost, Serena']),
    ...([['Main series, Opus 5.6, told to use the tool', main, '1 or 2'], ['Open issues, Opus 5.6, tool only offered', untold, '1'], ['Open issues, Opus 5.6, told to use it', told, '1'], ['Open issues, Sonnet 5.6, told to use it', sonnet, '2'], ['Open issues, Haiku 5.5, told to use it', haiku, '2']] as const)
      .map(([name, list, runs]) => row([name, names(list).length, runs, groups.map((group) => pointsOf(list, group)).join(' / '), cell(list, 'B', 'tokens'), cell(list, 'B', 'costUsd'), cell(list, 'C', 'tokens'), cell(list, 'C', 'costUsd')])), '',
    '**What follows for daily use**', '',
    `- **Tell the agent to use \`lsp-nav\` when the work is to find every place:** who calls this, who implements it, what breaks if it changes, or a rename across many files. The questions of the main series took ${part(kind('find'), 'B', 'tokens')} times the tokens, its changes ${part(kind('fix'), 'B', 'tokens')} times. The money saved is less, about ${Math.round((1 - Number(part(main, 'B', 'costUsd'))) * 100)} %.`,
    '- **Do not ask for it in ordinary small features and repairs.** It neither saved nor cost anything there.',
    `- **Installing a tool is not enough.** When nobody mentioned it, ${used('B')} agents used \`lsp-nav\` and ${used('C')} used Serena.`,
    `- **Serena:** no saving with Opus 5.6 or Sonnet 5.6, and more calls. With Haiku 5.5 it was cheaper on all four tickets, which is too few to rely on.`,
    `- **The model matters more than the tool.** On the same ${same.length} open issues, without a tool, a run cost $${small.toFixed(2)} with Sonnet 5.6 and $${large.toFixed(2)} with Opus 5.6, and Sonnet got ${pointsOf(sonnet, 'A')} points.`, '',
    '**What stays open**', '',
    '- Why `lsp-nav` helped in one series and not in the other. What goes with it is [below](#why-the-two-series-disagree-about-lsp-nav), with a proposal for a test.',
    '- Whether a tool improves quality. These tickets were too easy to show it.',
    '- Larger projects: only three tickets come from a very large one.', '',
  ];
}; // prettier-ignore

/** Packages that were scored after the reviewer had learned the group of two answers, on 25 December 2026 from about 08:00. */
const scoredLate = ({ task, turn }: any): boolean =>
  /^openlapce-\d-told$/.test(task) || (/-(sonnet|haiku)$/.test(task) && turn === 2) || ['openactual-1-haiku', 'openaerospace-2-haiku', 'openbottom-1-sonnet', 'openbottom-2-sonnet', 'openbottom-2-haiku'].includes(task);

/** Everything that the numbers cannot show, and everything that went wrong, in one place. */
const limits = (rows: any[], aside: any[]): string[] => {
  const main = rows.filter(({ section, language }) => section === language);
  const open = rows.filter(({ section, language }) => section !== language);
  const full = (list: any[]) => `${list.filter(({ score }) => score && score.points === score.of).length} of ${list.length}`;
  const repeats = [...new Set(main.map(({ task }) => task))].flatMap((task) => groups.map((group) => main.filter((item) => item.task === task && item.group === group).map(({ tokens }) => tokens as number))).filter((list) => list.length > 1);
  const widest = Math.max(...repeats.map((list) => Math.max(...list) / Math.min(...list))).toFixed(2);
  const lost = (status: string) => uncounted.filter(({ result }) => result.status === status);
  const lostLine = (status: string, what: string) => `- ${lost(status).length} ${what}: $${sum(lost(status).map(({ result }) => result.costUsd ?? 0)).toFixed(2)}`;
  const unknown = uncounted.filter(({ result }) => result.costUsd === undefined || result.costUsd === null).length;
  const share = (list: any[], group: Group) => pointsOf(list, group);
  const [early, late] = [open.filter((item) => !scoredLate(item)), open.filter(scoredLate)];
  return [
    '## Limits', '',
    '**What the numbers can show**', '',
    '- Except in the first round on open issues, groups B and C were told to use their tool. The numbers show what a tool does when it is used.',
    `- Quality hardly separates the groups: ${full(main)} answers of the main series and ${full(open)} on open issues got full marks.`,
    `- Many tickets have one run per group. Where there are two in the main series, the runs of one group differ by up to a factor of ${widest} in tokens. A single ticket proves nothing.`,
    `- **The main series leans towards work that suits such tools.** The outline of the choice was written down before the first run, but after the first round of TypeScript, where all answers got full marks, the later tickets were chosen to be "judged by meaning, not by names in text". That was decided before the runs of those tickets. The tokens of \`lsp-nav\` to A were ${ratioCells(ratios(main.filter(({ section }) => section === 'TypeScript'), 'B', 'tokens'))[1]} before it and ${ratioCells(ratios(main.filter(({ section }) => section !== 'TypeScript'), 'B', 'tokens'))[1]} after it.`,
    '- Tickets where plain text search is enough were planned as a balance, one per language. Only zigbee2mqtt-2 was run; the others were dropped with the change of the plan.',
    '- Ten of the twelve open issues were settled before the first run of that series. Lapce 2146 and Zigbee2MQTT 30204 were settled after it, because others had dropped out; the reviewer did not know the groups. Issues without an honest neutral test were left out, which favours what can be tested.',
    '- Two of the twelve open issues were not free: for AeroSpace 1341 and 1880 somebody else had an open pull request since September 2026 that does the same ([2290](https://github.com/nikitabobko/AeroSpace/pull/2290) and [2288](https://github.com/nikitabobko/AeroSpace/pull/2288)). We found them only after all runs, because we had looked only for pull requests linked on the issue page. The agents had no network, so they could not see them. The comparison of the groups is not affected; the solutions are not for a pull request.',
    '- The tickets were chosen by hand, and the ranges treat them as a random sample. Many tickets of the main series had been solved by the projects already; whether the model knew such a solution was not checked.',
    '- The models ran at one effort level, on one computer with 16 GB of memory. Other work ran beside most of the runs, so times are compared only where that is said.',
    '- The comparison was made in the project of `lsp-nav` itself, by an agent. `lsp-nav` was changed for Swift on the evening before the Swift runs; the section on Swift gives the totals without the ticket that this may have helped.',
    '- The first round of TypeScript used `lsp-nav` 0.1.0 (commit b4ced2c), all later runs 0.2.0 as it was at commit cf19ad8. During the Swift runs we saw a fault in it: `refs` for a Swift function also listed the calls of another one with the same name and the same argument labels, without a word about it. It was left alone until the last answer was scored and then repaired on the branch `languages`. No run used the repaired version.', '',
    '**Scoring**', '',
    '- One reviewer scored all tickets except picard-3, which had another one. The same reviewer had chosen or proposed the tickets. All answers of a ticket had the same reviewer.',
    '- The changes in the first round of TypeScript (Hono, Backstage, vscode) and all answers to questions were judged by reading only. All later changes were also built and tested.',
    '- The neutral tests were written before the answers were read, except for aerospace-1, bottom-1 and one extra test for openlapce-2. The tests for picard-1 and openlapce-1 were repaired after answers had been read, and run again on all answers.',
    '- Two keys were changed after answers had been read: one point of opengoose-1 was worded more clearly, which cost one answer 0.25 points, and openbottom-2 got a rule for a broken test of the project, which cost one answer of Haiku 0.25. Both rules were applied to every answer of the ticket.',
    '- **A slip in blindness.** The reviewer knew from the start which group has which tool, but not which answer belongs to which group. On 25 December 2026, between about 08:00 and 08:30, the session that coordinates the work named two patches to them whose names show the group: the answers Y of openactual-1 (second round) and X of openaerospace-1 (first round), both of group B. Both had been scored before. The letters are drawn at random for each package, so these two say nothing about any other. One recommendation to the user, on openaerospace-1, was later kept by decision and not by a new blind comparison.',
    '- At about 09:00 on the same day we told the reviewer the overall result of `lsp-nav` in both series, without letters, while five packages were still to be scored: the second round on Lapce, and the second runs of Sonnet on bottom.',
    `- Points on open issues in the packages scored before that: ${groups.map((group) => `${group} ${share(early, group)}`).join(', ')}. After it: ${groups.map((group) => `${group} ${share(late, group)}`).join(', ')}.`, '',
    '**Changes of the plan**', '',
    '- 25 December 2026, 02:50 Warsaw time: all tickets on CodexBar, goose, Lapce and Home Assistant and the third ones on bottom and Mealie were dropped from the main series before any run of them. The results of the other tickets were known by then.',
    '- 03:01: the second round on open issues was changed after the first runs of the first round. It was to repeat the first one; now groups B and C are told to use their tool.',
    '- 04:12: Sonnet got seven tickets instead of eight, before its first run.', '',
    '**Runs that do not count**', '',
    `${uncounted.length} runs in which an agent worked were lost and repeated${unknown ? `; the cost of ${unknown} of them is not known` : ''}:`, '',
    lostLine('spoiled', 'spoiled by the machine, mostly because our guard stopped the servers when memory was short'),
    lostLine('limit', 'cut off by the usage limit'),
    lostLine('void', 'void, because the build failed in the sandbox of all three groups'),
    lostLine('replaced', 'of Serena on Zigbee2MQTT replaced, because we had not set it up as its documentation says'), '',
    `${aside.length} more runs ignored their tool, although they were told to use it, and were repeated once by the rule of the series.`, '',
  ];
}; // prettier-ignore

/** With two runs per ticket: does a group differ from the others by more than from itself? */
function spreads(rows: any[]): string[] {
  const names = [...new Set(rows.map(({ task }) => task))].filter((task) => groups.every((group) => rows.filter((item) => item.task === task && item.group === group).length > 1));
  if (!names.length) return [];
  const lines = names.map((task) => {
    const tokens = groups.map((group) => rows.filter((item) => item.task === task && item.group === group).map((item) => item.tokens as number));
    const within = tokens.map((list) => Math.max(...list) / Math.min(...list));
    const means = tokens.map(mean);
    return { task, within, between: Math.max(...means) / Math.min(...means), means };
  });
  const clear = lines.filter(({ within, between }) => between > Math.max(...within)).length;
  return [
    '### Spread within a group', '',
    'Every group worked on each ticket twice. "Within" is the larger run divided by the smaller one, in tokens. "Between" is the largest group mean divided by the smallest.', '',
    ...head(['Ticket', ...groups.map((group) => `Mean ${group}`), ...groups.map((group) => `Within ${group}`), 'Between']),
    ...lines.map(({ task, within, between, means }) => row([task, ...means.map(number), ...within.map((value) => value.toFixed(2)), between.toFixed(2)])), '',
    `On ${clear} of ${lines.length} tickets the groups lie further apart than the two runs of any one group. On the others chance alone can explain the difference.`, '',
  ];
}

/** Everything about one language of the main series, or about one other series. Their totals are never added up. */
function section(name: string, rows: any[], aside: any[], setups: any[]): string[] {
  const mine = tasks().filter((task) => task.section === name);
  const planned = sum(mine.map(plannedRuns));
  const runsEach = runsOf(mine[0]);
  // The ticket whose three costs lie furthest apart.
  const spread = (task: string) => { const costs = rows.filter((item) => item.task === task).map(({ costUsd }) => costUsd ?? 0); return Math.max(...costs) - Math.min(...costs); }; // prettier-ignore
  const widest = [...new Set(rows.map(({ task }) => task))].sort((a, b) => spread(b) - spread(a))[0];
  const points = (score?: Score) => (score ? `${score.points} of ${score.of}` : 'not scored');
  const brief = (items: any[]) => {
    const scored = items.flatMap(({ score }) => score ?? []);
    return `${scored.length === items.length ? `${Number(sum(scored.map((item) => item.points)).toFixed(2))} of ${sum(scored.map((item) => item.of))} points` : 'not all scored'}, ${number(sum(items.map(({ tokens }) => tokens)))} tokens, $${sum(items.map(({ costUsd }) => costUsd ?? 0)).toFixed(2)}`;
  };
  const ignoredLines = aside.map((item) => {
    const same = rows.filter(({ repo, group }) => repo === item.repo && group === item.group);
    const later = same.filter(({ task }) => task === item.task).at(-1);
    const complete = same.filter(({ task }) => task === item.task).length === runsEach;
    return `- In one run of ${item.task}, group ${item.group} (${GROUPS[item.group as Group]}), the agent left its tool aside, although it worked: ${brief([item])}. By the rule set before the first run, the ticket was run again.${same.some(({ task, toolCalls }) => task === item.task && !toolCalls) ? ' The repeat left it aside too, so the repeat counts.' : ''} That an agent leaves its tool aside is a result about the tool as well.${complete ? ` Group ${item.group} on ${item.repo} as counted: ${brief(same)}. With this run in place of the later repeat: ${brief([...same.filter((other) => other !== later), item])}.` : ''}`;
  });
  return [
    `## ${name}`, '',
    `${rows.length} of ${planned} runs are done.`, '',
    ...(mine[0].offered && rows.length ? offered(rows, mine[0].told) : []),
    ...(SMALLER[name] ? [`${SMALLER[name]} Groups B and C were told to use their tool. Results of different models are never added up.`, ''] : []),
    '### Totals', '',
    ...totals(rows), '',
    ...(rows.some((item) => item.section !== item.language) ? ['Compared with group A on the same ticket, every ticket counting once:', '', ...ratioTable(rows), ''] : []),
    ...(rows.every(({ score }) => score && score.points === score.of) ? [`**Quality did not separate the groups: every answer got full marks**, ${sum(rows.map(({ score }) => score?.wrong ?? 0))} of them with a minor wrong claim. The tickets were probably too easy for that, so this comparison is only about effort: tokens, cost and steps.`, ''] : []),
    `One ticket carries much of the difference: ${widest}. The same totals without it:`, '',
    ...totals(rows.filter((item) => item.task !== widest)), '',
    ...(rows.some(({ task }) => task === 'aerospace-3') ? [
      '`lsp-nav` was changed for Swift on the evening before these runs, and that may have helped it on aerospace-3. Warsaw time, 24 December 2026: at 20:52 the reviewer mentioned that this ticket is about an overload and a namesake; at 20:59 `lsp-nav` learned to tell overloads apart, tried on a package written for that; at 21:01 the tickets aerospace-2 and aerospace-3 were read in full; at 21:03 the version for all Swift runs was frozen (commit cf19ad8). The totals without that ticket:', '',
      ...totals(rows.filter(({ task }) => task !== 'aerospace-3')), ''] : []),
    'Compare totals only when the three groups have the same number of tickets.', '',
    ...(runsEach > 1 ? spreads(rows) : []),
    ...(ignoredLines.length ? [...ignoredLines, ''] : []),
    '### Every run', '',
    ...head(['Ticket', 'Kind', 'Size', 'Group', 'Points', 'Places', 'Wrong', 'Tokens', 'New input', 'Output', 'Cost', 'Time', 'of it tests', 'Calls', 'Tool calls (questions)', 'Files read', 'Cut outputs', 'Runs beside it']),
    ...rows.map((item) => row([item.turn ? `${item.task}, run ${item.turn}` : item.task, item.kind, item.size, item.group, points(item.score), item.score?.placesOf ? `${item.score.places} of ${item.score.placesOf}` : '', item.score?.wrong ?? '',
      number(item.tokens), number(item.newInput), number(item.output), item.costUsd === undefined ? 'unknown' : `$${item.costUsd.toFixed(2)}`, `${item.timeComparable ? `${item.seconds} s` : 'not compared'}${item.timedOut ? ' (out of time)' : ''}`, `${item.testSeconds} s`,
      item.calls, item.group === 'A' ? '' : `${item.toolCalls} (${item.toolQuestions})`, item.filesRead, item.unreadableOutputs || '', item.beside.length])), '', // prettier-ignore
    ...(rows.some(({ repo }) => TIME_DISTURBED.has(repo)) ? [`Time is not compared for ${[...new Set(rows.filter(({ repo }) => TIME_DISTURBED.has(repo)).map(({ repo }) => repo))].join(' and ')}: other work on the machine disturbed some runs more than others.`, ''] : []),
    ...(rows.some(({ repo, timeComparable }) => !SOLO.has(repo) && !TIME_DISTURBED.has(repo) && !timeComparable) ? [`Time is not compared for ${[...new Set(rows.filter(({ repo, timeComparable }) => !SOLO.has(repo) && !TIME_DISTURBED.has(repo) && !timeComparable).map(({ repo }) => repo))].join(' and ')}: the runs of one group were repeated later, at another load of the machine.`, ''] : []),
    ...(rows.some(({ repo }) => SOLO.has(repo)) ? [`Time is not compared for ${[...new Set(rows.filter(({ repo }) => SOLO.has(repo)).map(({ repo }) => repo))].join(' and ')}: their builds are too large for a copy per group, so the groups took turns in one folder that was restored before each run.`, ''] : []),
    'Tokens include cached input that was read again. Costs are list prices. Compare times only within one ticket: a run with others beside it is slower. Time ends with the answer; "tests" is every shell call that ran tests, with what else it did.', '',
    ...(name === 'TypeScript' ? [`Cut outputs: Claude Code saves an output of about 30 KB or more in a file. ${rows.filter((item) => !item.savedOutputsReadable && item.unreadableOutputs).length} of the ${rows.filter((item) => !item.savedOutputsReadable).length} runs on ${[...new Set(rows.filter((item) => !item.savedOutputsReadable).map((item) => item.repo))].join(' and ')} had such outputs and could not open the file, so they saw only the beginning. In the later runs the Read tool could open the file, but the shell still could not. ${rows.filter((item) => item.savedOutputsReadable && item.unreadableOutputs).length} of those ${rows.filter((item) => item.savedOutputsReadable).length} runs had such outputs; no agent used Read for them, and the ones that tried it in the shell were refused. So most of these agents, too, saw only the beginning.`, ''] : [`Cut outputs: Claude Code saves an output of about 30 KB or more in a file. Agents could open these files with every tool.`, '']),
    ...rows.filter(({ note }) => note).map((item) => `- ${item.task}, group ${item.group}: ${item.note}`), '',
    ...uncounted.filter(({ task }) => task.section === name).map(({ task, group, result }) => `- ${({ void: 'Void and repeated', replaced: 'Replaced by a repeat', limit: 'Cut off by the usage limit and repeated' } as Record<string, string>)[result.status] ?? 'Broken off and repeated'}: ${task.id}, group ${group}${result.startedAt ? `, started ${result.startedAt.slice(0, 16).replace('T', ' ')} UTC` : ''}, ${result.tokens ? `${number(sum(Object.values(result.tokens as Record<string, number>)))} tokens` : 'tokens unknown'}, ${result.costUsd === undefined ? 'cost unknown' : `$${result.costUsd.toFixed(2)}`}${result.oldScore ? `, ${result.oldScore}` : ''}. Reason: ${String(result.reason).replaceAll(/\/(Users|private|var)\/\S+( \S+)*?(?= is | does |$)/g, 'a folder')}.`), '',
    // `only` names a repository of the series on open issues, whose sections are not named after a language.
    ...setups.filter((item) => item.language === name || rows.some(({ repo }) => repo === item.only)).flatMap((setup) => [
      `### ${setup.tools ? 'What the tools need on' : 'Notes on'} ${setup.repo}`, '',
      ...(!setup.tools ? [] : [`Measured on ${setup.machine}.`, '',
      ...head(['Group', 'Preparation', 'First answer', 'Memory: tool', 'Memory: language server', 'Memory together', 'Failures']),
      ...setup.tools.map(({ group, preparation, firstAnswer, memoryGb, failures }: any) =>
        row([`${group}: ${GROUPS[group as Group]}`, preparation, firstAnswer, `${memoryGb.tool} GB`, `${memoryGb.languageServer} GB`, `${(memoryGb.tool + memoryGb.languageServer).toFixed(1)} GB`, failures])), '']), // prettier-ignore
      ...setup.notes.map((note: string) => `- ${note}`), '',
    ]),
  ]; // prettier-ignore
}

function table(): void {
  const repos = listRepos();
  const setups: any[] = json(path.join(import.meta.dirname, 'setup.json'));
  const all = runs();
  const span = (result: any) => [Date.parse(result.startedAt), Date.parse(result.startedAt) + result.ms];
  const rowOf = (run: Run) => {
    const { result, task, group } = run;
    const { input, cacheWrite, cacheRead, output } = result.tokens;
    // From the log, not from result.json: the first runner did not know `swift test`, and counted only TypeScript files as read.
    const events: any[] = fs.readFileSync(path.join(run.dir, 'events.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    const shell = shellSeconds(events);
    const read = reading(events.filter(({ type }) => type === 'assistant').flatMap(({ message }) => message.content).filter(({ type }: any) => type === 'tool_use'));
    const [from, to] = span(result);
    const beside = all.filter((other) => other !== run && span(other.result)[0] < to && span(other.result)[1] > from).map((other) => `${ownerOf(other)} ${other.task.id}`);
    const given = json(path.join(SCORES, `${task.repo}.json`))?.[scoredAs(run)]?.[letterOf(run)];
    // In some files the wrong claims are listed instead of counted.
    const score: Score | undefined = given && { ...given, wrong: Array.isArray(given.wrong) ? given.wrong.length : given.wrong };
    return {
      section: task.section, language: task.language, repo: task.repo, size: repos.find(({ name }) => name === task.repo)!.size, task: task.id, kind: task.kind, group, ...(runsOf(task) > 1 && { turn: run.turn }),
      score, tokens: input + cacheWrite + cacheRead + output, newInput: input + cacheWrite, cachedInput: cacheRead, output, costUsd: result.costUsd,
      seconds: Math.round(result.ms / 1000), ...shell, calls: result.calls, toolCalls: result.toolUses, toolQuestions: result.toolQuestions, rounds: result.turns, ...read, filesChanged: fs.readFileSync(path.join(run.dir, 'diff.patch'), 'utf8').match(/^diff --git /gm)?.length ?? 0,
      timedOut: result.timedOut, timeComparable: !SOLO.has(task.repo) && !TIME_DISTURBED.has(task.repo) && !uncounted.some((item) => item.result.status === 'replaced' && item.task.repo === task.repo), unreadableOutputs: result.unreadableOutputs, savedOutputsReadable: result.savedOutputsReadable ?? false, beside, note: result.note, ignoredTool: run.ignored, spoiled: run.spoiled, model: result.model, effort: result.effort, claude: result.claude, startedAt: result.startedAt,
    }; // prettier-ignore
  };
  const rows = all.map(rowOf);
  const aside = setAside(all).map(rowOf);
  fs.writeFileSync(path.join(import.meta.dirname, 'results.json'), `${JSON.stringify({ repos, runs: rows, ignoredTheirTool: aside }, null, 1)}\n`);

  const planned = sum(tasks().map(plannedRuns));
  const main = rows.filter((item) => item.section === item.language);
  const lines = [
    '# Navigation tools compared on live agent work', '',
    '<!-- Generated by `node benchmark/agents/results.ts table`. Do not edit. -->', '',
    ...front(rows),
    ...limits(rows, aside),
    '## How it was done', '',
    `${rows.length} of ${planned} planned runs are done, with ${[...new Set(rows.map(({ model, effort }) => `\`${model}\` at ${effort} effort`))].join(', ')}. Answers are judged against a list of points and, where there is one, the fix of the project itself. The rules of each series are in [SERIES.md](benchmark/agents/SERIES.md).`, '',
    ...closing(main),
    ...overall(main),
    ...why(main, rows.filter(({ section }) => section === 'Open issues, tool prescribed'), rows.filter(({ section }) => section === 'Open issues, tool offered')),
    ...SECTIONS.filter((name) => rows.some((item) => item.section === name)).flatMap((name) => section(name, rows.filter((item) => item.section === name), aside.filter((item) => item.section === name), setups)),
    '## Repositories', '',
    ...head(['Repository', 'Language', 'Size', 'Commit']),
    ...repos.filter(({ name }) => tasks().some(({ repo }) => repo === name)).map(({ name, language, size, url, commit }) => row([`[${name}](${url})`, language, size, `\`${commit.slice(0, 10)}\``])), '',
  ]; // prettier-ignore
  fs.writeFileSync(path.join(PROJECT, 'MATRIX.md'), lines.join('\n'));
  console.log(`MATRIX.md: ${rows.length} of ${planned} runs`);
}

const [command, ...args] = process.argv.slice(2);
if (command === 'blind') blind(args[0], args[1]);
else if (command === 'again') blind(args[0], args[1], true);
else if (command === 'second') blind(args[0], args[1], false, true);
else if (command === 'table') table();
else throw new Error('usage: results.ts blind|again|second <repository or ticket> <folder> | table');
