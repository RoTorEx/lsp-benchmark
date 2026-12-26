# The tools without agents, 25 December 2026

One cold start each, on a machine that also did other work, so the times are rough. "Uses" are the places a compiler knows (Rust, Swift, TypeScript) or a type checker plus reading (Python). Symbols: `symbols.json`; none of them is in a ticket.

| Project | lsp-nav | Serena | LSP tool of Claude Code |
| --- | --- | --- | --- |
| bottom, Rust | whole after 33 s, 3.0 GB | whole after 21 s, 3.5 GB | empty at 0.2 s, whole after 16 s, 3.1 GB |
| picard, Python | whole after 0.6 s, 1.1 GB | whole after 3 s, 1.1 GB | whole after 0.6 s, 0.6 GB |
| aerospace, Swift | whole after 49 s, 1.2 GB | 10 of 291 at 35 s, whole when warmed for a run, 0.8 GB | empty until 28 s, 11 of 291 at 40 s, whole after 52 s, 1.1 GB |
| actual, TypeScript | whole after 9 s, 3.8 GB | whole after 16 s, 5.1 GB | "Found 1 reference" at 0.6 s, all but 2 uses at 17 s, 2.2 GB |

- Once whole, every tool listed every use of the three symbols per project, and nothing that was not a use, a declaration, an import or an override, with one exception: on `actual` the LSP tool misses the two uses of `prevMonth` in the end-to-end tests until a file of that package has been opened.
- `CoverArtProvider.queue_images` in picard is called on an object without a type. None of the tools finds that call, and mypy does not either.
- In a run lsp-nav and Serena are warmed until the known number of uses is there. The LSP tool starts cold, as it does for everybody.

## Large TypeScript projects

Measured on the same day, after the freeze and the trial. For `vscode` both lsp-nav and Serena use a native server of TypeScript 7, for `backstage` and `ghostfolio` the usual one.

| Project | lsp-nav | Serena | LSP tool of Claude Code |
| --- | --- | --- | --- |
| ghostfolio | whole after 3 s, 0.9 GB | whole after 6 s, 1.8 GB | only the declaration, also after 2 minutes, 0.8 GB |
| backstage | whole after 16 s, 4.1 GB | whole after 29 s, 7.0 GB | "Found 1 reference" at 0.4 s, whole at the next question after 35 s, 3.7 GB |
| vscode | whole after 6 s, 6.6 GB | whole after 20 s, 19 GB (13.5 GB of it Serena itself) | only what stands in the opened file, also after 8 minutes, 4.8 GB |

- On `vscode` the server of the LSP tool ends for want of memory while it loads the project, and only single files are answered from then on. Asked directly and allowed 8 GB instead of its default, the same server lists all places after 43 s. The plugin has no such setting.
- On `ghostfolio` the declaration lies in a library, and the server loads only the project of the opened file. The 33 uses are in another application, and the repository has no project at its top that names both. Asked directly, the same server listed 1 place for 80 s, and all 34 (33 uses and the declaration) within a second after one file of that application had been opened. So this is the server's own way of working, not our set-up.
- Serena is told the folders of all projects in a repository. One folder of `backstage` takes its list of files from the project above it, so Serena loaded everything twice and its server ended for want of memory. `prepare-tools.sh` leaves such folders out.
- Serena takes 19 GB on a machine with 16 GB. It answers, because most of that is compressed or swapped out.
- Serena does not list overriding methods as uses, lsp-nav does. Of 222 places by the compiler for `IFileService.resolve`, the 20 that Serena leaves out are all such declarations.

### Memory settings

Until the second trial our start script allowed the servers of Serena that run on Node 6 GB. Neither lsp-nav nor the LSP tool had such an allowance, so it was removed. Measured again with Node's default:

| Project | Places | Seconds until whole, with 6 GB and with the default | Memory in GB, with 6 GB and with the default |
| --- | --- | --- | --- |
| actual | 20 of 20 | 16, 16 | 5.1, 5.0 |
| ghostfolio | 33 of 33 | 5, 6 | 1.9, 1.8 |
| backstage | 67 of 67 | 25, 29 | 7.4, 7.0 |
| picard | 12, as before | 3, 3 | 1.1, 1.1 |

Serena's index of backstage was also built from nothing with the default: 8,277 files in 43 s.

`GOMEMLIMIT=6GiB` is set for lsp-nav and Serena. Only programs written in Go read it; that is the native TypeScript server, which both use on `vscode` alone. The LSP tool has no such program. One measurement each on `vscode`; the lists are the same with and without it:

| | lsp-nav, with | lsp-nav, without | Serena, with | Serena, without |
| --- | --- | --- | --- | --- |
| Memory, GB | 6.6 | 10.4 | 19.1 | 23.8 |
| Seconds until whole | 6 | 6 | 20 | 54 |
| Largest list (335 to 362 places), s | 9.0 | 5.9 | 5.6 | 4.5 |
| Slowest answer (implementations), s | 5.1 | 5.0 | 32 | 10 |
