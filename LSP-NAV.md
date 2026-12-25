# lsp-nav

Semantic TypeScript navigation by symbol name, for coding agents and shell users.

Language servers answer questions such as "who calls this exact method?", but they want a zero-based line and column. `lsp-nav` takes `Class.method` instead, keeps a warm language server per workspace, and prints one short line per result.

```console
$ lsp-nav refs OrderValidator.validate
5 refs (3 direct, 2 through a base or derived type): OrderValidator.validate (method src/validation/order-validator.ts:7:3)
src/app/preview.ts:9:20  return validator.validate(order).ok ? 'ready' : …
src/orders/place-order.ts:18:36  const checked = this.validator.validate(order);
src/validation/run-all.ts:5:30  const result = validator.validate(value);  [via Validator.validate]
src/validation/validator.ts:6:3  validate(value: T): Result<T, string[]>;  [via Validator.validate]
worker/revalidate.ts:4:94  export const revalidate = (orders: Order[]) => …
```

Whether it is worth using instead of `ripgrep` is measured in [BENCHMARK.md](BENCHMARK.md), and whether it helps coding agents in the [README](README.md).

## Install

Requires Node 22.18 or later. Tested on macOS only; Windows is not supported.

```sh
make setup
ln -s "$PWD/bin/lsp-nav" ~/.local/bin/lsp-nav   # or any directory on PATH
```

## Commands

| Command | Answers |
| --- | --- |
| `def <symbol>` | Where it is declared, with a signature of up to five lines |
| `refs <symbol>` | References to exactly this symbol |
| `impls <symbol>` | Implementations of an interface, abstract class or method |
| `hover <symbol>` | Resolved type and JSDoc |
| `outline <file>` | Symbols in a file with line ranges |
| `check [file]` | Type errors, only when asked |
| `status`, `stop [--all]` | Inspect and stop daemons |

A symbol is `Name` or `Class.member`. Narrow it with `--file` (a file that declares *or uses* the symbol) or `--kind`. Lists stop at 50 results; the first line always has the true total, and `--max` raises the cap. `--json` prints one object. `-v` explains on stderr what the daemon did.

Exit codes: 0 found, 1 nothing found, 2 usage, 3 ambiguous symbol (candidates are listed), 4 failure.

## How it works

The first command in a workspace starts a daemon, which exits after 15 idle minutes (`LSP_NAV_IDLE_MS`). It listens on a private Unix socket under `~/.cache/lsp-nav`, keyed by the real path of the workspace root, so git worktrees never share one.

- **Backend.** TypeScript 7, the native compiler formerly called `tsgo`, speaks LSP itself. If it is missing, `lsp-nav` uses `typescript-language-server` with tsserver 5.9. Force one with `--backend`.
- **Names to positions.** Declarations are found in cached source text and confirmed with `documentSymbol`. `workspace/symbol` is only a fallback: it stops at 256 matches and sees only loaded projects.
- **Complete answers.** A language server searches the projects it has loaded and does not say what it skipped. Before `refs` and `impls`, the daemon loads the project of every file that contains the name.
- **Exact members.** Servers also report same-named methods of sibling classes that share an interface. Those are dropped. Calls through the shared interface are kept and marked `[via …]`.
- **Fresh answers.** Every query first compares files on disk with the last known state. Changes to `tsconfig`, `package.json` or installed packages restart the server.

## Limits

- TypeScript and JavaScript only.
- Files ignored by git, nested repositories and submodules are not searched.
- With the tsserver backend, `impls` may miss implementations outside the declaring project; the command warns about it.
- An export renamed in one project and used under the new name in another is found only if that project is already loaded.
- Strings, templates, SQL, YAML and HTTP routes are invisible to a type checker. Use `rg`.

## Development

```sh
make check   # typecheck, then tests against both backends
make bench   # fetch two pinned public repositories and regenerate the tables in BENCHMARK.md
```

`make bench` downloads about 1.4 GB into `.bench-targets/` and needs up to 3 GB of memory.

[SKILL.md.example](SKILL.md.example) is a routing rule for an agent. It is inactive until you copy it.

MIT licensed.
