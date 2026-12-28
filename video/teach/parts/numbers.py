"""The number reader: taught on cuts whose number is known from the other looks of the same skater. The bars stand in rules.json."""
import collections, json, math, os, tarfile, time
from concurrent.futures import ThreadPoolExecutor

import cv2 as cv, numpy as np, torch, torch.nn as nn
from safetensors import safe_open
from safetensors.torch import load_file, save_file

import judge as J
import rules
from parts.pool import Pool
from parts.reader import Reader, Whole

FORM, AGAIN, WEIGHTS, ONNX = 1, True, 'numbers-reader.safetensors', 'numbers-reader.onnx'
NEED = ('head.json', 'numbers.json', 'crops.jsonl', 'solver.json', 'record')
#       share of league, hard among them, base rate, steps
RUNS = {'one': (.5, .5, 5e-5, 1500), 'two': (.7, .65, 1e-4, 1500)}
OPEN = {'drawn': .4, 'soccer': .2, 'nhl': .4}; BLANK = .15; BATCH, PIECE = 256, 64
SURE, SEEN, APART = .93, .2, .3  # The program's own.
EACH, NONES = 40, .25            # Most cuts of one stretch of a skater, and of blank backs beside them.
WORTH, DIFFERENT = 1000, 10      # Cuts and different numbers a game must bring.
KINDS = ('known', 'doubt', 'wrong', 'unread', 'none')
BARS = rules.bars('numbers')


# ---- cuts -----------------------------------------------------------------

def rows_of(folder):
    with (folder / 'crops.jsonl').open() as f: return [json.loads(line) for line in f]


def pieces(folder): return sorted([*folder.glob('crops*.tar'), *folder.glob('numbers-*.tar')])


def cuts(folder, rows, only):
    """(place in rows, the saved JPEG, how it lies in 128 x 112) of every whole cut asked for. One cut by the picture's edge is left out."""
    at = {rows[i]['path']: i for i in only}
    for piece in pieces(folder):
        with tarfile.open(piece, 'r:') as tar:
            for m in tar:
                i = at.get(m.name)
                if i is None or not m.isfile(): continue
                r = rows[i]; h, (w, t) = r['box'][1], r['size']
                if abs(w - .56 * h) > 2.5 or abs(t - .479 * h) > 2.5: continue
                # As the program lays the cut over the film: boxes are whole pixels, so what the saving rounded away is known.
                x, y, a, b = r['box'][0] / 2 - .28 * h, .066 * h, 128 / (.56 * h), 112 / (.479 * h)
                yield i, tar.extractfile(m).read(), (a, 0, -(x - round(x)) * a, 0, b, -(y - round(y)) * b)


def lay(data, move):
    im = cv.imdecode(np.frombuffer(data, np.uint8), cv.IMREAD_COLOR)
    return cv.warpAffine(im, np.array(move, np.float32).reshape(2, 3), (128, 112), flags=cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE)


class Pictures:
    """Many small pictures in one plain array of bytes: <name>.npy, where each begins <name>-at.npy, its label <name>-y.npy."""
    def __init__(s, folder, name): s.data, s.at, s.y = (np.load(folder / f'{name}{k}.npy', allow_pickle=False, mmap_mode='r' if not k else None) for k in ('', '-at', '-y'))
    def __len__(s): return len(s.y)
    def bytes(s, i): return s.data[s.at[i]:s.at[i + 1]]
    @staticmethod
    def save(folder, name, some, y): np.save(folder / f'{name}.npy', np.frombuffer(b''.join(some), np.uint8)); np.save(folder / f'{name}-at.npy', np.cumsum([0, *map(len, some)])); np.save(folder / f'{name}-y.npy', np.asarray(y, np.int64))


# ---- the network's answers --------------------------------------------------

def device(r): return 'mps' if r.chip else 'cpu'
def reader(r, file, shift=0.): m = Reader(); m.load_state_dict(load_file(str(file))); return Whole(m, shift).to(device(r)).eval()


def says(r, net, ims):
    with torch.inference_mode(): return net(torch.from_numpy(np.stack(ims).transpose(0, 3, 1, 2).copy()).to(device(r)).float()).cpu().numpy()


def chances(r, folder, rows, only, net, name, short=False):
    """rows x 101 chances of this network for the cuts asked for, or in short its number (-1: none read) and certainty. Below that: no whole cut, or not asked. Kept as it grows."""
    f = r.work / 'chance' / f'{name}.npz'; f.parent.mkdir(exist_ok=True); none = -2 if short else -1; out = np.full((len(rows), 2 if short else 101), none, np.float32); left = set(only)
    if f.exists():
        with np.load(f, allow_pickle=False) as z: out[z['i']] = z['c']; left -= set(z['seen'].tolist())
    seen = sorted(set(only) - left); saved = time.time(); ids, ims, whole = [], [], len(set(only))
    def keep():
        i = np.flatnonzero(out[:, 0] > none); half = f.with_suffix('.tmp')
        with open(half, 'wb') as h: np.savez(h, i=i, c=out[i], seen=np.array(seen, np.int64))
        os.replace(half, f)
    def go():
        if ids: c = says(r, net, ims); out[ids] = np.stack(certainty(c), 1) if short else c; seen.extend(ids); ids.clear(); ims.clear()
    if left:
        try:
            for i, data, move in cuts(folder, rows, left):
                ids.append(i); ims.append(lay(data, move))
                if len(ids) == 256: go(); r.check(); r.step('Reading cuts.', len(seen), whole)
                if time.time() - saved > 60: keep(); saved = time.time()
            go(); seen = sorted(set(only)); keep()
        except BaseException: keep(); raise
    return out


def certainty(c):
    """(number or -1, certainty) of each row, as the program says it."""
    n = c[:, :100].argmax(1); p = np.minimum(c[np.arange(len(n)), n], .999); ok = p >= SEEN; p = np.clip(p, 1e-6, .999)
    return np.where(ok, n, -1), np.where(ok, 1 / (1 + np.exp(.481 - .808 * np.log(p / (1 - p)) + 1.056 * (n < 10))), 0)


# ---- who a cut is -----------------------------------------------------------

def solved(folder):
    """What the solver was given: plain JSON."""
    d = json.loads((folder / 'solver.json').read_text())
    return {'looks': [(t, spots) for t, spots in d['looks']], 'reads': {int(p): [tuple(q) for q in some] for p, some in d['reads'].items()}}


def record(folder):
    """What the stored record says: stretch -> path, path -> side, and its own sure number at a moment."""
    from vision.record import carry as K, form as T
    head = json.loads((folder / 'head.json').read_text()); p = head['parts'].get('shifts')
    if not p: return None
    shifts = [s for k in range(p['files']) for s in T.unpack('shifts', (folder / 'record' / T.record_file('shifts', p['make'], k, p['files'])).read_bytes(), head)]
    told = K.carry(None, shifts, [K.NumberRow(*q) for q in json.loads((folder / 'numbers.json').read_text())]); at = collections.defaultdict(list)
    for path, reads in solved(folder)['reads'].items():
        for t, n, c in reads: at[round(t, 1), n].append((c, path))
    side = {part[0]: s['side'] for s in shifts for part in s['parts']}
    def path(rows):
        c = collections.Counter(p for q in rows if q['why'] is None for v, p in at[round(q['second'], 1), q['number']] if abs(v - q['sure']) < 2e-3)
        return c.most_common(1)[0][0] if c else None
    def number(path, t):
        s = told.at(path, t) if path is not None else None
        return s.number if s and s.number is not None and s.sure is not None and s.sure >= K.HIM else None
    return path, side.get, number


def looks(rows, line=SURE):
    """Sure answers of a stretch, those within 0.3 s counted once: [(second, number)]."""
    out = []
    for q in rows:
        if q['why'] is None and q['sure'] >= line:
            if out and q['second'] - out[-1][0] < APART - 1e-6:
                if q['sure'] > out[-1][2]: out[-1] = (out[-1][0], q['number'], q['sure'])
            else: out.append((q['second'], q['number'], q['sure']))
    return [(t, n) for t, n, _ in out]


def agreed(rows):
    """(number, its sure seconds) of one whole stretch, or None."""
    seen = looks(rows)
    if seen:
        n, k = collections.Counter(v for _, v in seen).most_common(1)[0]; when = [t for t, v in seen if v == n]
        return (n, when) if k >= 3 and when[-1] - when[0] >= 1 and len(seen) - k <= .1 * len(seen) and (n >= 10 or k >= 6) else None
    # A lone digit is hardly ever above the line. Six half-sure looks, and no two-digit number was ever half said.
    half = looks([q for q in rows if q['why'] is None and q['number'] < 10], .8); said = {q['number'] for q in rows if q['why'] is None and q['sure'] >= .5}
    if len(half) < 6 or len({v for _, v in half}) != 1: return None
    d = half[0][1]; when = [t for t, _ in half]
    return None if when[-1] - when[0] < 1 or any(n != d for n in said) else (d, when)


def known(folder, rows, dressed):
    """Every stretch with a number to be trusted: {stretch: (number, sure seconds, side)}, all stretches, and why the others are not."""
    by = collections.defaultdict(list); why = collections.Counter(); found = {}; rec = record(folder)
    for q in rows: by[q['tracklet']].append(q)
    for t, rs in by.items():
        rs.sort(key=lambda q: q['second']); got = agreed(rs)
        if got is None: why['not agreed'] += 1; continue
        path = rec[0](rs) if rec else None; side = rec[1](path) if rec else None; said = collections.Counter(rec[2](path, s) for s in got[1]) if rec else {}
        if any(n not in (None, got[0]) and k > .1 * len(got[1]) for n, k in said.items()): why['the record says another'] += 1; continue
        found[t] = (*got, side)
    if dressed:
        home, away = set(dressed['home']), set(dressed['away'])
        fit = lambda a, b: sum(len(w) * (n in {'a': a, 'b': b}.get(s, ())) for n, w, s in found.values())
        one, two = fit(home, away), fit(away, home); on = {'a': home, 'b': away} if one > two else {'a': away, 'b': home}
        if max(one, two) < 1.3 * min(one, two): on = {}  # Not clear which side is whose: either team.
        keep = {t for t, (n, _, s) in found.items() if n in on.get(s, home | away)}; name = 'not on the roster of its side'
    else:  # No official numbers: one counts when three stretches of the same side, a minute apart in all, agree on it.
        often = collections.defaultdict(list)
        for n, w, s in found.values(): often[n, s].append(w[0])
        keep = {t for t, (n, _, s) in found.items() if len(often[n, s]) >= 3 and max(often[n, s]) - min(often[n, s]) >= 60}; name = 'no roster, and seen too seldom'
    why[name] += len(found) - len(keep); return {t: v for t, v in found.items() if t in keep}, by, dict(why)


def between(t, when):
    """The same skater for certain: read surely before and after within 2 s, or right beside it."""
    return min(abs(t - w) for w in when) <= .5 or any(0 <= t - w <= 2 for w in when) and any(0 <= w - t <= 2 for w in when)


# ---- lessons ----------------------------------------------------------------

def kind(q, c, n, when):
    """What the cut teaches, or None. c: today's chances for it."""
    if c[0] < 0: return None
    if q['why'] == 'blank': return 'none' if c[100] >= .5 and min(abs(q['second'] - w) for w in when) > .5 else None
    if q['why'] is None and q['number'] == n: return 'known' if q['sure'] >= SURE else 'doubt' if between(q['second'], when) else None
    if q['why'] not in (None, 'unreadable', 'rested') or not between(q['second'], when): return None
    place = int((c[:100] > c[n]).sum())  # Something of the number must be there to be seen.
    if q['why'] is None: return 'wrong' if place < 5 and c[n] >= .01 else None
    return 'unread' if place < 3 and c[n] >= .01 else None


def lesson(r, g, to):
    folder = r.folder(g); rows = rows_of(folder); place = {q['path']: i for i, q in enumerate(rows)}; good, by, why = known(folder, rows, g.get('dressed')); r.check()
    c = chances(r, folder, rows, [place[q['path']] for t in good for q in by[t]], reader(r, r.weights), f"lesson-{g['game']}"); dice = np.random.default_rng(int(g['game'])); pick = []
    for t, (n, when, _) in good.items():
        some = collections.defaultdict(list)
        for q in by[t]:
            i = place[q['path']]
            if k := kind(q, c[i], n, when): some[k].append(i)
        for k in KINDS: dice.shuffle(some[k])
        hard = [(i, n, k, t) for k in ('wrong', 'unread', 'doubt') for i in some[k]]; hard = [hard[j] for j in dice.permutation(len(hard))[:EACH * 6 // 10]]
        pick += hard + [(i, n, 'known', t) for i in some['known'][:EACH - len(hard)]] + [(i, -1, 'none', t) for i in some['none'][:int(NONES * EACH)]]
    pick.sort(); got = {i: (data, move) for i, data, move in cuts(folder, rows, [p[0] for p in pick])}; names = sorted({p[3] for p in pick})
    Pictures.save(to, 'x', [got[p[0]][0] for p in pick], [-1 if p[1] < 0 else 100 + p[1] if p[1] < 10 else p[1] for p in pick])
    np.save(to / 'move.npy', np.array([got[p[0]][1] for p in pick], np.float32).reshape(-1, 6)); np.save(to / 'kind.npy', np.array([KINDS.index(p[2]) for p in pick], np.int64)); np.save(to / 'track.npy', np.array([names.index(p[3]) for p in pick], np.int64))
    (r.work / 'chance' / f"lesson-{g['game']}.npz").unlink(missing_ok=True); n = collections.Counter(p[1] for p in pick if p[1] >= 0)
    return {'worth': sum(n.values()) >= WORTH and len(n) >= DIFFERENT, 'cuts': len(pick), 'numbers': len(n), 'skaters': len(good), 'of': len(by), 'kinds': dict(collections.Counter(p[2] for p in pick)), 'left_out': why, 'roster': bool(g.get('dressed'))}


def enough(notes): return ''


def ready(r):
    if missing := [k for k in (*OPEN, 'exam') if not r.sets or not (r.sets / f'{k}-y.npy').exists()]: raise r.Refused(f'the open cuts are missing: {missing}')


class Lessons:
    """Numbered samples: the same place, the same sample, also after an interruption."""
    def __init__(s, r, folders, league, hard):
        s.league, s.hard, s.own = league, hard, []; s.open = {k: Pictures(r.sets, k) for k in OPEN}; tree = {k: collections.defaultdict(lambda: collections.defaultdict(list)) for k in ('known', 'hard', 'none')}
        for g, folder in enumerate(folders):
            p, move, kinds, track = Pictures(folder, 'x'), *(np.load(folder / f'{k}.npy', allow_pickle=False) for k in ('move', 'kind', 'track')); s.own.append((p, move))
            for i, (y, k, t) in enumerate(zip(p.y.tolist(), kinds.tolist(), track.tolist())): tree['known' if k == 0 else 'none' if k == 4 else 'hard'][y][g, t].append(i)
        # A number with four times the cuts comes twice as often: rare ones are not worn out, common ones do not rule.
        s.odds = {k: (list(v), np.sqrt([sum(map(len, q.values())) for q in v.values()])) for k, v in tree.items() if v}; s.tree = {k: {y: list(q.items()) for y, q in v.items()} for k, v in tree.items()}

    def __getitem__(s, k):
        d = np.random.default_rng((1, k)); own = d.random() < s.league
        if own:
            what = 'none' if d.random() < BLANK else 'hard' if d.random() < s.hard else 'known'; what = what if what in s.odds else 'known'
            ys, w = s.odds[what]; tracks = s.tree[what][ys[d.choice(len(ys), p=w / w.sum())]]; (g, _), some = tracks[d.integers(len(tracks))]; (p, move), i = s.own[g], some[d.integers(len(some))]; im = lay(p.bytes(i), move[i])
        else:
            p = s.open[list(OPEN)[d.choice(len(OPEN), p=list(OPEN.values()))]]; i = int(d.integers(len(p))); im = cv.imdecode(p.bytes(i), cv.IMREAD_COLOR)
            if im.shape[:2] != (112, 128): im = cv.resize(im, (128, 112), interpolation=cv.INTER_LINEAR)
        # League cuts are already small and soft: the same changes, milder. No mirror: digits would be wrong.
        soft = .5 if own else 1; M = cv.getRotationMatrix2D((64, 56), d.normal(0, 3), np.exp(d.normal(0, .05))); M[:, 2] += d.normal(0, 3, 2); im = cv.warpAffine(im, M, (128, 112), flags=cv.INTER_LINEAR, borderMode=cv.BORDER_REPLICATE)
        if d.random() < .5 * soft: q = d.uniform(.35 if own else .28, .8); im = cv.resize(cv.resize(im, None, fx=q, fy=q, interpolation=cv.INTER_AREA), (128, 112), interpolation=cv.INTER_LINEAR)
        if d.random() < .3 * soft: im = cv.GaussianBlur(im, (0, 0), d.uniform(.5, 2.2 * soft + .3))
        if d.random() < .5: im = cv.imdecode(cv.imencode('.jpg', im, [cv.IMWRITE_JPEG_QUALITY, int(d.integers(30 if own else 20, 90))])[1], 1)
        f = im.astype(np.float32); f = (f - 128) * d.uniform(.6, 1.2) + 128 + d.uniform(-30, 30); f *= (1 + d.uniform(-.2, .2, 3)).astype(np.float32)
        return np.clip(f, 0, 255).astype(np.uint8).transpose(2, 0, 1), int(p.y[i])


def teach(r, run, folders):
    """From today's weights, in steps of 256 cuts, 64 at once on the chip. Saved every minute and when it is stopped."""
    league, hard, base, steps = RUNS[run]; f = r.work / 'nets' / f'{run}.state.safetensors'; dv = device(r); at, saved = 0, time.time(); cv.setNumThreads(1)
    m = Reader(); m.load_state_dict(load_file(str(r.weights))); m.to(dv).train(); P = list(m.named_parameters()); avg = {n: p.detach().clone() for n, p in P}
    opt = torch.optim.AdamW([{'params': [p for _, p in P if p.ndim > 1], 'weight_decay': .01}, {'params': [p for _, p in P if p.ndim < 2], 'weight_decay': 0}], lr=base)
    if f.exists():
        with safe_open(str(f), 'pt') as z: at, old = int(z.metadata()['at']), {k: z.get_tensor(k) for k in z.keys()}
        with torch.no_grad(): [p.copy_(old[f'p.{n}']) for n, p in P]
        avg = {n: old[f'avg.{n}'].to(dv) for n, _ in P}
        for n, p in P: opt.state[p] = {'step': torch.tensor(float(at)), 'exp_avg': old[f'm.{n}'].to(dv), 'exp_avg_sq': old[f'v.{n}'].to(dv)}
    def save():
        own = {'p': {n: p for n, p in P}, 'avg': avg, 'm': {n: opt.state[p]['exp_avg'] for n, p in P}, 'v': {n: opt.state[p]['exp_avg_sq'] for n, p in P}}; half = f.with_suffix('.tmp')
        save_file({f'{k}.{n}': t.detach().cpu().contiguous() for k, some in own.items() for n, t in some.items()}, str(half), metadata={'at': str(at)}); os.replace(half, f)
    data = Lessons(r, folders, league, hard); batch = lambda k, pool: list(pool.map(data.__getitem__, range(k * BATCH, (k + 1) * BATCH)))
    # Batches are made ahead by threads: decoding and warping let go of Python's lock.
    with ThreadPoolExecutor(4) as pool, ThreadPoolExecutor(1) as ahead:
        coming = collections.deque(ahead.submit(batch, k, pool) for k in range(at, min(at + 2, steps)))
        try:
            while at < steps:
                r.check(); some = coming.popleft().result()
                if at + 2 < steps: coming.append(ahead.submit(batch, at + 2, pool))
                x, y = torch.from_numpy(np.stack([q for q, _ in some])), torch.tensor([v for _, v in some]); many = int((2 + ((y >= 10) & (y < 100)).long() - (y < 0).long()).sum())
                rate = min(1, (at + 1) / max(20, steps * .06)) * (.03 + .97 * .5 * (1 + math.cos(math.pi * at / steps))); torch.manual_seed(at); opt.zero_grad(set_to_none=True); loss = 0.
                for g in opt.param_groups: g['lr'] = base * rate
                for j in range(0, BATCH, PIECE): part, _ = m.loss(x[j:j + PIECE].to(dv).float(), y[j:j + PIECE].to(dv)); (part / many).backward(); loss += part.detach() / many
                nn.utils.clip_grad_norm_([p for _, p in P], 5.); opt.step(); at += 1
                with torch.no_grad(): torch._foreach_lerp_(list(avg.values()), [p.detach() for _, p in P], 1 - min(.998, (1 + at) / (10 + at)))
                if at % 25 == 0:
                    if not math.isfinite(v := float(loss)): raise RuntimeError('the teaching ran away')
                    print(run, at, 'of', steps, 'loss', round(v, 3), flush=True)
                r.step(f'Teaching, run {run}.', at, steps)
                if at < steps and time.time() - saved > 60: save(); r.pack(); saved = time.time()
        except BaseException:
            [c.cancel() for c in coming]
            if at and r.ended.is_set(): save()
            raise
    with torch.no_grad(): [p.copy_(avg[n]) for n, p in P]
    save_file({k: v.detach().cpu().contiguous().clone() for k, v in m.state_dict().items()}, str(r.work / 'nets' / f'{run}.safetensors')); f.unlink(missing_ok=True)


# ---- how well a reader reads ------------------------------------------------

def asked(folder, rows, dressed):
    """The cuts the program asked its large network about, and whose number is known from OTHER looks of the same skater:
    (place in rows, number, stretch). What was read within 0.3 s of a cut never counts for that cut."""
    place = {q['path']: i for i, q in enumerate(rows)}; good, by, _ = known(folder, rows, dressed); out = []
    for t, (n, when, _) in good.items():
        for q in by[t]:
            if q['why'] not in (None, 'unreadable') or not between(q['second'], others := [w for w in when if abs(w - q['second']) > APART] or [math.inf]): continue
            if len(others) >= (3 if n >= 10 else 6): out.append((place[q['path']], n, t))
    return out


def both(r, g, name, net):
    """Of every judged cut: skater, right number, then number and certainty of today's reader and of the new one."""
    folder = r.folder(g); rows = rows_of(folder); j = asked(folder, rows, g.get('dressed')); only = [q[0] for q in j]; r.check()
    a = chances(r, folder, rows, only, reader(r, r.weights), f"{g['game']}-today", True); b = chances(r, folder, rows, only, net, f"{g['game']}-{name}", True); j = [q for q in j if a[q[0], 0] > -2]; i = [q[0] for q in j]
    return np.array([f"{g['game']} {q[2]}" for q in j], str), np.array([q[1] for q in j], int), a[i, 0].astype(int), a[i, 1], b[i, 0].astype(int), b[i, 1]


def reach(sure, right, w, most):
    """The largest share of the cuts answered while at most `most` of the answers are wrong, and the line for it."""
    o = np.argsort(-sure, kind='stable'); o = o[sure[o] > 0]; n = np.cumsum(w[o]); bad = np.cumsum(w[o] * ~right[o]); ok = np.flatnonzero((bad <= most * n + 1e-9) & (n >= 20))
    return (float(n[ok[-1]] / w.sum()), float(sure[o[ok[-1]]])) if len(ok) else (0., 1.)


def compare(t, y, an, ac, bn, bc, draws=500):
    """Today's wrong rate is that of its answers at 0.93 or more. The new reader is held to the same rate on the same cuts."""
    if len(y) < 200: return {'cuts': len(y), 'today': 0., 'new': 0., 'gain': 0., 'line': SURE}
    _, inv = np.unique(t, return_inverse=True); k = inv.max() + 1; d = np.random.default_rng(1)
    def one(w):
        says = ac >= SURE; n = (w * says).sum(); wrong = (w * (says & (an != y))).sum() / max(n, 1e-9); share, line = reach(bc, bn == y, w, wrong); return n / w.sum(), wrong, share, line
    a, wrong, b, line = one(np.ones(len(y))); gains = [(lambda q: q[2] - q[0])(one(np.bincount(d.integers(0, k, k), minlength=k)[inv].astype(float))) for _ in range(draws)]; pc = lambda v: round(100 * float(v), 2)
    return {'cuts': len(y), 'skaters': int(k), 'today': pc(a), 'wrong': pc(wrong), 'new': pc(b), 'gain': pc(b - a), 'range': [pc(np.percentile(gains, 2.5)), pc(np.percentile(gains, 97.5))], 'line': round(line, 4)}


def open_exam(r, net, name):
    """NHL cuts nobody teaches on: what is answered at 95 right."""
    f = r.work / 'chance' / f'open-{name}.npy'; f.parent.mkdir(exist_ok=True); p = Pictures(r.sets, 'exam'); y = np.where(p.y >= 100, p.y - 100, p.y)
    if not f.exists():
        out = []
        for i in range(0, len(p), 256): out.append(says(r, net, [cv.imdecode(p.bytes(k), cv.IMREAD_COLOR) for k in range(i, min(i + 256, len(p)))])); r.check(); r.step('The open exam.', i, len(p))
        np.save(f, np.concatenate(out))
    n, c = certainty(np.load(f, allow_pickle=False)); return round(100 * reach(c, n == y, np.ones(len(y)), .05)[0], 2)


def sure_time(r, folder, dressed, name):
    """The frozen judge on one record. What the solver was given comes as JSON; a pickle is never opened."""
    f = r.work / 'chance' / f'sure-{name}.json'; f.parent.mkdir(exist_ok=True)
    if f.exists(): return json.loads(f.read_text())
    if list(folder.glob('*.pkl')): raise r.Refused('a pickle among the files of a game')
    load = J.load
    def plain(source, rebuilt):
        inputs, shifts, rows, periods, play, _ = load(source, True); return {**inputs, **solved(source)}, shifts, rows, periods, play, 'kept'
    J.load, J.ProcessPoolExecutor, Pool.check = plain, Pool, staticmethod(r.check)
    try: got = json.loads(json.dumps(J.judge(folder, str(r.code), dressed, 4), default=float))
    finally: J.load = load
    half = f.with_suffix('.tmp'); half.write_text(json.dumps(got)); os.replace(half, f); return got


KEYS = ('sure_players', 'off_roster', 'looks_agree', 'looks_unsure', 'agree_where_sure')
def mean(some, k): return round(sum(s[k] for s in some) / len(some), 2) if all(s[k] is not None for s in some) else None


# ---- choosing and the exam --------------------------------------------------

def choose(r, games):
    tried = {}
    for n in RUNS: net = reader(r, r.work / 'nets' / f'{n}.safetensors'); tried[n] = {**compare(*map(np.concatenate, zip(*(both(r, g, n, net) for g in games)))), 'open': open_exam(r, net, n)}
    fit = [n for n in tried if tried[n]['gain'] >= BARS['answered'] and tried[n]['open'] >= BARS['open']]; best = max(fit or tried, key=lambda n: tried[n]['gain']); t = tried[best]
    told = {'fits': bool(fit), 'why': f"{t['gain']} points of cuts gained on the choosing games, {t['open']} on the open exam", 'before': {'answered': t['today'], 'open': open_exam(r, reader(r, r.weights), 'today')}, 'after': {'answered': t['new'], 'open': t['open'], 'tried': tried}}
    if not fit: return told
    logit = lambda p: math.log(p / (1 - p)); line = min(max(t['line'], .5), .99); shift = round((logit(SURE) - logit(line)) / .808, 4); (r.work / 'candidate' / WEIGHTS).write_bytes((r.work / 'nets' / f'{best}.safetensors').read_bytes()); export(r, shift)
    return {**told, 'settings': {'run': best, 'line': line, 'shift': shift}}


def export(r, shift):
    """The file the program opens, in today's form, and the proof that it says what the network says."""
    import onnx, onnxruntime as ort
    f = r.work / 'candidate' / ONNX; raw = f.with_suffix('.tmp'); m = Reader(); m.load_state_dict(load_file(str(r.work / 'candidate' / WEIGHTS))); net = Whole(m, shift).eval(); p = Pictures(r.sets, 'exam')
    x = torch.from_numpy(np.stack([cv.imdecode(p.bytes(k), cv.IMREAD_COLOR) for k in np.linspace(0, len(p) - 1, 32).astype(int)]).transpose(0, 3, 1, 2).copy()).float()
    torch.onnx.export(net, x[:8], str(raw), opset_version=17, input_names=['input'], output_names=['chance'], dynamo=False); ort.disable_telemetry_events()
    so = ort.SessionOptions(); so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_BASIC; so.optimized_model_filepath = str(f); ort.InferenceSession(str(raw), so, providers=['CPUExecutionProvider']); raw.unlink()
    o = onnx.load(str(f)); form = [[v.name, [d.dim_value for d in v.type.tensor_type.shape.dim]] for v in (o.graph.input[0], o.graph.output[0])]; s = ort.InferenceSession(str(f), providers=['CPUExecutionProvider'])
    with torch.inference_mode(): far = max(float(np.abs(net(x[i:i + 8]).numpy() - s.run(None, {'input': x[i:i + 8].numpy()})[0]).max()) for i in range(0, 32, 8))
    if form != [['input', [8, 3, 112, 128]], ['chance', [8, 101]]] or far > 1e-3: raise RuntimeError('the exported file is not the network')


def readings(r, games):
    """The frozen judge on today's reading and on the one with the new weights, the mean over the games."""
    pairs = [(sure_time(r, r.folder(g), g['dressed'], f"{g['game']}-today"), sure_time(r, r.folder(g, 'again'), g['dressed'], f"{g['game']}-new")) for g in games]
    return [{k: mean([p[i] for p in pairs], k) for k in KEYS} for i in (0, 1)]


def dressed(r, games):
    if missing := [g['game'] for g in games if not g.get('dressed')]: raise r.Refused(f'no official numbers of {missing}')


def choose_again(r, games):
    dressed(r, games); old, new = readings(r, games); gain = round(new['sure_players'] - old['sure_players'], 2)
    return {'fits': gain >= BARS['sure'], 'why': f'{gain} points of sure time gained on the choosing games', 'before': old, 'after': new}


def exam(r, games):
    dressed(r, games); shift = json.loads((r.work / 'candidate' / 'made.json').read_text())['settings']['shift']; net = reader(r, r.work / 'candidate' / WEIGHTS, shift)
    cut = compare(*map(np.concatenate, zip(*(both(r, g, 'candidate', net) for g in games)))); old, new = readings(r, games); a, b = open_exam(r, reader(r, r.weights), 'today'), open_exam(r, net, 'candidate')
    return {'answered': cut['today'], **old, 'open': a}, {'answered': cut['new'], **new, 'open': b, 'cuts': cut}, {
        'cuts answered +10': cut['gain'] >= BARS['answered'], 'sure time +2': new['sure_players'] - old['sure_players'] >= BARS['sure'], 'off the roster not higher': None not in (old['off_roster'], new['off_roster']) and new['off_roster'] <= old['off_roster'] + BARS['offRoster'],
        'hidden looks agree': new['agree_where_sure'] is not None and new['agree_where_sure'] >= BARS['agree'], 'the open exam': b >= BARS['open']}
