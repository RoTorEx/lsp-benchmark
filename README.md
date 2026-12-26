# lsp-benchmark

Does a coding agent work better with a tool that understands the code than with plain text search? 325 runs of Claude agents on 50 tickets from 13 open-source repositories, in TypeScript, Python, Rust and Swift.

| Group | Tool |
| --- | --- |
| **A** | No extra tool: text search and reading files |
| **B** | [`lsp-nav`](LSP-NAV.md), a small command-line tool for language servers, in this repository |
| **C** | [Serena](https://github.com/oraios/serena) 2.1.0, a toolkit for coding agents |
| **D** | The LSP tool built into Claude Code, with Anthropic's official plugins (second benchmark only) |

**I wrote `lsp-nav`, so this is not an independent test.** AI agents ran the comparison and scored the answers. The reviewer did not know which group an answer came from; two slips in the first benchmark are named in its [limits](MATRIX.md#limits).

## The answer in short

**No tool made the agent reliably cheaper, and none made its answers visibly better.**

- **`lsp-nav` saved money in one place only:** with Opus, told to use it, on tickets where every caller, implementation or use has to be found. There it took a fifth fewer tokens and 9% less money. On ordinary open issues it saved nothing, and the second, stricter benchmark did not confirm a saving.
- **Serena saved nothing with Opus and Sonnet.** In the second benchmark an average ticket cost 25% more with it. That verdict is fragile, see below.
- **The built-in LSP tool** made no visible difference.
- **Quality was the same in all groups.** The tickets were too easy to show a difference.
- **Agents often leave a tool aside:** 0 of 12 used `lsp-nav` and 2 of 12 used Serena when the prompt did not mention it. When the prompt named the tool and left the choice to the agent, 7 of 30 Sonnet runs still did without.
- **The model mattered more than the tool.** On the same 7 open issues, without a tool, a run cost $0.78 with Sonnet 5.6 and $1.46 with Opus 5.6, with nearly the same points.

## Second benchmark, 26 December 2026: four groups, tickets drawn by a script

10 tickets from 8 of the repositories, one run each with Sonnet 5.6. The rules were written first, a script drew the tickets, and the agent was free not to use its tool. Cost against group A, every ticket counting once:

| Tool | Cost | 95% range | Verdict by the rule | Bill of all ten tickets | Fully correct |
| --- | --- | --- | --- | --- | --- |
| No extra tool | | | | $3.52 | 9 of 10 |
| `lsp-nav` | -5% | -19% to +12% | no difference visible | -4% | 9 of 10 |
| Serena | +25% | +3% to +51% | more expensive | +7% | 9 of 10 |
| Built-in LSP tool | +6% | -10% to +24% | no difference visible | +5% | 10 of 10 |

![Cost against no tool, average and 95% range: lsp-nav -5%, Serena +25%, built-in LSP tool +6%](benchmark/zones/result/price.png)

- **Serena's verdict is fragile.** It disappears if any one of four tickets is left out, or if the range is corrected for three comparisons. The extra cost is probably mostly a fixed 2 to 3 cents at the start, which weighs on cheap tickets.
- **By language**, too few tickets for a verdict: TypeScript (3 tickets) -13% `lsp-nav`, +16% Serena, -4% built-in; Rust (3) -13%, -3%, -8%; Python (3) +9%, +52%, +20%; Swift (1) +6%, +79%, +45%.
- **Swift suffered most.** Two of its three tickets had to be dropped, because Apple's language server hung on this Mac. All three tools use it, so this hides a weakness of the tools.
- **Haiku and Opus** ran three tickets each, as an observation. The earlier saving of Serena with Haiku did not come back: +90%, +107% and -6%.

Report, limits and incidents: [benchmark/zones](benchmark/zones/README.md). Every run: [runs.csv](benchmark/zones/runs.csv).

## First benchmark, 24 and 25 December 2026: 261 runs on 40 tickets

| Series | Tickets | Runs | Tokens, `lsp-nav` | Cost, `lsp-nav` | Tokens, Serena | Cost, Serena |
| --- | --- | --- | --- | --- | --- | --- |
| Main series, Opus 5.6 | 28 | 123 | **-20%** | **-9%** | 0% | -1% |
| Open issues, Opus 5.6, tool only offered | 12 | 36 | +1% | +4% | +9% | 0% |
| Open issues, Opus 5.6 | 12 | 36 | +8% | -1% | +13% | +4% |
| Open issues, Sonnet 5.6 | 7 | 42 | +16% | 0% | +26% | +11% |
| Open issues, Haiku 5.5 | 4 | 24 | -3% | -9% | -19% | -37% |

Compared with group A, every ticket counting once. Groups B and C were told to use their tool, except in the second row. On open issues the differences are within the range that chance gives.

The saving of `lsp-nav` in the main series showed in all four languages: cost -8% in TypeScript, -11% in Python, -6% in Rust, -9% in Swift. These tickets were chosen by hand and lean towards work that suits such tools.

## Where to look

| File | What is in it |
| --- | --- |
| [benchmark/zones](benchmark/zones/README.md) | The second benchmark: result, method, limits, data |
| [SUMMARY.md](SUMMARY.md) | The first benchmark: points, tokens and cost by language, repository and ticket |
| [summary.csv](summary.csv) | The first benchmark, one line per run, for a spreadsheet |
| [MATRIX.md](MATRIX.md) | The full report of the first benchmark: method, limits, every run, lost runs |
| [benchmark/agents/SERIES.md](benchmark/agents/SERIES.md) | The rules of each series and every change of them |
| [benchmark/agents/results.json](benchmark/agents/results.json) | The recorded data |
| [BENCHMARK.md](BENCHMARK.md) | An earlier test without agents: `lsp-nav` against `ripgrep` on 86 single questions |

## Read this before you quote a number

- The two benchmarks differ in model, prompt and choice of tickets. The second does not refute the saving of the first one, it only does not confirm it.
- The tickets of the first benchmark were chosen by hand, and its main series leans towards work that suits such tools. Those of the second were written for it, and a script drew them.
- Most tickets have one or two runs per group. Two runs of the same group differed by up to 2.25 times, so a single ticket proves nothing.
- One effort level, one computer, three Claude models.

## Repeat it

The tables can be rebuilt from the recorded data with Node 22.18 or later and Python 3. This runs no agents and costs nothing:

```sh
node benchmark/agents/summary.ts   # first benchmark: rewrites SUMMARY.md and summary.csv
python3 -I benchmark/zones/tools/runs-csv.py   # second benchmark: rewrites runs.csv
python3 -I benchmark/zones/tools/leave-one-out.py benchmark/zones/tools/check-out/by-the-key.json   # its verdicts
```

New runs cost money: the 261 runs of the first benchmark come to about $406 at API prices, the 64 of the second to about $40. [NEXT.md](NEXT.md) describes the runner of the first; that of the second is not published. The ticket texts, the scoring keys and the solutions of the agents are not included.

## About this repository

The history starts with the finished first benchmark. Commits, the branch `languages` and version 0.2.0 of `lsp-nav`, which the report mentions, belong to the private repository where it was developed. The version here is 0.1.0, for TypeScript and JavaScript only; the runs in Swift, Rust and Python, the later ones in TypeScript and the whole second benchmark used 0.2.0. Some notes of the reviewer were shortened; no number was changed.

MIT licensed. The benchmarked projects are linked, not copied.

Made by [Aleksey Strelkov](https://alekseystrelkov.com) at [42nd Floor](https://42nd-floor.com).
