"""The puck's judge: a small network that says which place of a look is the puck. Taught on moments that are sure, made harder. The bars stand in rules.json."""
import json, math, os, time
from types import SimpleNamespace

import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
from safetensors import safe_open
from safetensors.torch import load_file, save_file

import rules
from parts.pool import Pool

FORM, AGAIN, WEIGHTS, ONNX = 1, False, 'puck-judge.safetensors', 'puck-judge.onnx'
NEED = ('puck.npz', 'periods.json')
RUNS = {'hide': (False, False, 4), 'again': (True, True, 5)}  # Bridges, decoys, seed.
STEPS, EVERY, N, RATE = 5250, 250, 200, 1e-3
KEYS = ('X', 'Y', 'S0', 'Z', 'r', 'ok', 'br')
TAUGHT, STOPS, COUNTED = range(1, 9), (9, 10), range(51, 63)  # The drawn games: to teach on, to choose the stop by, for the exam.
WORTH, ALL = 2000, 12000                                      # Sure moments a game must bring, and all of them together.
JOBS = 2  # Games counted beside each other: each holds a whole game's search in memory.
BARS = rules.bars('puck')
NOISE = rules.R['parts']['puck']['examNoise']  # What an equal judge may miss a bar by in the exam; choosing has none of it.
WRONG = rules.WRONG


# ---- the network --------------------------------------------------------------

KN, WIN = 8, 5
def far(a, b): return torch.sqrt(a * a + b * b + 1e-12)


class Judge(nn.Module):
    """Every neighbor in time votes for a place, by how well it lies on a way through it."""
    def __init__(s, nf=13, d=48):
        super().__init__(); s.a = nn.Sequential(nn.Linear(nf + 1, d), nn.ReLU(), nn.Linear(d, d)); s.p = nn.Sequential(nn.Linear(10, d), nn.ReLU(), nn.Linear(d, d), nn.ReLU()); s.v = nn.Linear(d, 24); s.g = nn.Linear(d, 24)
        s.q = nn.Sequential(nn.Linear(6, 32), nn.ReLU(), nn.Linear(32, 16), nn.ReLU()); s.o = nn.Sequential(nn.Linear(d + 24 * 2 + 16 * 2, 64), nn.ReLU(), nn.Dropout(.1), nn.Linear(64, 1))

    def forward(s, X, Y, S, Z):
        """Looks x places each -> one number a place"""
        T, K = X.shape; dv = X.device; pad = lambda a, v: F.pad(a[:, :KN].T, (WIN, WIN), value=v).T; px, py, ps = pad(X, 999.), pad(Y, 999.), pad(S, -99.); d = torch.arange(-WIN, WIN + 1, device=dv); d = d[d != 0]; ix = torch.arange(T, device=dv)[:, None] + WIN + d
        dx = px[ix][:, None] - X[:, :, None, None]; dy = py[ix][:, None] - Y[:, :, None, None]; sc = ps[ix][:, None].expand(-1, K, -1, -1); dt = (d * .1)[None, None, :, None].expand(T, K, -1, KN); away = torch.sqrt(dx * dx + dy * dy + 1e-4); ok = (sc > -90) & (S[:, :, None, None] > -90) & (away < 16 * dt.abs() * 10 + 2)
        sp = (away / dt.abs() / 50).clamp(0, 3); e = torch.stack([dt * 2, sp, torch.exp(-away / 1.), torch.exp(-away / 4.), sc.clamp(-8, 8) / 4, (dx / dt / 50).clamp(-3, 3).abs(), (dy / dt / 50).clamp(-3, 3).abs(), dt.abs() * 2, (sp < .03) * 1., (sp < .1) * 1.], -1)
        h = s.p(e); g = s.g(h).masked_fill(~ok[..., None], -30.); v = s.v(h).masked_fill(~ok[..., None], 0.); vote = []
        for side in (d < 0, d > 0): gg = torch.softmax(g[:, :, side].flatten(2, 3), 2); vote.append((gg * v[:, :, side].flatten(2, 3)).sum(2))
        # The best pairs, one before and one after, on one way through here: at the same distance in time.
        B = []
        for k in (1, 2, 3, 5):
            i, j = WIN - k, WIN + k - 1; gap = far(dx[:, :, i, :, None] + dx[:, :, j, None, :], dy[:, :, i, :, None] + dy[:, :, j, None, :]); u = torch.minimum(sc[:, :, i, :, None], sc[:, :, j, None, :]).clamp(-9, 9); run = far(dx[:, :, j], dy[:, :, j])[:, :, None, :]; use = ok[:, :, i, :, None] & ok[:, :, j, None, :]
            z = (u / 2 - (gap / (.6 + .35 * k)) ** 2).masked_fill(~use, -12.).flatten(2); m, a = z.max(2); a = a[..., None]
            B.append(s.q(torch.stack([m.clamp(-12, 6) / 4, (m > -3) * 1., torch.gather(run.expand(-1, -1, KN, -1).flatten(2), 2, a)[..., 0].clamp(0, 40) / 10 / k, torch.gather(gap.flatten(2), 2, a)[..., 0].clamp(0, 8) / 4, torch.full_like(m, k / 3), (S / 4).clamp(-3, 3)], -1)))
        B = torch.stack(B); return s.o(torch.cat([s.a(torch.cat([Z, (S / 4).clamp(-3, 3)[..., None]], -1)), *vote, B.mean(0), B.max(0).values], -1))[..., 0]


def loss(z, S, right, ok):
    """One of the kept places is the puck, or none is."""
    z = torch.where(S > -90, z, torch.full_like(z, -40.)); a = torch.logsumexp(torch.cat([z, z.new_zeros(len(z), 1)], 1), 1); r = torch.logsumexp(torch.where(right, z, torch.full_like(z, -60.)), 1)
    return (a - torch.where(right.any(1), r, torch.zeros_like(r)))[ok].mean()


# ---- a game ---------------------------------------------------------------------

def rows(q, n): e = np.searchsorted(q[:, 0], np.arange(n + 1)); return [q[a:b, 1:] for a, b in zip(e, e[1:])]


class Game:
    """What the search of the program is given: both finders' places and the skaters, feet from the middle, ten looks a second."""
    def __init__(s, folder):
        from vision.record import puck as P
        with np.load(folder / 'puck.npz', allow_pickle=False) as z: z = {k: z[k] for k in z.files}
        c = json.loads((folder / 'periods.json').read_text()); one, both = z['looked']; s.n = len(one); s.size = tuple(z['size'])
        places = lambda q, l: [P.Places(a[:, 0], a[:, 1], a[:, 2]) if k else None for a, k in zip(rows(q, s.n), l)]
        s.own, s.two = places(z['own'], one), places(z['two'], both); s.people = [P.People(a[:, 0].astype(np.int64), *a[:, 1:].T) for a in rows(z['men'], s.n)]; s.men = [np.stack([p.x, p.y], 1) for p in s.people]
        s.clock = {'periods': [{'from': a, 'to': b} for a, b in c['periods']]} if c['periods'] else None; s.warmup = c['warmup']; s.play = np.zeros(s.n, bool)
        for a, b in c['periods']: s.play[a:b + 1] = True
        for a, b in c['stops'] if c['periods'] else (): s.play[a:b + 1] = False
        if not c['periods']: s.play = np.array([len(m) > 0 for m in s.men])

    def looks(s):
        from vision.record import puck as P, search as S
        return [None if a is None or b is None else S.joined(P._logits(P._finite(b)), P._logits(P._finite(a))) for a, b in zip(s.own, s.two)]

    def way(s, judge, own=None, two=None):
        from vision.record import puck as P
        return P.find(own or s.own, two or s.two, s.people, judge, *s.size)[0]


def arrays(L, men):
    """x, y, plain chance and numbers of the 12 surest places of each look, as the search feeds the judge."""
    from vision.record import search as S
    t, at, n, Fe = S._speaks(L, men, [(0, len(L))]); plain = Fe @ S._numbers()[0]; o = np.lexsort((-plain, t)); r = np.arange(len(t)) - np.r_[0, np.cumsum(n)][t[o]]; o, r = o[r < 12], r[r < 12]; T = len(L)
    x = np.full((T, 12), 999., np.float32); y = x.copy(); s = np.full((T, 12), -99., np.float32); z = np.zeros((T, 12, 13), np.float32); x[t[o], r], y[t[o], r] = at[o].T[:2]; s[t[o], r], z[t[o], r] = plain[o], Fe[o]; return x, y, s, z


def arr(way): return np.array([(m.x, m.y) if m else (np.nan, np.nan) for m in way]), np.array([m is not None for m in way]), np.array([m is not None and m.how == 's' for m in way])


def drawn(r, i):
    """A drawn game with what both finders really said about its pictures."""
    with np.load(r.sets / f'drawn-{i}.npz', allow_pickle=False) as z: z = {k: z[k] for k in z.files}
    n = len(z['looked']); return SimpleNamespace(L=[a if k else None for a, k in zip(rows(z['places'], n), z['looked'])], men=rows(z['men'], n), truth=z['truth'], vis=z['vis'])


# ---- lessons ----------------------------------------------------------------------

def moments(g, judge):
    """Moments of play where both finders and today's path agree, it is surely seen and it moves; and bridges between two such."""
    x4 = arrays(g.looks(), g.men); X, Y, S0, Z = x4; xy, _, s = arr(g.way(judge)); x, y = xy.T; T = g.n; r = np.zeros((T, 12), bool); ok, br = np.zeros((2, T), bool)
    d = np.hypot(X - x[:, None], Y - y[:, None]); near = (np.nan_to_num(d, nan=99) <= 1.) & (S0 > -90); good = s & (near & (Z[..., 5] == 0) & (Z[..., 6] == 0)).any(1) & g.play
    for t in range(T - 10):
        k = slice(t, t + 11)
        if good[k].mean() >= .8 and np.ptp(x[k][good[k]]) + np.ptp(y[k][good[k]]) > 2.: ok[k] |= good[k]
    r[ok] = near[ok]; at = np.flatnonzero(ok)
    for a, b in zip(at, at[1:]):
        if 1 < b - a <= 6 and np.hypot(x[b] - x[a], y[b] - y[a]) <= 6 * (b - a):
            for t in range(a + 1, b):
                u = (t - a) / (b - a); e = np.hypot(X[t] - x[a] - (x[b] - x[a]) * u, Y[t] - y[a] - (y[b] - y[a]) * u); e[S0[t] < -90] = 99
                if e.min() <= 1.: r[t] = e <= 1.; br[t] = True
    return dict(zip(KEYS, (X, Y, S0, Z, r, ok, br)))


def lesson(r, g, to):
    game = Game(r.folder(g)); r.check(); d = moments(game, r.onnx.read_bytes()); np.savez_compressed(to / 'moments.npz', **d); n = int(d['ok'].sum())
    return {'worth': n >= WORTH, 'moments': n, 'bridges': int(d['br'].sum()), 'play_min': round(game.play.sum() / 600, 1)}


def load(file):
    with np.load(file, allow_pickle=False) as z: return tuple(z[k] for k in KEYS)


def enough(notes): n = sum(q['moments'] for q in notes); return '' if n >= ALL else f'{n} sure moments; a round needs {ALL}.'


def ready(r):
    if missing := [i for i in (*TAUGHT, *STOPS, *COUNTED) if not r.sets or not (r.sets / f'drawn-{i}.npz').exists()]: raise r.Refused(f'drawn games are missing: {missing}')


def rescore(Z, c, b, noc, nob):
    """The numbers of places whose scores changed."""
    Z = Z.copy(); Z[..., 1] = c / 3; Z[..., 2] = (c / 3) ** 2 * np.sign(c); Z[..., 3] = b / 3; Z[..., 4] = (b / 3) ** 2 * np.sign(b); Z[..., 5] = noc; Z[..., 6] = nob; Z[..., 11] = c / 3 * Z[..., 9]; return Z


def weaker(X, Y, S0, Z, r, g, all_gone=False, decoy=False):
    """The true place said less surely, by one finder only, or gone from some looks or all; and sometimes a clean way of very weak places that is no puck."""
    from vision.record import search as S
    n = len(S0); there = S0 > -90; on = r & there; c, b = Z[..., 1] * 3, Z[..., 3] * 3; noc, nob = Z[..., 5].copy(), Z[..., 6].copy(); X, Y = X.copy(), Y.copy()
    d1, d2 = (np.repeat(g.gamma(1.5, 1.2, n // 6 + 1), 6)[:n, None] * (g.random() < .8) for _ in range(2)); c = np.where(on & (noc == 0), np.maximum(c - d1, -3.8), c); b = np.where(on & (nob == 0), np.maximum(b - d2 * .7, -3.4), b)
    who = np.repeat(g.random(n // 5 + 1), 5)[:n, None]; lo = on & (who < .3) & (noc == 0); b = np.where(lo, -3.5, b); nob = np.where(lo, 1., nob); lc = on & (who > .88) & (nob == 0); c = np.where(lc, -4., c); noc = np.where(lc, 1., noc)
    gone = on if all_gone else np.repeat(g.random(n // 2 + 1) < .12, 2)[:n, None] & on; r = on & ~gone; there = there & ~gone
    if decoy and (r.any() or all_gone):
        i = on.argmax(1); k = on.any(1); a, h = g.choice([-1, 1]), g.uniform(8, 30); X[:, 11] = np.where(k, a * X[np.arange(n), i], X[:, 11]); y = Y[np.arange(n), i]; y = np.where(y > 0, y - h, y + h); Y[:, 11] = np.where(k, y, Y[:, 11])
        lev = g.uniform(-3.6, -1.6, 2); no = g.normal(0, .3, (2, n)); c[k, 11] = np.maximum(lev[0] + no[0], -3.8)[k]; b[k, 11] = np.maximum(lev[1] + no[1], -3.4)[k]; noc[k, 11] = nob[k, 11] = 0
        Z = Z.copy(); Z[k, 11, 0] = 1; src = g.integers(0, 8); Z[k, 11, 7:11] = np.where((Z[k, src, 0] > 0)[:, None], Z[k, src, 7:11], Z[k, 11, 7:11]); Z[k, 11, 7] = np.minimum(Z[k, 11, 7], .3); Z[k, 11, 8] = 0; there[k, 11] = True; r[k, 11] = False
    Z = rescore(Z, c, b, noc, nob); Z[..., 12] = (c - np.where(there, c, -9.).max(1, keepdims=True)) / 3; f = np.float32
    return np.where(there, X, 999.).astype(f), np.where(there, Y, 999.).astype(f), np.where(there, Z @ S._numbers()[0], -99.).astype(f), Z.astype(f), r


def flip(X, Y, g): a, b = g.random(2) < .5; m = X < 900; return np.where(m & a, -X, X), np.where(m & b, -Y, Y)


# ---- teaching -----------------------------------------------------------------------

def device(r): return 'mps' if r.chip else 'cpu'
def net(file): m = Judge(); m.load_state_dict(load_file(str(file))); return m
def plain(m): return {k: v.detach().cpu().contiguous().clone() for k, v in m.state_dict().items()}


def drawn_lesson(r, i): g = drawn(r, i); X, Y, S0, Z = arrays(g.L, g.men); return X, Y, S0, Z, np.hypot(X - g.truth[:, :1], Y - g.truth[:, 1:]) <= 1.5, np.ones(len(X), bool)


def teach(r, run, folders):
    """From today's weights. Half of every step is a drawn game, whose truth is known. Every 250th step is kept to choose the stop from."""
    torch.set_num_threads(2); bridges, decoys, seed = RUNS[run]; dv = device(r); f = r.work / 'nets' / f'{run}.state.safetensors'; T = lambda a: torch.from_numpy(np.ascontiguousarray(a)).to(dv); m = net(r.weights).to(dv).train(); P = list(m.named_parameters()); n, saved = 0, time.time()
    o = torch.optim.AdamW(m.parameters(), RATE, weight_decay=.005)
    if f.exists():
        with safe_open(str(f), 'pt') as z: n, old = int(z.metadata()['at']), {k: z.get_tensor(k) for k in z.keys()}
        with torch.no_grad(): [p.copy_(old[f'p.{k}']) for k, p in P]
        for k, p in P: o.state[p] = {'step': torch.tensor(float(n)), 'exp_avg': old[f'm.{k}'].to(dv), 'exp_avg_sq': old[f'v.{k}'].to(dv)}
    def save():
        own = {'p': dict(P), 'm': {k: o.state[p]['exp_avg'] for k, p in P}, 'v': {k: o.state[p]['exp_avg_sq'] for k, p in P}}; half = f.with_suffix('.tmp')
        save_file({f'{a}.{k}': t.detach().cpu().contiguous() for a, some in own.items() for k, t in some.items()}, str(half), metadata={'at': str(n)}); os.replace(half, f)
    G = [drawn_lesson(r, i) for i in TAUGHT]; L = [load(p / 'moments.npz') for p in folders]; at = [np.flatnonzero(q[5]) for q in L]
    def one(u, g, k): X, Y = flip(u[0], u[1], g); return loss(m(T(X), T(Y), T(u[2]), T(u[3])), T(u[2]), T(u[4]), T(k))
    try:
        while n < STEPS:
            r.check(); g = np.random.default_rng((seed, n)); torch.manual_seed(seed * 100000 + n)
            for u in o.param_groups: u['lr'] = RATE * min(1, n / 100 + .05) * (1 - n / STEPS) + RATE / 100
            *q, ok = G[g.integers(len(G))]; a = int(g.integers(0, len(ok) - N + 1)); c = slice(a, a + N); u = [v[c] for v in q]
            if g.random() < .35: u = weaker(*u, g, decoy=decoys and g.random() < .6)
            l = one(u, g, ok[c]); *q, ok, br = L[w := int(g.integers(len(L)))]; a = int(np.clip(g.choice(at[w]) - g.integers(N), 0, len(ok) - N)); c = slice(a, a + N); as_is = bridges and g.random() < .4; k = ok[c] | br[c] if as_is else ok[c]
            if k.sum() > 5:
                u = [v[c] for v in q]; u = u if as_is else weaker(*u, g, all_gone=g.random() < .15, decoy=decoys and g.random() < .25); l = l + one(u, g, k)
            o.zero_grad(); l.backward(); nn.utils.clip_grad_norm_(m.parameters(), 1.); o.step(); n += 1; r.step(f'Teaching, run {run}.', n, STEPS)
            if n % EVERY == 0:
                if not math.isfinite(v := float(l)): raise RuntimeError('the teaching ran away')
                save_file(plain(m), str(f.with_name(f'{run}-{n:05d}.safetensors'))); print(run, n, 'loss', round(v, 3), flush=True)
            if n < STEPS and time.time() - saved > 60: save(); r.pack(); saved = time.time()
    except BaseException:
        if n and r.ended.is_set(): save()
        raise
    f.unlink(missing_ok=True)


# ---- how well a judge sees --------------------------------------------------------------

def hidden(g, d):
    """The sure moments made harder, always the same way: 1 weaker, 2 one finder only for a while, 3 taken out of both lists."""
    from vision.record import puck as P
    X, Y, S0, r, ok = (d[k] for k in ('X', 'Y', 'S0', 'r', 'ok')); i = np.where(r, S0, -999).argmax(1); true = np.where(ok[:, None], np.stack([X, Y], 2)[np.arange(len(X)), i], np.nan); q = np.random.default_rng(12); kind = np.zeros(len(X), int); t = 0; own, two = list(g.own), list(g.two)
    def less(p, at, drop, gone):
        if p is None: return p
        n = np.hypot(p.x - at[0], p.y - at[1]) <= 3; c = np.clip(p.score, 1e-4, 1 - 1e-4); s = np.where(n, 1 / (1 + np.exp(-(np.log(c / (1 - c)) - drop))), p.score); k = ~n if gone else ~n | (s >= .02); return P.Places(p.x[k], p.y[k], s[k])
    while t < len(X):
        if not ok[t]: t += 1; continue
        n = int(q.integers(4, 16)); w = q.choice([0, 1, 2, 3], p=[.45, .3, .1, .15]); n = n * 2 if w == 3 else n; a, b = q.gamma(2, 1.2, 2)
        for k in range(t, min(len(X), t + n)):
            if not ok[k]:
                if w == 3: continue
                break
            kind[k] = w
            if w == 1: own[k], two[k] = less(own[k], true[k], b * .7, q.random() < .15), less(two[k], true[k], a, q.random() < .15)
            if w == 2: own[k], two[k] = (less(own[k], true[k], 0, True), two[k]) if a < b else (own[k], less(two[k], true[k], 0, True))
            if w == 3: own[k], two[k] = less(own[k], true[k], 0, True), less(two[k], true[k], 0, True)
        t = k + 1
    return own, two, true, kind


def best(looks):
    """Each finder's surest place of a look, if it is 0.5 sure."""
    out = np.full((len(looks), 2), np.nan)
    for t, p in enumerate(looks):
        if p is not None and len(p.x) and p.score.max() >= .5: i = p.score.argmax(); out[t] = p.x[i], p.y[i]
    return out


def record(g, way):
    """Of 100 moments of play, the record's own figure: seen, or worked out and 75 sure."""
    from vision.record import build as B, everywhere as E, puck as P; from vision.record.judge import PUCK, calm; from vision.rinkmap import Sheet
    ids, x, y = (np.concatenate([getattr(p, k) for p in g.people]) for k in ('ids', 'x', 'y')); t = np.repeat(np.arange(g.n), [len(p.x) for p in g.people]); tracks = []
    for i in np.unique(ids):
        k = ids == i; a, b = t[k].min(), t[k].max() + 1; w = np.full((2, b - a), np.nan); w[0, t[k] - a] = x[k] + g.size[0] / 2; w[1, t[k] - a] = y[k] + g.size[1] / 2; tracks.append(E.Track(int(i), int(a), *w, -1))
    every = P.only_in_play(E.everywhere(P.worth_showing(way), tracks, B._rink(SimpleNamespace(sheet=Sheet(*g.size), sheet_id='', version=0, errors={}))), g.clock, g.warmup)
    on = calm(''.join(m.how if m else '-' for m in every), [m.sure if m else None for m in every], PUCK); return round(100 * np.mean([bool(on[t]) for t in np.flatnonzero(g.play)]), 2)


def tell(job):
    """One judge on one game, through the program's own search."""
    from vision.record import puck as P
    folder, d, file = job; g = Game(folder)
    with np.load(d, allow_pickle=False) as z: own, two, true, kind = hidden(g, z)
    J = file.read_bytes(); way = g.way(J); _, _, there = arr(P.only_in_play(P.worth_showing(way), g.clock, g.warmup)); xy, _, seen = arr(way); m = g.play.sum() / 600; fast = np.zeros(g.n, bool); at = np.flatnonzero(seen)
    for a, b in zip(at, at[1:]):
        if b - a <= 5 and np.hypot(*(xy[b] - xy[a])) > P._JUMP_FT * (b - a): fast[b] = True
    apart = seen & (np.nan_to_num(np.hypot(*(best(g.own) - best(g.two)).T), nan=0) > 10); hxy, _, hs = arr(g.way(J, own, two)); off = ~(np.hypot(*(hxy - true).T) <= 3); h = kind > 0
    return {'seen_in_play': round(100 * float(there[g.play].mean()), 2), 'record': record(g, way), 'wrong_fast': round(float((fast & g.play).sum() / m), 3), 'two_places': round(100 * float((apart & g.play).sum() / max(1, (seen & g.play).sum())), 2),
            'wrong_outside': round(float((seen & ~g.play).sum() / max(1, (~g.play).sum() / 600)), 1), 'wrong_hidden': round(100 * float((hs & off & h).sum() / max(1, h.sum())), 2)}


def tell_drawn(job):
    """Of 100 looks with the puck in sight, those seen in the right place; and wrong ones a minute."""
    from vision.record import puck as P
    r, i, file = job; g = drawn(SimpleNamespace(sets=r), i); un = lambda q, j: P.Places(*q[~np.isnan(q[:, j])][:, :2].T, 1 / (1 + np.exp(-q[~np.isnan(q[:, j])][:, j]))); own, two = ([None if l is None else un(l, j) for l in g.L] for j in (3, 2)); z = np.zeros
    men = [P.People(np.arange(len(m)), m[:, 0], m[:, 1], z(len(m)), z(len(m))) for m in g.men]; xy, _, seen = arr(P.find(own, two, men, file.read_bytes())[0]); right = np.hypot(*(xy - g.truth).T) <= 3; v = g.vis & ~np.isnan(g.truth[:, 0])
    return [int((seen & right)[v].sum()), int(v.sum()), int((seen & ~right).sum()), len(seen)]


def told(r, do, jobs, names):
    """Each answer once, kept as they come: a break-off goes on with the rest."""
    at = r.work / 'chance'; at.mkdir(exist_ok=True); files = [at / f'{n}.json' for n in names]; left = [k for k, f in enumerate(files) if not f.exists()]; Pool.check = staticmethod(r.check)
    if left and torch.backends.mps.is_available(): torch.mps.empty_cache()
    for i in range(0, len(left), JOBS):
        some = left[i:i + JOBS]; r.step('Counting.', len(files) - len(left) + i, len(files))
        with Pool(JOBS) as pool:
            for k, v in zip(some, pool.map(do, [jobs[k] for k in some])): half = files[k].with_suffix('.tmp'); half.write_text(json.dumps(v)); os.replace(half, files[k])
    return [json.loads(f.read_text()) for f in files]


def known(r, g):
    """The sure moments of a game by today's judge, once."""
    f = r.work / 'chance' / f"moments-{g['game']}.npz"; f.parent.mkdir(exist_ok=True)
    if not f.exists():
        d = moments(Game(r.folder(g)), r.onnx.read_bytes()); half = f.with_suffix('.tmp')
        with open(half, 'wb') as h: np.savez(h, **d)
        os.replace(half, f)
    r.check(); return f


def figures(r, games, judges):
    """{name: file} -> {name: the mean of each figure over the games}"""
    pairs = [(n, g) for n in judges for g in games]; got = told(r, tell, [(r.folder(g), known(r, g), judges[n]) for n, g in pairs], [f"{n}-{g['game']}" for n, g in pairs]); out = {}
    for n in judges: some = [v for (a, _), v in zip(pairs, got) if a == n]; out[n] = {k: round(sum(v[k] for v in some) / len(some), 3) for k in some[0]}
    return out


def export(m, to):
    m = m.eval().cpu(); g = np.random.default_rng(1); f = lambda a: torch.from_numpy(a.astype(np.float32)); some = lambda T: (f(g.normal(0, 5, (T, 12))), f(g.normal(0, 5, (T, 12))), f(np.where(g.random((T, 12)) < .2, -99, g.normal(-2, 2, (T, 12)))), f(g.random((T, 12, 13))))
    half = to.with_suffix('.tmp'); torch.onnx.export(m, some(40), str(half), input_names=['x', 'y', 's', 'z'], output_names=['chance'], dynamic_axes={n: {0: 'looks'} for n in ('x', 'y', 's', 'z', 'chance')}, opset_version=17, dynamo=False)
    import onnxruntime as ort
    ort.disable_telemetry_events(); s = ort.InferenceSession(str(half), providers=['CPUExecutionProvider'])
    for T in (2, 30, 420):
        a = some(T)
        with torch.no_grad(): off = float(np.abs(m(*a).numpy() - s.run(None, {n: q.numpy() for n, q in zip('xysz', a)})[0]).max())
        if off > 1e-3: raise RuntimeError('the exported file is not the network')
    os.replace(half, to); return to


# ---- choosing and the exam ----------------------------------------------------------------

def stop_at(r, games, run):
    """The kept step with the smallest loss on the choosing games made harder and on two drawn games."""
    dv = device(r); T = lambda a: torch.from_numpy(np.ascontiguousarray(a)).to(dv); gt = np.random.default_rng(9); test = []; extra = [drawn_lesson(r, i) for i in STOPS]
    for g in games:
        X, Y, S0, Z, y, ok, _ = load(known(r, g))
        for a in range(0, len(X) - N, 3 * N):
            c = slice(a, a + N)
            if ok[c].sum() > 5: test.append((*weaker(X[c], Y[c], S0[c], Z[c], y[c], gt, all_gone=len(test) % 6 == 5, decoy=len(test) % 4 == 3), ok[c]))
    if not test: raise r.Failed('no sure moments on the choosing games')
    def much(f):
        m = net(f).to(dv).eval()
        with torch.no_grad(): l = [float(loss(m(T(X), T(Y), T(S0), T(Z)), T(S0), T(y), T(ok))) for X, Y, S0, Z, y, ok in [*test, *extra]]
        r.check(); k = len(test); return float(np.average(l[:k], weights=[q[5].sum() for q in test]) + np.mean(l[k:]))
    return min(sorted((r.work / 'nets').glob(f'{run}-*.safetensors')), key=much)


def holds(new, old): return all(new[k] <= old[k] + BARS[b] for k, b in WRONG.items())


def choose(r, games):
    """To each run one number is added to all its chances: the most seen in play while no wrong figure is higher than today's."""
    judges, nets = {'today': r.onnx}, {}; (r.work / 'chance').mkdir(exist_ok=True)
    for run in RUNS:
        kept = r.work / 'chance' / f'stop-{run}.json'
        if not kept.exists(): kept.write_text(json.dumps({'file': stop_at(r, games, run).name}))
        stop = json.loads(kept.read_text())['file']
        for i, b in enumerate(np.arange(-1, 2.01, .25)):
            m = net(r.work / 'nets' / stop); n = f'{run}-{i:02d}'
            with torch.no_grad(): m.o[-1].bias += float(b)
            nets[n] = m, stop, float(b); judges[n] = r.work / 'chance' / f'{n}.onnx'
            if not judges[n].exists(): export(m, judges[n])
            r.check()
    got = figures(r, games, judges); old = got['today']; fit = [n for n in nets if holds(got[n], old)]; top = max(fit or nets, key=lambda n: got[n]['seen_in_play']); gain = round(got[top]['seen_in_play'] - old['seen_in_play'], 2)
    out = {'fits': bool(fit) and gain >= BARS['seen'], 'why': f'{gain} points more seen in play on the choosing games' if fit else 'more wrong places with every form on the choosing games', 'before': old, 'after': {**got[top], 'tried': len(nets), 'held': len(fit)}}
    if not out['fits']: return out
    m, step, b = nets[top]; save_file(plain(m), str(r.work / 'candidate' / WEIGHTS)); export(m, r.work / 'candidate' / ONNX); return {**out, 'settings': {'stop': step.removesuffix('.safetensors'), 'added': b}}


def exam(r, games):
    judges = {'today': r.onnx, 'candidate': r.work / 'candidate' / ONNX}; got = figures(r, games, judges)
    for n, f in judges.items(): right, sight, wrong, looks = map(float, np.sum(told(r, tell_drawn, [(r.sets, i, f) for i in COUNTED], [f'drawn-{n}-{i}' for i in COUNTED]), 0)); got[n] |= {'drawn_right': round(100 * right / sight, 1), 'drawn_wrong': round(600 * wrong / looks, 2)}
    old, new = got['today'], got['candidate']
    return old, new, {'seen in play +5': new['seen_in_play'] - old['seen_in_play'] >= BARS['seen'], "seen by the record's figure +5": new['record'] - old['record'] >= BARS['seenRecord'], **{f"{k.replace('_', ' ')} not higher": new[k] <= old[k] + BARS[b] + NOISE[b] + 1e-9 for k, b in WRONG.items()},
                      'drawn games, right': new['drawn_right'] >= BARS['drawnRight'] - NOISE['drawnRight'] - 1e-9, 'drawn games, wrong': new['drawn_wrong'] <= BARS['drawnWrong'] + NOISE['drawnWrong'] + 1e-9}
