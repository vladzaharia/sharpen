"""One turn of a trial or a watch: the readings of one league game, one line of counts for each network, and where the trial or the watch stands with it. Numbers only leave. The rules: rules.json, `beside`.

The order's one game holds the old network's reading in `files`, the new one's in `again` and, in a trial where the old one is not the floor, the floor's in `floor`. `beside` holds the `stage`, for each reading its network
(`net`, for the puck also `onnx`), its `made` and its `minutes`, in `earlier` the counts of the games before, as they were handed out, and in a watch `early` when the trial said yes before its last game.

A trial looks after the games named in `early` and after `films`. Early yes: every game higher, the mean gain at least that look's figure, no hard bar over its margin. Early no: it can no longer make it, or it is `lost` points behind.
The hard bars compare the games pooled, each with its margin from the spread between two networks that are about equal; before `films` games a watch and an early no go by `back.large` times the margin.

A value is missing (None) when its reading did not leave what it is counted from, or has nothing to count. In a trial a missing value never holds a bar. In a watch a game without its values is no evidence either way: it is
not among the films, and only "the file did not run" counts against it. A game whose old or floor reading ran another network than named compares nothing and is left out of both."""
import hashlib
import json

import rules

FOLDERS = {'old': 'folder', 'new': 'again', 'floor': 'floor'}
MAIN = {'numbers': 'sure_players', 'puck': 'seen'}  # What `mean`, `better` and `fall` are about.
KEPT = ('sure_players', 'off_roster', 'agree_where_sure')  # Of the frozen judge's line.


# ---- the bars -----------------------------------------------------------------

def mean(games, role, key):
    some = [g[role].get(key) for g in games]
    return sum(some) / len(some) if some and None not in some else None


def not_above(a, b, by=0): return a is not None and b is not None and a <= b + by + 1e-9


def fair(g): return all(g[role]['ran'] for role in g if role != 'new')


def hard(part, games, against='old', bars=rules.R['beside'], times=1):
    """The bars no gain makes up for, on the games pooled, each with its margin: {name: holds}."""
    b = bars[part]; old = lambda k: mean(games, against, k); new = lambda k: mean(games, 'new', k)
    if part == 'numbers':
        floor = None if old('agree_where_sure') is None else min(b['agree'], old('agree_where_sure'))
        return {'off the roster': not_above(new('off_roster'), old('off_roster'), times * b['offRoster']), 'agree where sure': not_above(floor, new('agree_where_sure'), times * b['agreeMargin'])}
    return {name: not_above(new(k), old(k), times * b[name]) for k, name in rules.WRONG.items()}


def whole_bars(part, games, bars):
    """What every game must show, and the hard bars on the games pooled."""
    held = {**hard(part, games, 'old', bars), 'fall': all(not_above(g['old'].get(MAIN[part]), g['new'].get(MAIN[part]), bars[part]['fall']) for g in games),
            'complete': all(q['complete'] for g in games for q in g.values()),
            'longer': None not in (mean(games, 'old', 'minutes'), mean(games, 'new', 'minutes')) and mean(games, 'new', 'minutes') <= bars['longer'] * mean(games, 'old', 'minutes'),
            'ran': all(g['new']['ran'] for g in games)}
    if games and all('floor' in g for g in games):
        held['floor mean'] = not_above(mean(games, 'floor', MAIN[part]), mean(games, 'new', MAIN[part]), bars[part]['mean'])
        held |= {f'floor {name}': ok for name, ok in hard(part, games, 'floor', bars).items()}
    return held


def trial(part, games, bars=rules.R['beside']):
    """('on', 'passed' or 'failed'; {bar: holds}). Judged on the first `films` games that compare, with an early yes and an early no at the games named in `early`."""
    games = [g for g in games if fair(g)]; b, key, films = bars[part], MAIN[part], bars['films']
    for n in range(2, min(len(games), films) + 1):  # Each look as it was taken: the first that decides holds.
        some = games[:n]; pairs = [(g['old'].get(key), g['new'].get(key)) for g in some]
        better = sum(None not in (o, q) and q > o for o, q in pairs); gain = None if any(None in p for p in pairs) else sum(q - o for o, q in pairs) / n
        held = whole_bars(part, some, bars)
        if n == films:
            held |= {'mean': gain is not None and gain >= -b['mean'] - 1e-9, 'better': better >= b['better']}
            return 'passed' if all(held.values()) else 'failed', held
        if str(n) not in bars['early']: continue
        if better == n and gain >= bars['early'][str(n)] - 1e-9 and all(held.values()): return 'passed', held
        # It cannot make it any more, or is so far behind that it will not.
        lost = {k: held[k] for k in ('fall', 'complete', 'ran')} | {'better': n - better <= films - b['better'], 'far behind': gain is None or gain > -bars['lost']}
        lost |= {f'{k} by far': ok for k, ok in hard(part, some, 'old', bars, bars['back']['large']).items()}
        if not all(lost.values()): return 'failed', lost
    return 'on', {}


def watch(part, games, bars=rules.R['beside'], early=False):
    """('on', 'held' or 'back'; {bar: holds}). `back` at once on a large breach or two lower games in a row, or after `films` games on their mean and the hard bars. `early`: the trial said yes before its last game."""
    games = [g for g in games if fair(g)]; back, key, row = bars['back'], MAIN[part], bars['back']['row']
    seen = [g for g in games if g['new']['ran'] and None not in (g['old'].get(key), g['new'].get(key))][:bars['films']]
    in_row = lambda some, bad: any(all(map(bad, some[i:i + row])) for i in range(len(some) - row + 1))
    held = {'ran': not in_row(games, lambda g: not g['new']['ran']), 'two lower': not in_row(seen, lambda g: g['old'][key] - g['new'][key] >= back['lower'] - 1e-9)}
    if early and len(seen) >= 2: held['early loss'] = sum(g['old'][key] - g['new'][key] for g in seen[:2]) / 2 < back['early'] - 1e-9
    end = len(seen) >= bars['films']
    for name in (hard(part, [], 'old', bars) if len(seen) >= 2 else {}):
        # A game that has nothing to count for this bar says nothing about it.
        k = {'off the roster': 'off_roster', 'agree where sure': 'agree_where_sure', **{n: f for f, n in rules.WRONG.items()}}[name]
        some = [g for g in seen if None not in (g['new'].get(k), g['old'].get(k))]
        held[name] = not some or hard(part, some, 'old', bars, 1 if end else back['large'])[name]
    if end: held['mean'] = not_above(mean(seen, 'old', key), mean(seen, 'new', key), bars[part]['mean'])
    return 'back' if not all(held.values()) else 'held' if end else 'on', held


# ---- the counts ---------------------------------------------------------------

def head_of(folder): return json.loads((folder / 'head.json').read_text()) if (folder / 'head.json').exists() else None


def numbers_counts(r, g, folders, heads):
    out = {}
    for role, folder in folders.items():
        done = heads[role] is not None and {'places', 'paths', 'shifts'} <= heads[role]['parts'].keys() and all((folder / n).exists() for n in r.of.NEED if n != 'crops.jsonl')
        line = r.of.sure_time(r, folder, g['dressed'], f"beside-{g['game']}-{role}") if done else {}
        out[role] = {'complete': done, **{k: line.get(k) for k in KEPT}}
        r.check()
    return out


def puck_counts(r, g, folders, heads, readings):
    """Each network on the same kept looks, those of the old one's reading: the figures of the exam."""
    lists = all((folders['old'] / n).exists() for n in r.of.NEED); nets = {role: r.onnx if role == 'old' else r.path(q['onnx']) for role, q in readings.items() if role == 'old' or q.get('onnx')}
    if wrong := [role for role, f in nets.items() if hashlib.sha256(f.read_bytes()).hexdigest() != readings[role]['net']]: raise r.Refused(f'not the network named: {wrong}')
    got = {}
    if lists:
        d = r.of.known(r, g); got = dict(zip(nets, r.of.told(r, r.of.tell, [(folders['old'], d, f) for f in nets.values()], [f"beside-{g['game']}-{role}" for role in nets])))
    return {role: {'complete': heads[role] is not None and 'puck' in heads[role]['parts'], 'seen': got.get(role, {}).get('seen_in_play'), **{k: got.get(role, {}).get(k) for k in rules.WRONG}} for role in folders}


def turn(r):
    b = r.order.get('beside') or {}; readings = b.get('readings') or {}; stages = ('trial', 'watch')
    if b.get('stage') not in stages or not {'old', 'new'} <= readings.keys() <= FOLDERS.keys() or len(r.games) != 1 or r.exam: raise r.Refused('a comparison is one game, the old and the new reading, in a trial or a watch')
    g, = r.games.values()
    folders = {role: r.folder(g, FOLDERS[role]) if g.get(FOLDERS[role]) else r.work / 'no-reading' for role in readings}; heads = {role: head_of(f) for role, f in folders.items()}
    if len({q.get('made') for q in readings.values()}) != 1 or not readings['old'].get('made') or len({json.dumps(h.get('versions'), sort_keys=True) for h in heads.values() if h}) > 1: raise r.Refused('the readings were not made by one program')
    part = rules.R['parts'][r.part]['weights']
    if len({json.dumps({k: v for k, v in (h.get('nets') or {}).items() if k != part}, sort_keys=True) for h in heads.values() if h}) > 1: raise r.Refused('the readings differ in another network')
    if r.part == 'numbers' and not g.get('dressed'): return r.say('unfit', f"Game {g['game']} has no official numbers: it compares nothing.")
    counts = numbers_counts(r, g, folders, heads) if r.part == 'numbers' else puck_counts(r, g, folders, heads, readings)
    for role, q in readings.items(): counts[role] |= {'minutes': q.get('minutes'), 'ran': bool(heads[role]) and (heads[role].get('nets') or {}).get(part) == q['net']}
    games = [*b.get('earlier', []), counts]
    verdict, bars = trial(r.part, games) if b['stage'] == 'trial' else watch(r.part, games, early=bool(b.get('early')))
    r.say('counted', f"Game {g['game']} is counted; the {b['stage']} stands at: {verdict}.", counts=counts, verdict=verdict, bars=bars)
