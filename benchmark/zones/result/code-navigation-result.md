# Do code navigation tools help a coding agent?

None of the three tools made the agent visibly cheaper, and the number of correct answers supports no conclusion. With **Serena** (a rival of lsp-nav, which comes from the author of this benchmark) an average ticket was **25% more expensive** (95% range +3% to +51%), and 17% (+4% to +32%) if every run had started with an empty cache. As reported, this verdict is narrow: it disappears if any one of four tickets is left out, or if the range is corrected for our three comparisons; with an empty cache it holds in both checks, in the second only just. Over all ten tickets together the bill was 7% higher with **Serena**, 5% higher with the **LSP tool** and 4% lower with **lsp-nav**, the author’s own tool; differences this small can be chance.

| Tool | Price against no tool | 95% range | Tickets with a price | Conclusion on price | Fully correct answers | Conclusion on answers |
| --- | --- | --- | --- | --- | --- | --- |
| lsp-nav | −5% | −19% to +12% | 10 | No difference visible | 9 of 10, without a tool 9 | No conclusion |
| Serena | +25% | +3% to +51% | 10 | Hinders: more expensive | 9 of 10, without a tool 9 | No conclusion |
| LSP tool | +6% | −10% to +24% | 10 | No difference visible | 10 of 10, without a tool 9 | No conclusion |

26 December 2026, Claude Code with Claude Sonnet (claude-sonnet-5-6). Each tool was offered to the agent, which was free not to use it.

- 10 tickets, one run each: only a large difference in price can show.
- Quality is hardly tested: 57 of 64 answers were fully correct, and 6 of the 7 others were about one ticket, lapce (Escape in the palette). In the three trials before, every answer was correct (36 of 36, 36 of 36 and 24 of 24).
- Serena’s verdict on price, as reported, needs each of these tickets: backstage (getEntitiesByRefs), aerospace (matches), picard (d_uuid) and picard (specs).
- Leftover cache made some runs cheaper, and that favoured the set-up without a tool and lsp-nav. With an empty cache for every run lsp-nav, the author’s own tool, looks better too (−10%, −19% to +1%), but the reported prices stay the main numbers.
- The checks of the verdicts were added after the results were known; the verdicts follow the rule written before.
- In 7 of the 30 Sonnet runs with a tool the agent never used it, so price differences there do not come from navigation.
- Two Swift tickets are left out because Apple’s language server hung on this Mac; that hides a weakness of the tools, not a strength.
- One disputed check on the lapce ticket was decided for the answer key; with the two answers that failed only it counted as correct, no conclusion would change.
- The one answer in Python that was not fully correct (lsp-nav on Sonnet, on mealie’s default port) missed 1 of 28 places, a line in the documentation, and listed nothing wrong.
