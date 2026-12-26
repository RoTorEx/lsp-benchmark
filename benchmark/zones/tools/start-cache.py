"""A check of the main numbers, not a verdict: what the price comparison looks like when no run profits from a prompt cache that an earlier run left behind.
The first request of a run may find the start of its prompt (system prompt, tools) in the cache of an earlier run and then pays the read rate for it instead of the write rate.
Whether that happens depends on what ran in the hour before, not on the tool.
usage: python3 -I start-cache.py <json from check-numbers.py> <folder with runs/> [--json <file>]
cold: every token that the first request read from the cache is priced as a one-hour write.   warm: every run finds the largest start seen for its model and group."""
import importlib.util, json, math, os, sys
spec = importlib.util.spec_from_file_location('check', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'check-numbers.py'))
check = importlib.util.module_from_spec(spec); spec.loader.exec_module(check)
RATE = {'sonnet': (4, .1), 'opus': (8, .2), 'haiku': (.2, .01)}  # USD for a million tokens: one-hour cache write, cache read
runs = os.path.join(sys.argv[2], 'runs')
data = json.load(open(sys.argv[1]))


def first_read(model, ticket, group):
    with open(f"{runs}/{model}/round-{data['round']}/{ticket}/{group}.1/events.jsonl", encoding='utf-8') as lines:
        for line in lines:
            event = json.loads(line)
            if event.get('type') == 'assistant': return event['message']['usage']['cache_read_input_tokens']


out = {}
for model, block in data['models'].items():
    tickets, gap = block['tickets'], (RATE[model][0] - RATE[model][1]) / 1e6
    read = {(t, g): first_read(model, t, g) for t in tickets for g in 'ABCD'}
    most = {g: max(read[t, g] for t in tickets) for g in 'ABCD'}
    usd = {'reported': {k: tickets[k[0]]['usd'][k[1]] for k in read}}
    usd['cold'] = {k: v + read[k] * gap for k, v in usd['reported'].items()}
    usd['warm'] = {k: v - (most[k[1]] - read[k]) * gap for k, v in usd['reported'].items()}
    print(f'\n== {model}: tokens of the first request found in the cache; saved USD')
    for t in tickets: print(f'{t:16}' + '  '.join(f"{g} {read[t, g]:5} ${read[t, g] * gap:.4f}" for g in 'ABCD'))
    out[model] = {'firstRead': {f'{t} {g}': n for (t, g), n in read.items()}}
    for way, price in usd.items():
        print(f'-- {way}')
        out[model][way] = {}
        for g in 'BCD':
            ratio = {t: price[t, g] / price[t, 'A'] for t in tickets}
            m, low, high = check.mean_ratio(list(ratio.values()))
            changes = [t for t in tickets if model == 'sonnet' and check.verdict(*check.mean_ratio([r for x, r in ratio.items() if x != t])[1:]) != check.verdict(low, high)]
            total = sum(price[t, g] for t in tickets) / sum(price[t, 'A'] for t in tickets)
            out[model][way][g] = {'ratio': m, 'low': low, 'high': high, 'tickets': ratio, 'bill': total, 'changesWithout': changes}
            print(f"{check.NAMES[g]:9} {check.percent(m)}, {check.percent(low)} to {check.percent(high)}" + (f': {check.verdict(low, high)}, changes without: {", ".join(changes) or "none"}' if model == 'sonnet' else '') + f'; all together {check.percent(total)} | ' + ' '.join(check.percent(r) for r in ratio.values()))
if '--json' in sys.argv: json.dump(out, open(sys.argv[sys.argv.index('--json') + 1], 'w'), indent=1)
