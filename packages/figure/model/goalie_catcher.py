"""The left catching glove, open. Own frame: along (wrist to fingers), up (thumb side), palm (what the shooter sees).

The mitt is one bowl drawn around the pocket: columns run round its edge, rows from the pocket out.
q: along, up, and the row's share (0 in the pocket, 1 at the edge, 1.1 behind it, then on to 2.1 at the back's middle).
"""
import numpy as np

from goalie_build import Part, beyond, curve, ease, lengths, unit
from rig import rig

HAND = rig()["frames"]["leftHand"]
ORIGIN = np.array(HAND["at"])
AXES = [HAND["along"], HAND["thumb"], HAND["palm"]]
POCKET = np.array([0.128, 0.078])
DEEP = -0.050
# The edge as the shooter sees it, in meters along and up, with its height ahead of the palm.
WEB = [(0.250, 0.100, 0.050), (0.262, 0.146, 0.036), (0.246, 0.196, 0.024), (0.200, 0.236, 0.022), (0.156, 0.250, 0.032), (0.112, 0.238, 0.050)]
REST = [(0.112, 0.238, 0.050), (0.075, 0.243, 0.068), (0.030, 0.222, 0.074), (-0.010, 0.172, 0.068), (-0.034, 0.110, 0.056), (-0.044, 0.040, 0.048), (-0.038, -0.034, 0.046),
        (-0.006, -0.088, 0.050), (0.050, -0.106, 0.062), (0.120, -0.092, 0.074), (0.190, -0.052, 0.080), (0.234, 0.008, 0.076), (0.252, 0.062, 0.066), (0.250, 0.100, 0.050)]
NW, NR = 13, 33
EDGE = np.vstack([curve(np.array(WEB), NW + 1)[:-1], curve(np.array(REST), NR + 1)[:-1]])  # one for each column
N = len(EDGE)
RHO = np.array([0.08, 0.26, 0.45, 0.60, 0.74, 0.87, 0.95, 1.0])
SLOTS = [(1, 5), (8, 12)]  # columns left open beside the web's stem, in rows 2 to 4
CUFF = [((-0.118, 0.03), (1, 0.42)), ((-0.075, 0.03), (1, 0.42))]


def open_slot(r, c):
    return 2 <= r < 5 and any(a <= c % N < b for a, b in SLOTS)


def front(rho, c):
    """The catching surface: rho 0 to 1, c a column (fractions allowed)."""
    c = np.asarray(c, float) % N
    lo = np.floor(c).astype(int)
    k = (c - lo)[..., None]
    e = EDGE[lo % N] * (1 - k) + EDGE[(lo + 1) % N] * k
    rho = np.asarray(rho, float)
    at = POCKET + (e[..., :2] - POCKET) * (rho**0.94)[..., None]
    web = ease(-0.5, 1.5, c) * ease(NW + 0.5, NW - 1.5, c)
    z = DEEP + (e[..., 2] - DEEP) * rho ** (2.3 - 0.5 * web)
    # The edge rolls over a little.
    z = z - 0.006 * ease(0.93, 1.0, rho)
    return np.concatenate([at, z[..., None]], -1)


def out(rho, c):
    """Square to the catching surface, toward the shooter."""
    rho, c = np.broadcast_arrays(np.asarray(rho, float), np.asarray(c, float))
    n = unit(np.cross(front(rho, c + 0.05) - front(rho, c - 0.05), front(rho, c) - front(rho - 0.005, c)))
    return n * np.where(n[..., 2:] < 0, -1, 1)


def thickness(p, c, rho):
    """How much lies behind the catching surface: the hand and its padding, thin at the web."""
    a, b = p[..., 0], p[..., 1]
    web = ease(-1.5, 1.0, c) * ease(NW + 1.5, NW - 1.0, c) * ease(0.20, 0.55, rho)
    web = np.where(c > N - 2, ease(N - 1.5, N + 1.0, c) * ease(0.20, 0.55, rho), web)
    fat = 0.024 + 0.030 * np.exp(-(((a - 0.07) / 0.085) ** 2 + ((b + 0.005) / 0.065) ** 2)) + 0.018 * np.exp(-(((a - 0.04) / 0.05) ** 2 + ((b - 0.13) / 0.075) ** 2))
    # Four finger stalls run out to the edge.
    stall = ease(0.075, 0.11, a) * ease(0.085, 0.060, b) * ease(1.0, 0.80, rho)
    fat = fat + stall * (0.004 + 0.0045 * np.cos((b + 0.005 - 0.10 * (a - 0.15)) / 0.034 * 2 * np.pi))
    return fat * (1 - web) + 0.0085 * web


def mitt(m):
    c = np.broadcast_to(np.arange(N + 1) % N, (len(RHO), N + 1))
    rho = np.broadcast_to(RHO[:, None], c.shape)
    f, n = front(rho, c), out(rho, c)
    thick = thickness(f, c, rho)
    back = f - n * thick[..., None]
    ahead = f[-1] - f[-2]
    side = unit(ahead - n[-1] * (ahead * n[-1]).sum(-1, keepdims=True))
    # The rim: a rolled binding from the front's edge round to the back's.
    half = (thick[-1] / 2)[:, None]
    mid = f[-1] - n[-1] * half
    roll = np.array([mid + half * (n[-1] * np.cos(t) + side * 0.75 * np.sin(t)) for t in np.radians([38, 90, 142])])
    all_ = np.concatenate([f, roll, back[::-1]])
    share = np.concatenate([rho, np.broadcast_to([[1.025], [1.05], [1.075]], (3, N + 1)), 2.1 - rho[::-1]])
    q = np.concatenate([all_[..., :2], share[..., None]], -1)
    a = np.unwrap(np.arctan2(EDGE[:, 1] - POCKET[1], EDGE[:, 0] - POCKET[0]))
    a = np.append(a, a[0] + 2 * np.pi * np.sign(a[-1] - a[0]))
    k = len(RHO) + 1

    def flat(rows):
        run = lengths(rows) + 0.015
        return np.stack([run * np.cos(a), run * np.sin(a)], -1)

    last = len(all_) - k  # the back's row of faces that lies over the front's row r is last - r
    m.grid(all_[:k], "pocket", "black", q[:k], uv=flat(all_[:k]), flip=True, open_=open_slot)
    ids = m.grid(all_[k - 1 :], "backhand", "pad", q[k - 1 :], uv=flat(all_[k - 1 :][::-1])[::-1] * [1, -1], flip=True, open_=lambda r, col: open_slot(last - r, col))
    m.cap(range(N), "pocket", "black")
    m.cap(ids[-1, :-1], "backhand", "pad", flip=True)
    for lo, hi in SLOTS:
        loop = [(2, x) for x in range(lo, hi)] + [(r, hi) for r in range(2, 5)] + [(5, x) for x in range(hi, lo, -1)] + [(r, lo) for r in range(5, 1, -1)]
        m.grid(np.array([[f[r, x] for r, x in loop], [back[r, x] for r, x in loop]]), "slot", "black", flip=True)
    m.weld()


def laid(m, body, piece, front_):
    """A strip over the web. q: meters from its middle, meters along, 1 in front and -1 behind."""
    q = np.zeros(body.shape)
    for part in (slice(0, front_), slice(front_, None)):
        across = lengths(body[:, part], 1)
        q[:, part, 0] = across - across[:, -1:] / 2
    q[..., 1] = lengths(body[:, 1])[:, None]
    q[..., 2] = np.where(np.arange(body.shape[1]) < front_, 1, -1)
    m.tube(body, piece, "padTrim", q, cuts=[0, front_ - 1])


def web(m):
    """The T: a stem down into the pocket and the bar along the edge, over both sides; laces across the slots."""
    lo, hi = SLOTS[0][1] - 0.35, SLOTS[1][0] + 0.35
    rows = np.array([0.22, 0.30, 0.45, 0.62, 0.78, 0.93])[:, None]
    c = np.linspace(lo, hi, 5)[None]
    p, n = front(rows * np.ones_like(c), c * np.ones_like(rows)), out(rows, c)
    lift = np.array([0.0005, 0.0050, 0.0058, 0.0050, 0.0005])[:, None]
    deep = (thickness(p, c * np.ones_like(rows), rows * np.ones_like(c)) + 0.003)[..., None]
    laid(m, np.concatenate([p + n * lift, (p - n * deep)[:, ::-1]], 1), "stem", 5)
    rows = np.array([[0.835, 0.845, 0.92, 0.985]])
    c = np.linspace(0, NW, 13)[:, None]
    p, n = front(rows * np.ones_like(c), c * np.ones_like(rows)), out(rows, c)
    deep = (thickness(p, c * np.ones_like(rows), rows * np.ones_like(c)) + 0.003)[..., None]
    laid(m, np.concatenate([p + n * np.array([0.0, 0.0050, 0.0065, 0.0035])[:, None], (p - n * deep)[:, 2::-2]], 1), "bar", 4)
    for a, b in SLOTS:
        for r0, r1 in ((0.50, 0.58), (0.58, 0.50), (0.64, 0.72), (0.72, 0.64), (0.79, 0.83)):
            p = front(np.linspace(r0, r1, 5), np.linspace(a - 0.45, b + 0.45, 5))
            p[:, 2] += [0.004, -0.001, -0.003, -0.001, 0.005]
            m.rod(p, 0.0021, "lace", "white", sides=5, caps=False, dense=0.8)


def cuff(m):
    """The one-piece cuff: a stiff flared band around the wrist, longer on the thumb's side."""
    rows = [  # along, middle (up, palm), half sizes
        (-0.146, (0.030, 0.000), (0.102, 0.055)), (-0.143, (0.030, 0.000), (0.105, 0.058)), (-0.110, (0.030, 0.001), (0.105, 0.058)), (-0.070, (0.029, 0.003), (0.102, 0.056)),
        (-0.052, (0.026, 0.000), (0.097, 0.052)), (-0.038, (0.024, -0.008), (0.090, 0.040)), (-0.026, (0.020, -0.015), (0.078, 0.026)),
    ]
    w = np.arange(24) / 24 * 2 * np.pi
    c, s = np.cos(w), np.sin(w)
    c, s = np.sign(c) * np.abs(c) ** 0.62, np.sign(s) * np.abs(s) ** 0.62
    co = np.array([np.stack([a - 0.022 * np.maximum(c, 0) * (a < -0.1), mb + hb * c, mp + hp * s], 1) for a, (mb, mp), (hb, hp) in rows])
    m.tube(co, "cuff", "pad", np.stack([co[..., 0], co[..., 1], np.broadcast_to(s, co.shape[:2])], -1), cuts=[0, 12], caps=False)
    mid = co[0].mean(0)
    inner = np.stack([co[0], (co[0] - mid) * 0.88 + mid + [0.003, 0, 0], (co[0] - mid) * 0.80 + mid + [0.065, 0, 0]])
    ids = m.grid(inner, "lining", "black", closed=True, flip=True, dense=0.45)
    m.cap(ids[-1], "lining", "black", flip=True, dense=0.45)
    number = m.piece("cuff")
    for line in CUFF:
        m.cut(lambda q, co, line=line: beyond(line, q[0], q[1]), lambda f: f["piece"] == number)
    m.paint("padTrim", "cuff", lambda p, col: beyond(CUFF[0], p[0], p[1]) > 0 > beyond(CUFF[1], p[0], p[1]))


def make():
    m = Part("leftCatcher")
    mitt(m)
    web(m)
    cuff(m)
    # The pocket is dark; the skin over thumb, fingers and heel is the pad's.
    m.paint("pad", "pocket", lambda p, col: p[2] > 0.74 and col >= NW)
    m.paint("padTrim", "backhand", lambda p, col: 1.15 < p[2] < 1.50 and col >= NW)
    m.paint("black", "backhand", lambda p, col: 0 <= col < NW)
    return m


def weights(own, q, piece, pieces):
    return {"leftHand": 1.0}
