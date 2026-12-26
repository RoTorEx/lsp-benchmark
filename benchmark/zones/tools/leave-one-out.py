"""A check of the main numbers, not a verdict: the three price comparisons on Sonnet with each ticket left out in turn.
usage: python3 -I leave-one-out.py <json from check-numbers.py> [--json <file>]"""
import importlib.util, json, os, sys
spec = importlib.util.spec_from_file_location('check', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'check-numbers.py'))
check = importlib.util.module_from_spec(spec); spec.loader.exec_module(check)
tickets = json.load(open(sys.argv[1]))['models']['sonnet']['tickets']
out = {}
for left in [None, *tickets]:
    out[left or 'none'] = {}
    for g in check.TOOLS:
        ratios = [v['againstNoTool'][g] for t, v in tickets.items() if t != left and v['againstNoTool'][g] is not None]
        m, low, high = check.mean_ratio(ratios)
        out[left or 'none'][g] = {'tickets': len(ratios), 'ratio': m, 'low': low, 'high': high, 'verdict': check.verdict(low, high)}
    print(f"without {left or 'none':15}" + '  '.join(f"{g} {check.percent(v['ratio'])} ({check.percent(v['low'])} to {check.percent(v['high'])}) {v['verdict']}" for g, v in out[left or 'none'].items()))
if '--json' in sys.argv: json.dump(out, open(sys.argv[sys.argv.index('--json') + 1], 'w'), indent=1)
