"""Writes runs.csv, one line per counted run, from check-out/by-the-key.json and tickets.json. Needs no raw data.
usage: python3 -I runs-csv.py"""
import csv, json, os

here = os.path.dirname(os.path.abspath(__file__))
TOOLS = {'A': 'no extra tool', 'B': 'lsp-nav', 'C': 'Serena', 'D': 'LSP tool of Claude Code'}
ZONES = {1: 'rare name', 2: 'common name', 3: 'relations', 4: 'wide change', 5: 'cause of a bug', 6: 'blind spots'}
TITLES = {
    'z1-aerospace': 'Where do we use matches?', 'z1-picard': 'Where do we use d_uuid?', 'z2-picard': 'Where do we use specs?',
    'z3-backstage': 'Who depends on the gaps in getEntitiesByRefs?',
    'z3-vscode': 'What stops compiling if every accessible view has to name its topic?',
    'z4-bottom': 'Rename the method should_keep of Filter to passes_filter',
    'z5-ghostfolio': 'The AI prompt has an empty section without holdings, and shows "-0.000%"',
    'z5-lapce': 'Escape in the palette always throws me into the editor',
    'z6-bottom': 'What breaks if "nightly" is called "dev"?', 'z6-mealie': 'What would it take to change our default port?',
}
about = {t['id']: t for t in json.load(open(os.path.join(here, 'tickets.json')))}
models = json.load(open(os.path.join(here, 'check-out/by-the-key.json')))['models']
with open(os.path.join(here, '../runs.csv'), 'w', newline='', encoding='utf-8') as f:
    out = csv.writer(f, lineterminator='\n')
    out.writerow(['language', 'repository', 'size', 'ticket', 'task', 'zone', 'level', 'model', 'group', 'tool', 'cost_usd', 'cost_to_no_tool', 'fully_correct', 'used_its_tool'])
    for model, block in models.items():
        for ticket, runs in block['tickets'].items():
            t = about[ticket]
            for g, tool in TOOLS.items():
                ratio = '' if g == 'A' else round(runs['againstNoTool'][g], 3)
                used = '' if g == 'A' else 'yes' if ticket in block['usedTool'][g]['yes'] else 'no'
                out.writerow([t['language'], t['repo'], t['size'], ticket, TITLES[ticket], ZONES[t['zone']], t['level'], model, g, tool,
                              round(runs['usd'][g], 4), ratio, 'yes' if runs['fullyCorrect'][g] else 'no', used])
