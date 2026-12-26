"""A second, independent calculation of the main numbers of the short series (section 14 of PLAN-ZONES.md).
Written without a look at the script that makes the report: both must come to the same numbers.

usage: python3 -I check-numbers.py --home <folder with runs/ and tokens.jsonl> --round N --closed TypeScript[,Rust,...] [--without z4-aerospace] [--scores <folder>] [--json <file>] [--as-right ddadef,f4980e]
       python3 -I check-numbers.py --test        invented numbers only
--closed names the languages whose runs are all done and scored. Tickets of other languages are not opened.

Price: total_cost_usd of the last result event in the raw events.jsonl of the first run with status "done". It has to equal costUsd in result.json.
Per ticket: price with the tool / price without a tool. Over the tickets: the geometric mean, and a 95 % range by Student's t on the logarithms.
A run that ran out of time is not fully correct and has no price. On Sonnet that comparison then gets no conclusion on price; if it was the run
without a tool, all three do. The numbers of the other tickets stay as an observation.
Serena on VS Code without a finished run after three spoiled attempts (memory): the ticket leaves Serena's comparison, is named, and the conclusion rests on the others,
also if the run without a tool was out of time on that ticket.
Correct answers are compared on the same tickets; a difference of less than three has no conclusion, and a missing
score makes the comparison incomplete. A language that is not closed, or a ticket named with --without (its key is not proved), leaves everything and is named. Nothing is dropped in silence.
--as-right makes the second count for a disputed check: answers whose token starts so count as fully correct. The conclusion stays with the count by the key.
"""
import argparse, json, math, os, re, sys, tempfile

SERIES = {'TypeScript': ['z3-backstage', 'z3-vscode', 'z5-ghostfolio'], 'Rust': ['z4-bottom', 'z5-lapce', 'z6-bottom'],
          'Swift': ['z1-aerospace', 'z2-aerospace', 'z4-aerospace'], 'Python': ['z1-picard', 'z2-picard', 'z6-mealie']}
ALSO = {'z3-backstage', 'z5-lapce', 'z2-aerospace', 'z6-mealie'}  # on Opus and Haiku as well
MODELS, TOOLS, NAMES = ('sonnet', 'haiku', 'opus'), 'BCD', {'A': 'no tool', 'B': 'lsp-nav', 'C': 'Serena', 'D': 'LSP tool'}
MAIN = 'sonnet'
SERVER_GONE = 'the server ended during the run'
ZONES = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def t_tail(t, df):
    """P(T > t) for t >= 0, by Simpson's rule over the angle: with t = sqrt(df) * tan(a) the density is a power of the cosine."""
    c = math.exp(math.lgamma((df + 1) / 2) - math.lgamma(df / 2)) / math.sqrt(math.pi)
    a, b, n = math.atan(t / math.sqrt(df)), math.pi / 2, 2000
    h = (b - a) / n
    f = lambda x: max(math.cos(x), 0.0) ** (df - 1)
    return c * h / 3 * (f(a) + f(b) + sum((4 if i % 2 else 2) * f(a + i * h) for i in range(1, n)))


def t_quantile(df, tail=.025):
    low, high = 0.0, 1000.0
    for _ in range(100):
        middle = (low + high) / 2
        low, high = (middle, high) if t_tail(middle, df) > tail else (low, middle)
    return (low + high) / 2


def mean_ratio(ratios):
    """(geometric mean, low, high); no range for fewer than two tickets."""
    logs = [math.log(r) for r in ratios]
    n = len(logs)
    if not n: return None
    m = sum(logs) / n
    if n < 2: return math.exp(m), None, None
    half = t_quantile(n - 1) * math.sqrt(sum((x - m) ** 2 for x in logs) / (n - 1) / n)
    return math.exp(m), math.exp(m - half), math.exp(m + half)


def verdict(low, high):
    if low is None: return 'too few tickets'
    return 'helps' if high < 1 else 'hurts' if low > 1 else 'no difference seen'


def out_of_memory(unit, group):
    """The reasons of three or more spoiled attempts of Serena on VS Code, or nothing."""
    if group != 'C' or not unit.endswith('-vscode'): return None
    reasons, n = [], 1
    while os.path.isdir(folder := os.path.join(unit, f'{group}.{n}')):
        path = os.path.join(folder, 'result.json')
        result = json.load(open(path)) if os.path.exists(path) else {'status': 'spoiled', 'reason': 'interrupted'}
        if result['status'] == 'spoiled': reasons.append(result.get('reason') or 'no reason')
        n += 1
    return reasons if len(reasons) >= 3 else None


def first_done(unit, group):
    n = 1
    while os.path.isdir(folder := os.path.join(unit, f'{group}.{n}')):
        path = os.path.join(folder, 'result.json')
        if os.path.exists(path):
            result = json.load(open(path))
            if result['status'] == 'done': return n, folder, result
        n += 1
    return None


def price(folder, result, faults, label):
    raw = None
    with open(os.path.join(folder, 'events.jsonl'), encoding='utf-8') as lines:
        for line in lines:
            if '"total_cost_usd"' not in line: continue
            event = json.loads(line)
            if event.get('type') == 'result': raw = event['total_cost_usd']
    said = result.get('costUsd')
    if (raw is None) != (said is None) or raw is not None and abs(raw - said) > 1e-9: faults.append(f'{label}: price {said} in result.json, {raw} in the raw run')
    return raw


def used_tool(folder, group):
    """Was the group's tool asked or used on the project itself? Manuals, help and status do not count (rule of 26 December)."""
    with open(os.path.join(folder, 'events.jsonl'), encoding='utf-8') as lines:
        for line in lines:
            if '"tool_use"' not in line: continue
            event = json.loads(line)
            if event.get('type') != 'assistant': continue
            for c in event['message']['content']:
                if c.get('type') != 'tool_use': continue
                if group == 'B' and c['name'] == 'Bash' and re.search(r'lsp-nav[ \t]+(def|refs|impls|hover|outline|check)\b', c['input'].get('command', '')): return True
                if group == 'C' and c['name'].startswith('mcp__serena__') and re.search(r'\bs\.(?!info\b)\w+', c['input'].get('code', '')): return True
                if group == 'D' and c['name'] == 'LSP': return True
    return False


def compute(home, scores, about, round_, closed, without=(), as_right=()):
    faults, prices, right, late, gone, counted, used = [], {}, {}, set(), {}, {}, {}
    tokens = {}
    with open(os.path.join(home, 'tokens.jsonl'), encoding='utf-8') as lines:
        for line in filter(str.strip, lines):
            t = json.loads(line)
            tokens.setdefault(t['run'], []).append(t['token'])
    tickets = [t for language in closed for t in SERIES[language] if t not in without]
    for ticket in tickets:
        for model in MODELS:
            if model != MAIN and ticket not in ALSO: continue
            for group in 'A' + TOOLS:
                label = f'{model}/round-{round_}/{ticket}/{group}'
                unit = os.path.join(home, 'runs', model, f'round-{round_}', ticket)
                found = first_done(unit, group)
                if not found and (why := out_of_memory(unit, group)):
                    gone[model, ticket, group] = why
                    if any(x != SERVER_GONE for x in why): faults.append(f"{label}: is it really memory? {'; '.join(why)}")
                    continue
                if not found: faults.append(f'{label}: no finished run'); continue
                n, folder, result = found
                if (result['id'], result['group'], result['model']) != (ticket, group, model): faults.append(f'{label}: the record names another run')
                cost = price(folder, result, faults, label)
                if group != 'A': used[model, ticket, group] = used_tool(folder, group)
                if result.get('timedOut'): late.add((model, ticket, group)); right[model, ticket, group] = False; continue
                if cost: prices[model, ticket, group] = cost
                else: faults.append(f'{label}: no price')
                known = [t for t in tokens.get(f'{label}.{n}', []) if os.path.exists(os.path.join(scores, f'{t}.json'))]
                if len(known) != 1: faults.append(f'{label}: {len(known)} scores'); continue
                score = json.load(open(os.path.join(scores, f'{known[0]}.json')))
                if score['ticket'] != ticket: faults.append(f"{label}: the score is for {score['ticket']}"); continue
                named = [x for x in as_right if known[0].startswith(x)]
                if named: counted[named[0]] = {'run': f'{label}.{n}', 'byTheKey': bool(score['fullyCorrect'])}
                right[model, ticket, group] = bool(score['fullyCorrect']) or bool(named)
    faults += [f'{x}: named with --as-right, but no counted run has this score' for x in as_right if x not in counted]
    out ={'round': round_, 'closed': closed, 'faults': faults, 'models': {}}
    out['asRight'] = counted
    out['runs'] = {m: sum(k[0] == m for k in right) for m in MODELS}
    out['notClosed'], out['without'] = [x for x in SERIES if x not in closed], list(without)
    meta = {t: json.load(open(os.path.join(about, f'{t}.json'))) for t in tickets}
    for model in MODELS:
        mine = [t for t in tickets if model == MAIN or t in ALSO]
        block = {'tickets': {}, 'price': {}, 'fullyCorrect': {}, 'usedTool': {g: {'yes': [t for t in mine if used.get((model, t, g))], 'no': [t for t in mine if used.get((model, t, g)) is False]} for g in TOOLS}}
        for t in mine:
            base = prices.get((model, t, 'A'))
            block['tickets'][t] = {'usd': {g: prices.get((model, t, g)) for g in 'A' + TOOLS}, 'againstNoTool': {g: prices[model, t, g] / base if base and (model, t, g) in prices else None for g in TOOLS}, 'fullyCorrect': {g: right.get((model, t, g)) for g in 'A' + TOOLS}}
        ratios = lambda g, some: {t: r for t in some if (r := block['tickets'][t]['againstNoTool'][g]) is not None}
        for g in TOOLS:
            r = ratios(g, mine)
            m = mean_ratio(list(r.values()))
            block['price'][g] = {'tickets': len(r), 'leftOut': [t for t in mine if t not in r]} | ({'ratio': m[0], 'low': m[1], 'high': m[2]} if m else {'ratio': None, 'low': None, 'high': None})
            # Only the main model has a conclusion; the others are observations.
            slow = [f'{t} {x}' for t in mine for x in ('A', g) if (model, t, x) in late and (model, t, g) not in gone]
            memory = [t for t in mine if (model, t, g) in gone]
            block['price'][g] |= {'outOfTime': slow, 'outOfMemory': memory}
            if model == MAIN:
                open_ = [t for t in block['price'][g]['leftOut'] if t not in memory]
                block['price'][g]['verdict'] = 'no conclusion on price' if slow else 'incomplete, see the faults' if open_ else verdict(m[1], m[2]) if m else 'too few tickets'
        for g in 'A' + TOOLS:
            answers = [right[model, t, g] for t in mine if (model, t, g) in right]
            block['fullyCorrect'][g] = {'right': sum(answers), 'of': len(answers)}
            if g != 'A':
                both = [t for t in mine if (model, t, g) in right and (model, t, 'A') in right]
                more = sum(right[model, t, g] - right[model, t, 'A'] for t in both)
                lost = [t for t in mine if t not in both and (model, t, g) not in gone]  # no score, for whatever reason
                block['fullyCorrect'][g] |= {'moreThanNoTool': more, 'onTickets': len(both)} | ({'verdict': 'incomplete' if lost else 'no conclusion' if abs(more) < 3 else 'more correct' if more > 0 else 'fewer correct'} if model == MAIN else {})
        if model == MAIN:
            block['observations'] = {}
            for field in ('zone', 'language', 'level'):
                for value in sorted({str(meta[t][field]) for t in mine}):
                    some = [t for t in mine if str(meta[t][field]) == value]
                    block['observations'][f'{field} {value}'] = {g: {'tickets': len(r), 'ratio': m[0] if (m := mean_ratio(list(r.values()))) else None} for g in TOOLS for r in [ratios(g, some)]} | {'fullyCorrect': {g: sum(right.get((model, t, g), False) for t in some) for g in 'A' + TOOLS}, 'of': len(some)}
        out['models'][model] = block
    return out


percent = lambda r: '    –' if r is None else f'{(r - 1) * 100:+.1f} %'


def show(out):
    print(f"round {out['round']}, closed: {', '.join(out['closed'])}" + (f"; NOT closed and left out: {', '.join(out['notClosed'])}" if out['notClosed'] else '') + (f"; left out by name: {', '.join(out['without'])}" if out['without'] else ''))
    print(f"runs counted: {sum(out['runs'].values())} (" + ', '.join(f'{m} {n}' for m, n in out['runs'].items()) + ')')
    for x, v in out['asRight'].items(): print(f"SECOND COUNT, not the one by the key: {x} ({v['run']}) counted as fully correct, by the key it is {'right' if v['byTheKey'] else 'wrong'}")
    for model, b in out['models'].items():
        print(f"\n== {model}: {len(b['tickets'])} tickets{'' if model == MAIN else ' (observation only)'}")
        for t, v in b['tickets'].items():
            print(f"{t:16}" + ''.join(f"  {g} {'–' if v['usd'][g] is None else format(v['usd'][g], '.4f')} {'?' if v['fullyCorrect'][g] is None else 'right' if v['fullyCorrect'][g] else 'wrong'}{'' if g == 'A' else ' ' + percent(v['againstNoTool'][g])}" for g in 'A' + TOOLS))
        for g, v in b['price'].items():
            print(f"price {NAMES[g]:9} {percent(v['ratio'])}, 95 % range {percent(v['low'])} to {percent(v['high'])}, {v['tickets']} tickets" + (f": {v['verdict']}" if 'verdict' in v else '') + (f"; left out: {', '.join(v['leftOut'])}" if v['leftOut'] else '') + (f"; out of time: {', '.join(v['outOfTime'])}" if v['outOfTime'] else '') + (f"; out of memory: {', '.join(v['outOfMemory'])}" if v['outOfMemory'] else ''))
        print('fully correct: ' + ', '.join(f"{NAMES[g]} {v['right']} of {v['of']}{f" ({v['moreThanNoTool']:+d}{', ' + v['verdict'] if 'verdict' in v else ''})" if g != 'A' else ''}" for g, v in b['fullyCorrect'].items()))
        print('tool used on the project: ' + '; '.join(f"{NAMES[g]} {len(v['yes'])} of {len(v['yes']) + len(v['no'])}{', not on ' + ', '.join(v['no']) if v['no'] else ''}" for g, v in b['usedTool'].items()))
        for name, v in b.get('observations', {}).items(): print(f"   {name:20} " + ', '.join(f"{g} {percent(v[g]['ratio'])}" for g in TOOLS) + f" | right {v['fullyCorrect']} of {v['of']}")
    print('\n' + ('\n'.join(['FAULTS:', *out['faults']]) if out['faults'] else 'no faults'))


def test():
    near = lambda a, b, e=1e-4: abs(a - b) < e or sys.exit(f'TEST FAILED: {a} is not {b}')
    for df, value in ((1, 12.7062), (2, 4.30265), (3, 3.18245), (10, 2.22814), (11, 2.20099), (30, 2.04227)): near(t_quantile(df), value)  # printed tables
    with tempfile.TemporaryDirectory() as tmp:
        for group, name, given, answer in (('B', 'Bash', {'command': 'cat a; lsp-nav refs X.y'}, True), ('B', 'Bash', {'command': 'lsp-nav --help; lsp-nav status'}, False), ('B', 'Bash', {'command': 'which lsp-nav\ncheck'}, False),
                                           ('C', 'mcp__serena__serena_repl', {'code': 's.info("lsp.find_symbol")'}, False), ('C', 'mcp__serena__initial_instructions', {}, False), ('C', 'mcp__serena__serena_repl', {'code': '[s.info("lsp"), s.lsp.find_symbol("X")]'}, True),
                                           ('D', 'LSP', {'operation': 'findReferences'}, True), ('D', 'Bash', {'command': 'lsp-nav refs X'}, False)):
            with open(os.path.join(tmp, 'events.jsonl'), 'w') as f: f.write(json.dumps({'type': 'assistant', 'message': {'content': [{'type': 'text', 'text': 'x'}, {'type': 'tool_use', 'name': name, 'input': given}]}}) + '\n')
            assert used_tool(tmp, group) is answer, (group, given)
        home, scores, about = (os.path.join(tmp, x) for x in ('home', 'scores', 'about'))
        for d in (home, scores, about): os.makedirs(d)
        everything = [t for v in SERIES.values() for t in v]
        for language, ids in SERIES.items():
            for t in ids: json.dump({'zone': int(t[1]), 'language': language, 'level': 'easy' if t in ids[:1] else 'hard'}, open(os.path.join(about, f'{t}.json'), 'w'))
        lines = []

        def run(model, ticket, group, n, usd, right=True, status='done', raw=None, timed=False):
            folder = os.path.join(home, 'runs', model, 'round-7', ticket, f'{group}.{n}'); os.makedirs(folder)
            json.dump({'status': status, 'id': ticket, 'group': group, 'model': model, 'timedOut': timed, **({} if usd is None else {'costUsd': usd})}, open(os.path.join(folder, 'result.json'), 'w'))
            with open(os.path.join(folder, 'events.jsonl'), 'w') as f:
                f.write('{"type": "assistant", "text": "total_cost_usd"}\n')
                if usd is not None: f.write(json.dumps({'type': 'result', 'total_cost_usd': usd if raw is None else raw}) + '\n')
            if status == 'done':
                token = f'{len(lines):04x}'; lines.append({'token': token, 'run': f'{model}/round-7/{ticket}/{group}.{n}', 'model': model, 'group': group})
                json.dump({'ticket': ticket, 'fullyCorrect': right}, open(os.path.join(scores, f'{token}.json'), 'w'))

        # Sonnet: B costs half or double in turn, C always 20 % less, D 10 or 30 % more. Nothing is right in C on the last ticket.
        for i, t in enumerate(everything):
            run('sonnet', t, 'A', 1, .10)
            run('sonnet', t, 'B', 1, 9.99, status='spoiled'); run('sonnet', t, 'B', 2, .05 if i % 2 else .20)  # a spoiled run never counts
            run('sonnet', t, 'C', 1, .08, right=i < 11)
            run('sonnet', t, 'D', 1, .11 if i % 2 else .13, right=i % 3 > 0)
            if t in ALSO:
                for g in 'ABCD': run('haiku', t, g, 1, .02 if g == 'A' else .01); run('opus', t, g, 1, .5 if g == 'A' else 1.0, right=g == 'A')
        write = lambda: open(os.path.join(home, 'tokens.jsonl'), 'w').write(''.join(json.dumps(x) + '\n' for x in lines))
        write()
        out = compute(home, scores, about, 7, list(SERIES))
        s = out['models']['sonnet']
        assert not out['faults'], out['faults']
        near(s['price']['B']['ratio'], 1); near(s['price']['B']['low'], .63129); near(s['price']['B']['high'], 1.58406)  # by hand: exp(2.20099 * ln 2 / sqrt 11)
        near(s['price']['C']['ratio'], .8); near(s['price']['C']['high'], .8)
        near(s['price']['D']['ratio'], math.sqrt(1.1 * 1.3))
        assert [s['price'][g]['verdict'] for g in TOOLS] == ['no difference seen', 'helps', 'hurts']
        assert [s['fullyCorrect'][g]['right'] for g in 'ABCD'] == [12, 12, 11, 8]
        near(out['models']['haiku']['price']['B']['ratio'], .5); near(out['models']['opus']['price']['D']['ratio'], 2)
        assert 'verdict' not in out['models']['opus']['price']['B'] and out['models']['opus']['fullyCorrect']['B'] == {'right': 0, 'of': 4, 'moreThanNoTool': -4, 'onTickets': 4}
        assert s['observations']['language Rust']['B']['tickets'] == 3 and s['observations']['zone 1']['of'] == 2
        # the second count: the wrong answer of C becomes right, prices stay; a name that fits nothing is a fault
        token = next(x['token'] for x in lines if x['run'] == 'sonnet/round-7/z6-mealie/C.1')
        second = compute(home, scores, about, 7, list(SERIES), as_right=[token]); assert not second['faults'] and not second['asRight'][token]['byTheKey']
        assert second['models']['sonnet']['fullyCorrect']['C']['right'] == 12 and second['models']['sonnet']['price'] == s['price'] and s['fullyCorrect']['C']['right'] == 11
        assert len(compute(home, scores, about, 7, list(SERIES), as_right=['nothing'])['faults']) == 1
        # one language closed: the others are not opened
        part = compute(home, scores, about, 7, ['Rust']); assert len(part['models']['sonnet']['tickets']) == 3 and part['models']['haiku']['price']['B']['low'] is None
        assert [s['fullyCorrect'][g]['verdict'] for g in TOOLS] == ['no conclusion', 'no conclusion', 'fewer correct']
        put = lambda place, value: json.dump(value, open(os.path.join(home, 'runs/sonnet/round-7', place, 'result.json'), 'w'))
        import shutil
        # the plan of 26 December: all languages without two Swift tickets, 10 tickets, 64 runs, t = 2.262; runs of another round enter nothing
        shutil.copytree(os.path.join(home, 'runs/sonnet/round-7/z2-aerospace'), os.path.join(home, 'runs/sonnet/round-11/z2-aerospace')); shutil.rmtree(os.path.join(home, 'runs/sonnet/round-7/z2-aerospace'))
        c = compute(home, scores, about, 7, list(SERIES), ['z2-aerospace', 'z4-aerospace']); near(t_quantile(9), 2.26216)
        assert not c['faults'] and c['runs'] == {'sonnet': 40, 'haiku': 12, 'opus': 12} and c['models']['sonnet']['price']['C']['tickets'] == 10, (c['faults'], c['runs'])
        assert c['models']['sonnet']['observations']['language Swift']['B']['tickets'] == 1 and list(c['models']['opus']['tickets']) == ['z3-backstage', 'z5-lapce', 'z6-mealie']
        b = c['models']['sonnet']['price']['B']; x = [math.log(v['againstNoTool']['B']) for v in c['models']['sonnet']['tickets'].values()]; m = sum(x) / 10
        near(b['high'], math.exp(m + 2.26216 * math.sqrt(sum((v - m) ** 2 for v in x) / 9 / 10)))
        assert len(compute(home, scores, about, 7, list(SERIES), ['z4-aerospace'])['faults']) == 4  # forgotten: named, not swallowed
        shutil.move(os.path.join(home, 'runs/sonnet/round-11/z2-aerospace'), os.path.join(home, 'runs/sonnet/round-7/z2-aerospace'))
        # Serena stopped three times on VS Code: the ticket leaves C, its conclusion rests on 11
        shutil.rmtree(os.path.join(home, 'runs/sonnet/round-7/z3-vscode/C.1'))
        for n in (1, 2, 3): run('sonnet', 'z3-vscode', 'C', n, None, status='spoiled'); put(f'z3-vscode/C.{n}', {'status': 'spoiled', 'reason': SERVER_GONE})
        out = compute(home, scores, about, 7, list(SERIES)); c = out['models']['sonnet']
        assert not out['faults'], out['faults']
        assert c['fullyCorrect']['C']['onTickets'] == 11 and c['fullyCorrect']['C']['verdict'] == 'no conclusion'
        assert c['price']['C']['tickets'] == 11 and c['price']['C']['verdict'] == 'helps' and c['price']['C']['outOfMemory'] == ['z3-vscode'] and c['fullyCorrect']['C']['of'] == 11
        put('z3-vscode/C.2', {'status': 'spoiled', 'reason': 'something else'}); assert len(compute(home, scores, about, 7, list(SERIES))['faults']) == 1
        put('z3-vscode/C.2', {'status': 'spoiled', 'reason': SERVER_GONE})
        # both on the same ticket: it only leaves Serena's comparison; the other two tools lose their conclusion
        base = os.path.join(home, 'runs/sonnet/round-7/z3-vscode/A.1'); old = {n: open(os.path.join(base, n)).read() for n in ('result.json', 'events.jsonl')}
        put('z3-vscode/A.1', {'status': 'done', 'id': 'z3-vscode', 'group': 'A', 'model': 'sonnet', 'timedOut': True}); open(os.path.join(base, 'events.jsonl'), 'w').write('')
        out = compute(home, scores, about, 7, list(SERIES)); c = out['models']['sonnet']['price']
        assert not out['faults'] and [c[g]['verdict'] for g in TOOLS] == ['no conclusion on price', 'helps', 'no conclusion on price'], (out['faults'], c)
        assert c['C']['tickets'] == 11 and c['C']['outOfTime'] == [] and c['C']['outOfMemory'] == ['z3-vscode']
        for n, text in old.items(): open(os.path.join(base, n), 'w').write(text)
        # out of time with a tool: only its comparison; without a tool: all three. The judge's opinion does not matter then.
        slow = {'status': 'done', 'id': 'z1-picard', 'model': 'sonnet', 'timedOut': True}
        put('z1-picard/D.1', slow | {'group': 'D'}); open(os.path.join(home, 'runs/sonnet/round-7/z1-picard/D.1/events.jsonl'), 'w').write('')
        out = compute(home, scores, about, 7, list(SERIES)); c = out['models']['sonnet']
        assert not out['faults'], out['faults']
        assert [c['price'][g]['verdict'] for g in TOOLS] == ['no difference seen', 'helps', 'no conclusion on price'] and c['price']['D']['tickets'] == 11 and c['price']['D']['ratio'] > 1.1
        assert c['tickets']['z1-picard']['fullyCorrect']['D'] is False and c['fullyCorrect']['D']['of'] == 12
        put('z1-picard/A.1', slow | {'group': 'A'}); open(os.path.join(home, 'runs/sonnet/round-7/z1-picard/A.1/events.jsonl'), 'w').write('')
        c = compute(home, scores, about, 7, list(SERIES))['models']['sonnet']
        assert {c['price'][g]['verdict'] for g in TOOLS} == {'no conclusion on price'} and c['fullyCorrect']['A']['right'] == 11
        # a price that was reported for a run out of time does not help it
        put('z1-picard/A.1', slow | {'group': 'A', 'costUsd': .1}); open(os.path.join(home, 'runs/sonnet/round-7/z1-picard/A.1/events.jsonl'), 'w').write('{"type": "result", "total_cost_usd": 0.1}')
        c = compute(home, scores, about, 7, list(SERIES))['models']['sonnet']; assert c['price']['B']['verdict'] == 'no conclusion on price' and c['price']['B']['tickets'] == 11
        # a ticket and a language left out: the range is that of the rest, with its own t
        c = compute(home, scores, about, 7, ['TypeScript', 'Rust', 'Swift'], ['z4-aerospace']); assert len(c['models']['sonnet']['tickets']) == 8 and c['notClosed'] == ['Python'] and c['without'] == ['z4-aerospace']
        x = [math.log(.5 if i % 2 else 2) for i in range(8)]; near(c['models']['sonnet']['price']['B']['high'], math.exp(2.36462 * math.sqrt(sum(v * v for v in x) / 7 / 8)))
        # mistakes in the data are named, never swallowed, and give no conclusion
        put('z2-picard/C.1', {'status': 'done', 'id': 'z2-picard', 'group': 'C', 'model': 'sonnet', 'costUsd': .5})
        put('z6-mealie/C.1', {'status': 'done', 'id': 'z6-mealie', 'group': 'C', 'model': 'sonnet'}); open(os.path.join(home, 'runs/sonnet/round-7/z6-mealie/C.1/events.jsonl'), 'w').write('')
        lines = [x for x in lines if x['run'] != 'sonnet/round-7/z2-picard/A.1']; write()
        put('z1-picard/A.1', {'status': 'done', 'id': 'z1-picard', 'group': 'A', 'model': 'sonnet', 'costUsd': .1}); open(os.path.join(home, 'runs/sonnet/round-7/z1-picard/A.1/events.jsonl'), 'w').write('{"type": "result", "total_cost_usd": 0.1}')
        out = compute(home, scores, about, 7, list(SERIES))
        assert {v['verdict'] for g, v in out['models']['sonnet']['fullyCorrect'].items() if g != 'A'} == {'incomplete'}
        assert len(out['faults']) == 3 and out['models']['sonnet']['price']['C']['verdict'] == 'incomplete, see the faults', out['faults']
        import contextlib, io
        with contextlib.redirect_stdout(io.StringIO()) as text: show(out)
        assert 'no conclusion on price' in text.getvalue() and 'FAULTS' in text.getvalue()
    print('all tests passed (invented numbers only)')


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--test', action='store_true'); p.add_argument('--round', type=int); p.add_argument('--closed'); p.add_argument('--json'); p.add_argument('--without', default=''); p.add_argument('--as-right', default='')
    p.add_argument('--home'); p.add_argument('--scores', default=os.path.join(ZONES, 'scoring/out'))
    a = p.parse_args()
    if a.test: test(); sys.exit()
    if a.round is None or not a.closed or not a.home: p.error('--home, --round and --closed are needed, or --test')
    closed = [x for x in a.closed.split(',') if x]
    if set(closed) - set(SERIES): p.error(f'languages are {", ".join(SERIES)}')
    without = [x for x in a.without.split(',') if x]
    if set(without) - {t for v in SERIES.values() for t in v}: p.error('--without names tickets of the series')
    result = compute(a.home, a.scores, os.path.join(ZONES, 'tasks'), a.round, closed, without, [x for x in a.as_right.split(',') if x])
    show(result)
    if a.json: json.dump(result, open(a.json, 'w'), indent=1)
    sys.exit(1 if result['faults'] else 0)
