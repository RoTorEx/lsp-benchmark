# Series and their rules

The rules of a series are written down here before its first run.

## 1. Main series: Opus 5.6, tool prescribed

The agents of groups B and C are told to use their tool. A run that never searched with it is named, does not count, and is repeated once.
If the repeat ignores the tool too, that is the result.

Rust and Python: two runs per ticket and group. Five tickets were to be replaced by harder ones, because quality had not separated the groups in the first 60 runs.
On 25 December 2026, 02:50, these five were dropped before any run, and so were all tickets on CodexBar, goose, Lapce and Home Assistant: solved upstream, and the tokens go to open issues.

## 2. Ordinary work: Opus 5.6, first offered, then prescribed

Written on 25 December 2026, before the first run and before its tickets existed. The second round was changed after the first runs; see the end of this file.

- 12 tickets, 3 groups, 2 rounds with one run each: 72 runs. Tickets are bugs described by their symptom, small features, failing tests and "how does this work".
- **First round, all twelve tickets: do agents take the tool unprompted?** The prompt is the same in all groups and does not mention a tool. Each tool is there in the way it normally introduces itself. **A run without the tool is a result: it counts and is not repeated.** Reported for each tool: the share of runs with at least one use.
- **Second round, the same tickets: does the tool help in ordinary work when it is used?** Groups B and C get the instruction of the main series, and its rule for runs that ignore the tool. Nothing else changes, and the prompt of group A stays the same.
- The two rounds are never averaged. Each is compared with its own group A, with one run per ticket and group.
- In the first round groups are compared with all their runs, whether the tool was used or not. A comparison of only the runs that used it would be a selection, so it is shown apart, as an observation.
- Runs that were lost for outside reasons (server ended, limit, broken sandbox) are named and repeated, as in the main series.

## 3. Smaller models, tool prescribed

Written on 25 December 2026, before the first run.

- Sonnet 5.6: 7 tickets, 2 per language and 1 for Python, 42 runs (at first Sonnet 5.5 with 8 tickets, see the end of this file). Then Haiku 5.5: 4 tickets, 1 per language, 24 runs. Rules as in the main series.
- First one run per ticket and group. The second runs start only if the model passes this check:
  - A ticket is failed by all groups if no group reaches half of its points. If that is so for more than half of the tickets, the model is dropped.
  - If more than half of the runs end for reasons that have nothing to do with the tool, the model is dropped.
- A dropped model is reported with its first runs. Results of different models are never added up.

## Every series

- All changes of an agent are kept, also from runs that were cut off, spoiled or void. A project is cleaned up only after every patch has been checked against the recorded commit.
- The scorer sees answers without groups. Nothing is posted to the projects.

## Changes to these rules

All but the one of 03:01 were made before the first run of the series that they concern.

- 25 December 2026, 00:43: tickets of series 2 and 3 come only from open issues about something that a user of the program notices, across all repositories used so far.
- 25 December 2026, 00:43: series 3 uses Sonnet 5.6 instead of 5.5. A test call showed that it is available.
- 25 December 2026, 00:43: in series 2 `lsp-nav` is offered through its example skill, changed only to name all four languages instead of TypeScript. This is a separate commit after the last Swift run.
- 25 December 2026, 02:35: the example skill of `lsp-nav` names all four languages (commit 76095f9). The last Swift run of the main series that is planned at present had ended. The code of the tool stays at commit cf19ad8 until all series are finished.
- 25 December 2026, 02:35: in series 2 the skills that Claude Code itself brings are there in all three groups, because a skill can only be offered when skills are on.
- 25 December 2026, 03:01: **changed after the first runs of series 2, before any run of its second round.** At first both rounds were to go without the instruction. In the four runs with a tool on the first two tickets, no agent had searched with it. A second round of the same kind would only have measured chance, so groups B and C are told to use their tool there.
- 25 December 2026, 03:41: the agents can build Lapce's tests of the app but not run them, because each opens a local port and the sandbox forbids that. It is the same in all three groups, and the tickets say so. The reviewer runs these tests and scores a failing one more mildly.
- 25 December 2026, 03:43: the twelve tickets are AeroSpace 3, bottom 2, Lapce 3, Goose 1, Actual 1, Zigbee2MQTT 1 and Mealie 1.
- 25 December 2026, 04:12: Sonnet gets 7 tickets instead of 8, before its first run. The twelve open tickets contain only one on Python. A solved Python ticket would mix two kinds of tickets, so the gap stays. One ticket allows no conclusion of its own for Python. The same holds for every language with Haiku, which has one ticket each.
- 25 December 2026, 04:12: a ticket starts only if its three runs fit into the rest of the five-hour usage limit; otherwise the queue waits for the next window. This concerns only the time of a run.
