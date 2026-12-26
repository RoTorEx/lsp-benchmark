# The zones benchmark

When does a navigation tool help a coding agent, and when is plain search enough? Four groups get the same tickets:

| Group | Extra tool | Its server |
| --- | --- | --- |
| A | none | |
| B | lsp-nav 0.2.0, a shell command | running and warmed before the agent starts |
| C | Serena 2.1.0, an MCP server | running and warmed before the agent starts |
| D | the LSP tool of Claude Code with Anthropic's official plugins | cold: it starts when the agent first uses it, as it always does |

**The result:** [result/code-navigation-result.md](result/code-navigation-result.md) in short. `result/code-navigation-result.html` has it in full with charts; GitHub shows only its source, so download it and open it in a browser. Every run is a line in [runs.csv](runs.csv).

**`lsp-nav` comes from the author of this benchmark.** What was done about that: the rules were fixed first, a script drew the tickets, and the answers were scored without the name of the group or the model.

**What counts:** 10 tickets on eight public projects, one round, 64 runs, made between 00:43 and 06:25 on 26 December 2026 (Warsaw). Each ticket ran in all four groups. The languages ran in the order of the table.

| Language | Sonnet | also Haiku and Opus | Runs | Commit of the runner |
| --- | --- | --- | --- | --- |
| TypeScript | `z3-backstage`, `z3-vscode`, `z5-ghostfolio` | `z3-backstage` | 20 | cfed632 |
| Rust | `z4-bottom`, `z5-lapce`, `z6-bottom` | `z5-lapce` | 20 | 385a89a, from Haiku on f98bcb4 |
| Swift | `z1-aerospace` | none | 4 | fa10586 |
| Python | `z1-picard`, `z2-picard`, `z6-mealie` | `z6-mealie` | 20 | c7bd686 |

The number after `z` is the zone. Every other ticket named in this file was prepared and never counted: trials, tickets that were not drawn, and two Swift tickets that were dropped.

This file was written along the way as the log of the benchmark. It names files of the runner (`queue.ts`, `prepare-tools.sh`, `frozen.json`, `probe/promised.ts` and others) and a plan, `PLAN-ZONES.md`, that are not in this repository; [Files](#files) lists what is. The versions of the tools are in the next table. Commits of the runner belong to the private repository where it was developed.

## Which server answers

The same version for all three where a tool can take it. Every remaining difference is listed here.

| Language | lsp-nav | Serena | LSP tool of Claude Code |
| --- | --- | --- | --- |
| TypeScript | tsserver 5.9.3 through typescript-language-server 6.1.0 | tsserver 5.9.3 through typescript-language-server 5.1.3 | typescript-language-server 6.1.0 with the project's own TypeScript, which the plugin prefers |
| VS Code | the native server of TypeScript 7.1.2 | the native server of TypeScript 7.0.2; its default server runs out of memory here | as above |
| Python | basedpyright 1.40.3 | pyright 1.1.403 | pyright 1.1.403 |
| Rust | rust-analyzer 1.100.1 | rust-analyzer 1.100.1 | rust-analyzer 1.100.1 |
| Swift | sourcekit-lsp of Swift 6.4.4 | the same, through a relay | the same |

## What each tool cannot do

- Pyright does not answer "what implements this", so Serena and the LSP tool have no such operation in Python. lsp-nav finds overriding methods in Python itself. Each prompt lists only what its tool can do in that language.
- The LSP tool has no rename and no edits by symbol. lsp-nav has none either. Serena has both, and its prompt names them.
- In TypeScript its server loads only the project of the files that were opened. On a project with several packages the first answer is "Found 1 reference" (the declaration) without any hint, and uses in a package from which no file was opened stay missing. Measured with the unchanged plugin and with two versions of TypeScript (6.0.3 and 5.9.3): the same both times, and complete after a file of that package was opened. `lspAnswers` in each result records when the questions came and what the first line said.
- In Rust and Swift the first answers of the LSP tool are empty, with a note that the server may not have finished indexing. This is not worked around.
- On VS Code the LSP tool lists only what stands in the opened file. Its server runs out of memory while it loads the project. The same server found every place after 43 s when it was allowed 8 GB, so the limit is the memory setting of the server, not the idea of the tool. The plugin has no such setting and is used unchanged, because that is what a user gets. lsp-nav and Serena use another server on VS Code, the native one of TypeScript 7.
- Every tool runs with the memory that its users get by default; no server on Node has an allowance of ours. Serena had one of 6 GB until 25 December 2026, before any counted run; its own code sets none for TypeScript or Python. Without it Serena is as complete as before (`probe/RESULTS.md`).
- `GOMEMLIMIT=6GiB` is set for lsp-nav and Serena. It is a cap that protects a machine with 16 GB, not an allowance. Only the native TypeScript server reads it, which these two use on VS Code; the LSP tool has no program that does. The lists are the same with and without it. On time it works both ways: Serena starts sooner, some large answers are slower. One measurement each:

  | VS Code | lsp-nav, with | lsp-nav, without | Serena, with | Serena, without |
  | --- | --- | --- | --- | --- |
  | Memory, GB | 6.6 | 10.4 | 19.1 | 23.8 |
  | Seconds until whole | 6 | 6 | 20 | 54 |
  | Largest list (335 to 362 places), s | 9.0 | 5.9 | 5.6 | 4.5 |
  | Slowest answer (implementations), s | 5.1 | 5.0 | 32 | 10 |

- An agent of group B cannot start or stop the server of lsp-nav itself: the sandbox keeps the folder of its socket read-only. Outside of this benchmark lsp-nav starts its server when it is missing. Here a server that ends during a run makes the run spoiled, in B as in C, and it is repeated. `probe/refused.ts` counts how often an agent ran into this.

## Rules, changes and incidents, by date

What is dated before 00:43 on 26 December 2026 was written before the first counted run.

- 25 December 2026: Serena on VS Code runs alone, with no other agent, build or probe on the machine, because it takes 19 GB on a machine with 16 GB. If the memory guard stops it, the run is spoiled and repeated, up to the usual three attempts. If a ticket cannot be finished with Serena after that, group C is reported there as "not runnable on 16 GB"; the ticket stays valid for A, B and D, and every comparison with C leaves it out. Serena's memory and settings are never changed for this.
- 25 December 2026, a repair of the preparation, not of a tool: one folder in the list given to Serena for backstage made it load the whole project twice, and its server ended for want of memory. The list was made after the freeze and had been used in no run. `prepare-tools.sh` leaves such folders out now; the other projects had none.
- 25 December 2026, changes after the first trial, all before any counted run, and therefore a second trial with the same tickets (`round-2`, the first one stays in `round-1`):
  - On backstage every shell command of an agent gets `NODE_OPTIONS=--max-old-space-size=8192`, in all four groups. The type check that a ticket promises ends for want of memory with Node's default, and the project's own `tsc` script sets this value. No language server gets it (`probe/promised.ts … --servers` proves it), so the LSP tool stays as its plugin ships it.
  - Serena's servers no longer get 6 GB for Node, see above.
  - `swift` in every group's shell is a small shim (`shims/swift`) that adds `--disable-keychain` and now also `--disable-sandbox`. SwiftPM's own sandbox cannot start inside that of the agents, so `swift build --build-tests`, as two tickets name it, ended at once.
  - Three tickets got one neutral sentence on tests that cannot pass inside the sandbox even without a change: `z4-bottom`, `trial-z4-bottom`, `z5-xcodegen`. No key changed.
  - The queue holds the lock that all work on the machine shares while Serena runs on VS Code, and gives it back however it ends.
- 25 December 2026, late evening, before the third trial and before any counted run: the series is cut to a result by the afternoon of 26 December (section 14 of the plan). A script drew 12 of the 48 tickets by a rule that was written first (`tools/draw-short.py`); one round, 80 runs at that time (64 in the end, see 26 December, 06:14), no ticket begins after 11:00.
  - The first two trials were too easy: all 36 answers were right each time. A third trial has three harder tickets on VS Code and backstage (`round-3`, 24 runs, Sonnet and Haiku). The condition "not too easy" was lifted before it ran, so the series begins whatever it shows. If nearly all answers are right, the series compares money and steps, not correctness.
  - A run that is out of time counts as an answer that is not fully right, and has no price.
  - A run that was spoiled three times no longer keeps the other three answers of its ticket from the judge.
- 25 December 2026, 23:22, a repair of the queue after the first minutes of the third trial. The memory guard stopped the largest server after one single reading of critical pressure, taken every 2 s. That ended Serena on VS Code in its warm-up, although the same Serena had answered in full on the same machine in a check without the guard, and a user of these tools has no guard at all. "Not runnable on 16 GB" would have described our guard. Now, for all groups alike:
  - The guard reads the pressure every second and stops a server only after 10 s of critical pressure without a break. Pressure and swap of every unit on VS Code are kept in `pressure.log`.
  - A run whose server the guard stopped is spoiled, also when the tool starts a new server by itself, as Serena does.
  - Before Serena begins on VS Code, the queue waits until the pressure is normal and nothing of an earlier Serena is alive.
  - Touched by the old guard: one attempt of the third trial, set aside before any agent had started. The guard has stopped nothing else in any trial, and every other run of the third trial was made with the new one.
- 25 December 2026: on VS Code seconds are shown, but no conclusion about speed is drawn from them for any group. Correctness, money and calls count as usual.
- 26 December 2026, 02:34, between two tickets of Rust: the queue was ended after a finished ticket and started again, to free the disk. Every run of lapce leaves 2 to 3 GB of build output in its working copy until the next run of that group replaces it. Since then no run begins with less than 25 GB free; the queue waits instead. No run was interrupted.
- 26 December 2026, 06:14: the series has 10 tickets and 64 runs instead of 12 and 80: Sonnet 40, Haiku 12, Opus 12. `z2-aerospace` (also for Haiku and Opus) and `z4-aerospace` are left out in all groups and models, because Apple's language server hung on them; see "The macro helper of Swift" below.
  - The rule was fixed at 05:17, when only Apple's own settings had been tried, without effect: a repair must be the same for all groups and pass a proof, or both tickets go in all groups. Two launchers were then tried and failed, and a further attempt was not allowed. Prices and times of the first Swift runs were known by then, scores were not.
  - `z1-aerospace` counts. Its four runs ended at 04:53, before any repair existed, and nothing hung in them.
  - The runs of the two tickets are kept as round 11. The four answers to `z2-aerospace` were scored and are shown as an observation without a conclusion.
  - Nothing of a repair was in any counted run: no Swift run was made after the first attempt, and Python does not use the helper. Python was started while Swift was still open, so that the time was not lost.

## The macro helper of Swift

AeroSpace has a macro of its own, `#myFileId`. Apple's compiler starts such a macro as a separate program, the helper. On the machine of this benchmark (macOS 27.0.1, Swift 6.4.4) the helper sometimes never gets beyond its start, and everything that needs the macro then waits for it, whoever asked. lsp-nav, Serena and Claude Code's LSP tool all use Apple's language server, which starts the helper too.

**Leaving the two tickets out hides a weakness of these tools and no strength.** On this machine a tool on Apple's server could stop answering for a minute or two. The group without a tool asks no language server. A plain `swift build` starts a helper of the same macro, though; no build was seen to hang, but it was not tested.

**Tests outside the counted runs**, 26 December 2026, 05:04 to 06:11:

| Asked through | Hung, nothing repaired | Hung, with the first repair |
| --- | --- | --- |
| lsp-nav | 13 of 13 rounds | 0 of 13 |
| Serena | 1 of 2 | 0 of 7 |
| Claude Code's LSP tool, in a whole session | 1 of 1 | 1 of 3; a fourth was hanging when it was ended |
| Apple's server alone | 22 of 62 | 0 of 10 |
| the helper alone, from a plain shell in the compiler's sandbox | 8 of 227 starts | 0 of 187 |

The rows are no comparison of the tools. The hang comes in phases: Apple's server alone hung in 14 of 14 rounds until 05:17, then answered once, then hung in 3 of 5 and in 5 of 43, and the tools were tested at different times. In ten of those 43 the test script failed after the answers and before it printed them; the one hang among them was seen by a watcher. The questions differed too: five of the 13 rounds of lsp-nav asked for a name that it checks at 345 places. A hang is no answer within 25 seconds in most rounds, 7 to 40 in others, and 60 per call for the LSP tool. Left out are 20 rounds of lsp-nav with a limit of 12 seconds, because a healthy answer to that question took 14, and all rounds of a series in which the build system had taken the repair out unnoticed: lsp-nav hung in one of them and answered six, and it is not known when the repair went. In the fourth session of the LSP tool with the repair, a question had no answer for 32 seconds when the test was ended; in a healthy session it took 0.03.

**In the runs of round 11** lsp-nav hung on both tickets: its server gave no answer for 120 seconds. On `z2-aerospace` the agent searched with Grep meanwhile and finished after 290 seconds; the other three groups needed 14 to 20. On `z4-aerospace` Serena's run never began, because the stuck helper of the run before still held the copy, and the groups without a tool and with the LSP tool had not run yet.

**Cause, as far as it is known.** The compiler starts the helper in a sandbox that refuses every question to launchd. The system libraries ask such questions while the helper starts. The system log shows each refusal, but sometimes the helper waits for it for ever. Why it does not arrive is not known. A normal user can meet this: the plain shell had no agent, no language server and nothing of this benchmark in it. We can speak for one machine only.

**Repairs that failed.** A launcher that sets the user's text encoding for the helper spares it some of the questions, not all; the LSP tool hung again. A launcher that starts a stuck helper again cannot work, because the sandbox allows no second process. Apple's setting `disableSandbox` did not change the sandbox of the helper. Ending a stuck helper from outside left a false error message in the server's answers. The first launcher is kept in the private repository of the runner.

## Gate: no first run of a language before its line is done

Every command that a ticket promises is run once in the agents' environment and read by its output, not only by its exit code (`probe/promised.ts <group> <repository>`).

| Language | Done | Not run, and in no counted ticket |
| --- | --- | --- |
| TypeScript | VS Code, backstage, ghostfolio; the tickets on actual promise no command | nothing |
| Rust | bottom, goose, lapce (its tests only compile, see the corrections below) | nothing |
| Swift | AeroSpace, swift-nio, XcodeGen | `z5-swift-build` |
| Python | the tickets on picard promise no command; the environment check of mealie passed in all four groups | `z4-mealie`, `z5-homeassistant` |

## Corrections of tickets after the freeze

Only a false statement about the environment is corrected, only before the first run of that language, and the same for all groups. The key is never touched. `frozen.json` holds a hash of every ticket file, so each correction is a recorded change of it.

| Date | Ticket | Correction | Reason |
| --- | --- | --- | --- |
| 25 December 2026 | `z5-lapce` | One paragraph: the test program cannot run in this environment, only compile | It said that every test fails at its end because `ps` is refused. In truth no test gets that far: each starts a server on 127.0.0.1, which the sandbox refuses, and 0 of 110 pass without any change |

In `z5-lapce` the agents work without running tests, in every group. Its result has to be read with that in mind. The judge runs the hidden tests outside the sandbox.

## Limits of the measurements

- `peakMb` of a run counts what the agent started itself. The LSP tool's server is among that; the servers of lsp-nav and Serena are not, because they are warmed before the agent starts. So this number does not compare the groups. The memory of the tools is in `probe/RESULTS.md`, and that of all runs of a ticket together in `units.jsonl`.
- **The first request of a run is sometimes cheaper by chance.** Claude Code writes its prompt to a cache that lives for an hour. If an earlier run with the same model began with the same text, the first request reads that part instead of paying for it in full. On Sonnet this makes a run $0.02 to $0.03 cheaper, which is much for a run of $0.10 and nothing for one of $2.
  - It did not reach the groups alike. The first request read nothing in 0 of 16 counted runs of A, 2 of B, 7 of C and 7 of D. A and B read parts of the same size, so they seem to share the start of their prompt and warm the cache for each other; C and D each begin with a text of their own.
  - To see it: `cache_read_input_tokens` in the `usage` of the first `assistant` event in a run's `events.jsonl`. Zero means that nothing was read; otherwise it was 5,523 to 8,755 tokens.
  - Found after the last run. No run was repeated and the runner was not changed. The result page shows the money both ways, as it was paid and without this effect.
  - A proposal for the next time, **not tested**: put a line that differs in every run at the very start of the system prompt, so that no run can read from another. Or send one short request with the same model and group shortly before every run, so that all of them can. Either way, check the first request of every run and count a run as spoiled if it does not fit.
- The prompt forbids full test suites, while some tickets demand that `cargo test` or the like still passes. The agent may leave that out in every group; the judge runs the tests.

## What can be checked here

The tickets, the judge's keys, the raw runs, the solutions of the agents and the runner are not in this repository. So the 64 runs cannot be repeated from here, but the step from the recorded prices and scores to the verdicts can. It needs Python 3 and nothing else:

```sh
cd benchmark/zones
python3 -I tools/leave-one-out.py tools/check-out/by-the-key.json   # first line: the main result; then without each ticket
python3 -I tools/draw-short.py tools/tickets.json                   # the draw of the tickets
python3 -I tools/runs-csv.py                                        # rewrites runs.csv
```

The runs were made on a Mac with 16 GB of memory and cost $39.91 as Claude Code reports it. The three trials before them are not in that sum.

## Files

- `result/`: the result page, its summary and its first chart as a picture
- `runs.csv`: one line per counted run
- `repos.json`: the projects and their commits, also of those that were prepared and not drawn
- `tools/check-out/`: prices and scores of all counted runs (`by-the-key.json`), the same with one disputed check decided the other way (`second-count.json`), the averages without one ticket (`leave-one-out.json`) and with an empty cache (`start-cache.json`)
- `tools/tickets.json`, `tools/draw-short.py`: project, language, zone, level, kind and size of the 48 prepared tickets, and the draw
- `tools/check-numbers.py`: the second calculation, written without a look at the first. It and `tools/start-cache.py` read the raw runs, so here only `check-numbers.py --test` works
- `probe/RESULTS.md`: the three tools without agents, against a compiler, with the symbols of `probe/symbols.json`
