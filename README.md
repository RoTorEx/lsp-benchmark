# lsp-benchmark

Does a coding agent work better with a tool that understands the code than with plain text search? 261 runs of Claude agents on 40 tickets from 13 open-source repositories, in TypeScript, Python, Rust and Swift.

Every ticket went to three groups:

| Group | Tool |
| --- | --- |
| **A** | No extra tool: text search and reading files |
| **B** | [`lsp-nav`](LSP-NAV.md), a small command-line tool for language servers, in this repository |
| **C** | [Serena](https://github.com/oraios/serena) 2.1.0, a toolkit for coding agents |

**I wrote `lsp-nav`, so this is not an independent test.** AI agents ran the comparison and scored the answers. The reviewer did not know which group an answer came from; two slips are named in the [limits](MATRIX.md#limits).

## The answer in short

- **`lsp-nav` saved a fifth of the tokens and 9% of the cost in the main series**, where many tickets need every caller, implementation or use to be found.
- **On ordinary open issues neither tool saved anything** with Opus or Sonnet.
- **Serena saved nothing with Opus and Sonnet.** With Haiku it was cheaper on all four tickets, which is too few to rely on.
- **Quality was the same in all groups.** The tickets were too easy to show a difference.
- **Agents rarely use a tool unprompted:** 0 of 12 used `lsp-nav` and 2 of 12 used Serena when the prompt did not mention it.
- **The model mattered more than the tool.** On the same 7 open issues, without a tool, a run cost $0.78 with Sonnet 5.6 and $1.46 with Opus 5.6, with nearly the same points.

| Series | Tickets | Runs | Tokens, `lsp-nav` | Cost, `lsp-nav` | Tokens, Serena | Cost, Serena |
| --- | --- | --- | --- | --- | --- | --- |
| Main series, Opus 5.6 | 28 | 123 | **-20%** | **-9%** | 0% | -1% |
| Open issues, Opus 5.6, tool only offered | 12 | 36 | +1% | +4% | +9% | 0% |
| Open issues, Opus 5.6 | 12 | 36 | +8% | -1% | +13% | +4% |
| Open issues, Sonnet 5.6 | 7 | 42 | +16% | 0% | +26% | +11% |
| Open issues, Haiku 5.5 | 4 | 24 | -3% | -9% | -19% | -37% |

Compared with group A, every ticket counting once. Groups B and C were told to use their tool, except in the second row. On open issues the differences are within the range that chance gives.

## Where to look

| File | What is in it |
| --- | --- |
| [SUMMARY.md](SUMMARY.md) | Points, tokens and cost by language, repository and ticket |
| [summary.csv](summary.csv) | One line per run, for a spreadsheet |
| [MATRIX.md](MATRIX.md) | The full report: method, limits, every run, lost runs |
| [benchmark/agents/SERIES.md](benchmark/agents/SERIES.md) | The rules of each series and every change of them |
| [benchmark/agents/results.json](benchmark/agents/results.json) | The recorded data |
| [BENCHMARK.md](BENCHMARK.md) | An earlier test without agents: `lsp-nav` against `ripgrep` on 86 single questions |

## Read this before you quote a number

- Tickets were chosen by hand, and the main series leans towards work that suits such tools.
- Most tickets have one or two runs per group. Two runs of the same group differed by up to 2.25 times, so a single ticket proves nothing.
- One effort level, one computer, three Claude models.

## Repeat it

The tables can be rebuilt from the recorded data with Node 22.18 or later. This runs no agents and costs nothing:

```sh
node benchmark/agents/summary.ts   # rewrites SUMMARY.md and summary.csv
```

New runs cost money: the 261 recorded ones come to about $406 at API prices. [NEXT.md](NEXT.md) describes the runner. The ticket texts, the scoring keys and the solutions of the agents are not included.

## About this repository

The history starts with the finished benchmark. Commits, the branch `languages` and version 0.2.0 of `lsp-nav`, which the report mentions, belong to the private repository where it was developed. The version here is 0.1.0, for TypeScript and JavaScript only; the runs in Swift, Rust and Python and the later ones in TypeScript used 0.2.0. Some notes of the reviewer were shortened; no number was changed.

MIT licensed. The benchmarked projects are linked, not copied.
