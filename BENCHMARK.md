# Does `lsp-nav` beat `ripgrep` for coding agents?

This is the record of the first run, which measured single questions. How agents do whole tickets with and without the tools is in [MATRIX.md](MATRIX.md).

**Verdict: adopt it for two kinds of question, and keep `rg` as the default.** The bar was a saving of at least 15% in tokens or wall-clock time.

| Question | Tokens against the 15% bar | Decision |
| --- | --- | --- |
| Who implements this interface? | Passes: 56% fewer in total, 25% on the median task | **Adopt** |
| Who uses this method, when its name is common? | Passes: 17% fewer than a first `rg` search, 81% fewer once hits are read to verify them | **Adopt** |
| What does this return? | Mixed: twice the tokens of one `rg` line, about half of `rg` plus reading the body. Either way under 100 tokens | Only when the type is not on the declaration line |
| Who uses this uniquely named type? | Fails: 7% more | **Drop**, use `rg` |
| Everything, as a blanket replacement for `rg` | Fails: 10% fewer than first `rg` searches | **Drop** |

**It never saves tool time.** `rg` answered in about 40 to 130 ms at the median and `lsp-nav` in about 90 to 660 ms. Any wall-clock gain would have to come from an agent making fewer calls, which this benchmark does not measure.

**The stronger argument is correctness.** For methods with common names, a sensible first `rg` search found every reference in 17 of 24 tasks, and 40% of its hits were noise. `lsp-nav` found every reference in 24 of 24 with almost no noise.

**The implementations result comes from Nest.** Three of the 14 tasks (`INestApplicationContext`, `HttpServer`, `ExceptionFilter`) produce 92% of the total saving, so trust the 25% median over the 56% total. Excalidraw had only two such tasks, `rg` was complete on both, and `lsp-nav` used 27% more tokens there. Expect a gain in code with many interfaces and packages, not everywhere.

## Results

<!-- generated:start -->

### Answer cost and quality

**1. Implementations of an interface or abstract class** (14 tasks)

| Workflow | Calls per task | Tokens, total | Tokens, median | Mean recall | Complete answers | Mean noise | Median ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `rg`, search | 3.1 | 12389 | 469 | 95% | 11/14 | 19% | 132 |
| `lsp-nav` | 1.1 | 5511 | 347 | 100% | 14/14 | 6% | 663 |

**2. References to a method with a common name** (24 tasks)

| Workflow | Calls per task | Tokens, total | Tokens, median | Mean recall | Complete answers | Mean noise | Median ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `rg`, files naming the type | 1.0 | 11910 | 272 | 86% | 17/24 | 40% | 46 |
| `rg` + bounded reads | 4.5 | 50988 | 1329 | 86% | 17/24 | 40% | 47 |
| `rg`, widened until complete | 1.3 | 107563 | 498 | 100% | 24/24 | 49% | 46 |
| `lsp-nav` | 1.0 | 9939 | 297 | 100% | 24/24 | 0% | 241 |

**3. Signature and return type** (24 tasks)

| Workflow | Calls per task | Tokens, total | Tokens, median | Mean recall | Complete answers | Mean noise | Median ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `rg`, search | 1.0 | 519 | 22 | 100% | 24/24 | 0% | 45 |
| `rg` + bounded reads | 1.7 | 2309 | 78 | 100% | 24/24 | 0% | 45 |
| `lsp-nav` | 1.0 | 1056 | 35 | 100% | 24/24 | 0% | 89 |

**Control: references to a uniquely named type** (24 tasks)

| Workflow | Calls per task | Tokens, total | Tokens, median | Mean recall | Complete answers | Mean noise | Median ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `rg`, search | 1.0 | 32762 | 369 | 100% | 24/24 | 11% | 40 |
| `lsp-nav` | 1.1 | 35148 | 311 | 100% | 23/24 | 0% | 227 |

### Token saving of `lsp-nav`

| Scenario (total / median task) | vs first `rg` search | vs `rg` widened until complete | vs `rg` + bounded reads |
| --- | ---: | ---: | ---: |
| 1. Implementations of an interface or abstract class | 56% / 25% | - | - |
| 2. References to a method with a common name | 17% / 21% | 91% / 59% | 81% / 85% |
| 3. Signature and return type | -104% / -40% | - | 54% / 38% |
| Control: references to a uniquely named type | -7% / 4% | - | - |

### Latency and memory

| Repository | Backend | Cold `def`, ms | Cold `impls`, ms | First-touch median, ms | Warm median, ms | Warm worst, ms | RSS after all tasks, MB | Mean recall | Failed tasks | Load avg |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| nest | tsgo 7.1.2 | 281 | 2348 | 441 | 464 | 1948 | 3307 | 100% | 0/48 | 3.9 → 4.9 |
| nest | typescript-language-server 6.1.0 (tsserver 5.9.3) | 1549 | 20093 | 905 | 911 | 17669 | 2239 | 67% | 8/48 | 4.9 → 3.7 |
| excalidraw | tsgo 7.1.2 | 180 | 195 | 101 | 82 | 227 | 1234 | 100% | 0/38 | 4.3 → 4.4 |
| excalidraw | typescript-language-server 6.1.0 (tsserver 5.9.3) | 764 | 794 | 142 | 142 | 595 | 2714 | 100% | 0/38 | 4.4 → 4 |

### Edits and worktrees

`refs NodeResponse.send` in nest, load average 3.7:

| Event | Next answer, ms | Correct |
| --- | ---: | ---: |
| Nothing changed (warm) | 186 | yes |
| One file edited | 354 | yes |
| 200 files edited | 414 | yes |
| New worktree, cold, no `node_modules` | 713 | recall 100%, no leaked paths |
| Same worktree, warm | 155 | - |

<!-- generated:end -->

## How to read the tables

- **Recall** is the share of true locations printed. **Complete answers** counts tasks with 100% recall. **Noise** is irrelevant hits divided by all hits.
- **Tokens** are output bytes divided by four. Command text and per-call overhead are not counted, which favors workflows with many calls.
- **First `rg` search** is a lower bound for `rg`: it assumes the agent accepts the result unchecked.
- **Widened until complete** adds a repository-wide search only when the first one missed something. A real agent could not know that, so this also favors `rg`.
- **Bounded reads** opens five lines around every hit, one call per file. An agent that verifies only some hits would land between this and the first search.
- **Cold** starts with no daemon. **First touch** is the first run of each task on a running daemon, which includes loading projects. **Warm** is the median of three later runs.

## Method

- **Targets:** [nestjs/nest](https://github.com/nestjs/nest) at `ae947f4d26` (291,000 lines, 154 tsconfig files) and [excalidraw/excalidraw](https://github.com/excalidraw/excalidraw) at `c2afe49b0c` (273,000 lines). Both are public.
- **Tasks:** 86, chosen by rule and ordered by hash, at most 12 per scenario and repository. Method names had to be declared on at least five types. Excalidraw has only two interfaces with three or more implementations.
- **Ground truth:** [oracle.ts](benchmark/oracle.ts) resolves every identifier with the TypeScript 5.9 checker. The server under test is TypeScript 7, a separate native implementation, so it does not grade itself.
- **`rg` commands:** multi-line class-header patterns with a search for subclasses, and method searches limited to files that name the owning type. See [run.ts](benchmark/run.ts).
- **Machine:** Apple M4, 10 cores, 16 GB, Node 22.23. Other work was running, so the load average is shown beside each timing. Absolute times on an idle machine should be lower.

`make bench` repeats everything and rewrites the tables. Per-task data is in [results.json](benchmark/results.json).

## Costs and failure modes

- **Memory.** After all tasks the daemon and server held 3.3 GB on Nest and 1.2 GB on Excalidraw. Nest is heavy because its samples and integration tests are dozens of separate projects. This is the main reason not to run it by default on a 16 GB machine.
- **Cold starts.** A first `def` takes 0.2 to 0.3 s. A first `impls` on Nest takes 2.3 s because it loads every project that could contain an answer.
- **The fallback server does not cope with Nest.** `typescript-language-server` crashed at its 4 GB heap limit on 8 of 48 tasks and reached 67% recall. It often reports no implementations when they live in other packages. It was complete on Excalidraw apart from the case below.
- **Project configuration decides what is visible.** The one incomplete answer was `AppState`: three uses are in an example app that imports a package build which had not been produced. Text search finds them.
- **Raw language-server answers are not safe to pass on.** While building this, asking for `ModuleRef.get` in Nest with one file open returned 11 references. With every relevant project loaded it returned 288, but only 21 of those concern that method; the rest call a sibling type that shares an interface. `lsp-nav` handles both cases, and a thin wrapper would not.
- **Some noise remains.** TypeScript 7 counts `{} as Record<K, INestApplication>` as an implementation of `INestApplication`.
- **Not visible to a type checker at all:** methods called through string keys, injection by string token, event names, SQL, YAML and HTTP routes. Use `rg`.

## Not measured

- Live agents. The workflows are scripted, so agent behavior, reasoning tokens and end-to-end time are unknown. Reading [SKILL.md.example](SKILL.md.example) also costs about 250 tokens per session, which one or two adopted questions repay if the agent would otherwise have read files.
- Repositories above 300,000 lines, Linux, and Vue or Svelte files.
