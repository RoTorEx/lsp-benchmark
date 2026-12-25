# How to run the agent comparison

All 261 planned runs are done. `benchmark/agents/SERIES.md` holds the rules of each series and every change of them; the section "Why the two series disagree" in `MATRIX.md` proposes the next test.

`MATRIX.md` shows the results. It is generated; never edit it.

1. `node benchmark/agents/queue.ts <repository>` runs everything that is open for a repository: group A for all tickets at once, and beside it one run at a time that needs a language server. Each place needs its own copy of the repository (`work/A`, `work/A2`, `work/A3`, `work/B`, `work/C`). `node benchmark/agents/run.ts <A|B|C>` runs one ticket of one group. A has no extra tool, B has `lsp-nav`, C has Serena. `--status` shows what is done, `--check <repository>` asks a cheap agent what it can see and reach.
2. `node benchmark/agents/results.ts blind <repository> <folder>` writes the answers as X, Y and Z. A reviewer who has not seen the runs scores them with the keys. `results.ts second <ticket> <folder>` does the same for the second runs of a smaller model. The scores go to `scores/<repository>.json` in `NAV_MATRIX_HOME`.
3. `node benchmark/agents/results.ts table` collects runs and scores and writes `MATRIX.md`.

`benchmark/agents/config.ts` holds the paths, the model, the prompts and `CLOSED`, the repositories that must not run yet. Tickets, keys, copies of the repositories and tools live outside this project; `NAV_MATRIX_HOME`, `NAV_MATRIX_SHARED` and `NAV_MATRIX_TASKS` say where.

The runner refuses to start below 15 GB of free disk or 30% of battery. It repeats a run that the machine or the service spoiled, and never repeats a finished one, except once if the agent left its tool aside although it was told to use it. Only one language server runs at a time.
