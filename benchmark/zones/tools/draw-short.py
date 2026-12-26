"""Draws the short series: 12 of the 48 tickets for Sonnet, 4 of them also for Opus and Haiku.

Rules, fixed before the draw and before any counted run (PLAN-ZONES.md, section 14):
- pool: the key is proved, and the project is ready in all four groups or can be made ready without a big build.
  z4-aerospace is in the pool on condition that the judge proves its key before the freeze.
- three tickets per language, every zone exactly twice, VS Code at most once, at least six tickets medium or hard;
- Opus and Haiku: one ticket per language, four projects, four zones, zone 2 among them, at least one changes code.
Of all sets that fit, the one with the smallest sha256 of seed and ids is taken. The first draw counts.

usage: python3 draw-short.py [tickets.json]   without the file it reads the tickets themselves, as it did for the draw
"""
import collections, glob, hashlib, itertools, json, os, sys

SEED = 'zones-short-1'
READY = {'actual', 'backstage', 'ghostfolio', 'vscode', 'bottom', 'aerospace', 'picard', 'lapce', 'mealie'}
UNPROVED = {'z4-mealie', 'z4-homeassistant', 'z5-homeassistant', 'z4-swift-nio', 'z5-swift-build', 'z5-xcodegen', 'z3-swift-build'}
LANGUAGES = ('TypeScript', 'Rust', 'Swift', 'Python')
TASKS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tasks')
tickets = json.load(open(sys.argv[1])) if len(sys.argv) > 1 else [json.load(open(f)) for f in sorted(glob.glob(os.path.join(TASKS, 'z*.json')))]
pool = [t for t in tickets if t['repo'] in READY and t['id'] not in UNPROVED]
rank = lambda ts: hashlib.sha256('/'.join([SEED, *sorted(t['id'] for t in ts)]).encode()).hexdigest()

sets = []
threes = [list(itertools.combinations([t for t in pool if t['language'] == l], 3)) for l in LANGUAGES]
for parts in itertools.product(*threes):
    ts = [t for part in parts for t in part]
    if (set(collections.Counter(t['zone'] for t in ts).values()) == {2} and len({t['zone'] for t in ts}) == 6
            and sum(t['repo'] == 'vscode' for t in ts) <= 1 and sum(t['level'] != 'easy' for t in ts) >= 6):
        sets.append(ts)
series = min(sets, key=rank)
fours = [ts for ts in itertools.product(*[[t for t in series if t['language'] == l] for l in LANGUAGES])
         if len({t['repo'] for t in ts}) == 4 and len({t['zone'] for t in ts}) == 4 and any(t['zone'] == 2 for t in ts) and any(t['kind'] != 'places' for t in ts)]
few = {t['id'] for t in min(fours, key=rank)}
print(f'pool {len(pool)}, sets that fit {len(sets)}, sets of four {len(fours)}')
for t in series:
    print(f"{t['language']:11} {t['id']:16} zone {t['zone']} {t['kind']:7} {t['level']:7} {t['size']:7} {'Sonnet, Opus, Haiku' if t['id'] in few else 'Sonnet'}")
