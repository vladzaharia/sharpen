"""The goalie's mask. Own frame: x to the left, f ahead, u up; its middle lies 11.5 cm under the crown.

The shell is one sculpted surface, reached from the middle along a direction: `a` the angle from straight ahead,
`w` the angle around (0 left, 90 up). q: a, w, and how far under the outer surface.
"""
import numpy as np

from goalie_build import Part, bump, curve, ease, lengths, unit
from rig import rig

HEAD = rig()["frames"]["head"]
UP, AHEAD = np.array(HEAD["along"]), np.array(HEAD["ahead"])
ORIGIN = np.array(HEAD["crown"]) - 0.115 * UP
AXES = [[1, 0, 0], AHEAD, UP]
D = np.pi / 180
N = 52  # columns around the face opening


def way(a, w):
    a, w = np.broadcast_arrays(a, w)
    return np.stack([np.sin(a) * np.cos(w), np.cos(a), np.sin(a) * np.sin(w)], -1)


def egg(p, c, r, power):
    c, r = np.array(c), np.array(r)
    n = (np.abs((p - c) / r) ** power).sum(-1) ** (1 / power)
    return (n - 1) * r.min()


def hull(d):
    """The plain form: skull, and the jaw set ahead of it. Distance from the middle along d."""
    lo, hi = np.full(d.shape[:-1], 0.03), np.full(d.shape[:-1], 0.24)
    for _ in range(26):
        m = (lo + hi) / 2
        p = d * m[..., None]
        skull = egg(p, (0, -0.006, 0.004), (0.112, 0.131, 0.136), 2.15)
        jaw = egg(p, (0, 0.036, -0.064), (0.098, 0.112, 0.085), 2.6)
        k = 0.022
        h = np.clip(0.5 + 0.5 * (jaw - skull) / k, 0, 1)
        f = jaw * (1 - h) + skull * h - k * h * (1 - h)
        lo, hi = np.where(f < 0, m, lo), np.where(f < 0, hi, m)
    return (lo + hi) / 2


def opening(w):
    """The angle from straight ahead where the face opening ends: wide at the eyes, a soft peak in the brow, square over the chin."""
    c, s = np.cos(w), np.sin(w)
    rise = np.where(s > 0, 22.5, 34.5)
    wide = np.where(s > 0, 41.0, 39.0)
    n = np.where(s > 0, 2.5, 2.9)
    a = (np.abs(c / wide) ** n + np.abs(s / rise) ** n) ** (-1 / n)
    return (a - 1.6 * bump(w / D, 90, 17)) * D


def rear(w):
    """Where the front shell ends: behind the crown, in front of the ear's back, under the chin."""
    deg = (w / D + 90) % 360 - 90  # -90 under the chin, 90 over the crown
    deg = np.where(deg > 90, 180 - deg, deg)
    return np.interp(deg, [-90, -70, -50, -35, -20, 0, 25, 50, 70, 90], [68, 71, 82, 93, 99, 101, 101, 104, 108, 109]) * D


def jawline(d):
    """How far a direction lies over the line from the opening's corner back to the ear."""
    return 0.12 * d[..., 2] + 0.026 + 0.22 * (0.12 * d[..., 1] - 0.08)


def sculpt(a, w):
    """What stands out of the plain form, in meters."""
    d = way(a, w)
    p = d * 0.12
    x = np.abs(p[..., 0])
    past = (a - opening(w)) / D  # degrees outside the opening
    up = ease(0.35, 0.65, d[..., 2])
    # Forehead: a raised keel that widens over the crown, with a dished field on both sides.
    keel = 0.0125 + 0.017 * ease(26, 80, a / D)
    out = 0.0062 * ease(keel + 0.0055, keel, x) * up * ease(3.0, 7.0, past)
    out = out - 0.0022 * bump(x, keel + 0.018, 0.012) * up * ease(4, 9, past)
    # The rolled frame around the opening, and the groove behind it.
    out = out + 0.0042 * ease(7.5, 5.8, past) - 0.0012 * bump(past, 8.6, 1.2)
    # The cheek: the jaw plate steps out under a line from the opening's corner back to the ear.
    low = ease(0.0035, -0.0035, jawline(d))
    under = ease(0.090, 0.060, x) * low
    out = out + 0.0050 * low * ease(6.0, 9.0 + 9.0 * under, past)
    # A blade of the chin: a hard edge from cheek to cheek, a dish under it.
    chin = ease(0.075, 0.035, x) * low
    out = out + 0.0045 * chin * bump(a / D, 53, 8) - 0.0025 * chin * bump(a / D, 65, 5)
    # The rear edge flares, so that the shell does not end in a knife.
    return out + 0.0022 * ease(6, 0, (rear(w) - a) / D)


def shell(a, w):
    return (hull(way(a, w)) + sculpt(a, w))[..., None] * way(a, w)


PLATE_VENTS = [(150, 65, 0.013, 0.0032, 0), (150, 115, 0.013, 0.0032, 0), (163, 42, 0.013, 0.0032, 0), (163, 138, 0.013, 0.0032, 0)]
VENTS = [  # a, w (degrees), half length, half width in meters, turn of the long side
    (47, 58, 0.015, 0.0036, 0.0), (47, 122, 0.015, 0.0036, 0.0), (62, 66, 0.015, 0.0036, 0.0), (62, 114, 0.015, 0.0036, 0.0),
    (57, -72, 0.011, 0.0034, 90), (57, -108, 0.011, 0.0034, 90), (84, 2, 0.0055, 0.0055, 0), (84, 178, 0.0055, 0.0055, 0),
    (85, -11, 0.0045, 0.0045, 0), (85, 191, 0.0045, 0.0045, 0), (85, 15, 0.0045, 0.0045, 0), (85, 165, 0.0045, 0.0045, 0),
]


def front(m):
    w = np.linspace(-np.pi / 2, 1.5 * np.pi, N + 1)  # closed under the chin
    a0, a1 = opening(w), rear(w)
    past = np.array([0, 0.9, 2.6, 5.0, 6.6, 8.2])
    k = np.array([0.0, 0.10, 0.20, 0.31, 0.43, 0.56, 0.70, 0.84, 0.95, 0.985, 1.0])
    a = np.concatenate([a0 + past[:, None] * D, (a0 + 8.2 * D) + (a1 - a0 - 8.2 * D) * k[1:, None]])
    p = shell(a, w[None])
    d = way(a, w[None])
    # Round the lip at the opening and at the rear edge into the thickness.
    under = np.zeros(a.shape)
    under[0], under[1], under[-1], under[-2] = 0.0045, 0.0010, 0.0032, 0.0008
    p = p - under[..., None] * d
    # Then inside, thicker by the foam.
    ai = a0 + (a1 - a0) * np.array([1.0, 0.72, 0.42, 0.18, 0.02])[:, None]
    di = way(ai, w[None])
    deep = np.array([0.0085, 0.0115, 0.0130, 0.0130, 0.0105])[:, None]
    pi = (hull(di) - deep)[..., None] * di
    co, aa = np.concatenate([p, pi]), np.concatenate([a, ai])
    q = np.stack([aa, np.broadcast_to(w, aa.shape), np.concatenate([under, np.broadcast_to(deep, ai.shape)])], -1)
    rows = len(p)
    flat = np.stack([-aa * np.cos(w) * 0.118, aa * np.sin(w) * 0.118], -1)
    m.grid(co[:rows], "shell", "helmet", q[:rows], uv=flat[:rows], cuts=(N // 4, 3 * N // 4))
    m.grid(co[rows - 1 :], "lining", "black", q[rows - 1 :], uv=flat[rows - 1 :], dense=0.45)
    # The lip inward, so that the opening shows a thickness.
    lip = np.stack([co[-1], co[0]])
    m.grid(lip, "lining", "black", np.stack([q[-1], q[0]]), dense=0.5)
    m.weld()
    number = m.piece("shell")
    m.cut(lambda q, co: jawline(unit(co)), lambda f: f["piece"] == number and f["row"] >= 4)
    for f in m.faces:
        if f["piece"] == number and f["row"] >= 4 and jawline(unit(np.mean([m.co[i] for i in f["v"]], 0))) < 0:
            f["zone"] = "helmetTrim"


def back(m):
    """The back plate: a cup over the back of the head, cut higher at the neck."""
    n, w = 28, np.linspace(0, 2 * np.pi, 29)
    s = np.sin(w)
    reach = (np.where(s > 0, 56, 50) + 6 * np.abs(np.cos(w)) ** 3 - 5 * bump(s, -1, 0.35)) * D
    k = np.array([0.02, 0.28, 0.55, 0.78, 0.92, 0.985, 1.0])
    a = reach * k[:, None]
    d = way(np.pi - a, np.pi - w[None])
    r = hull(d) + 0.0035 + 0.003 * bump(a / reach, 0.70, 0.12) - np.array([0, 0, 0, 0, 0, 0.001, 0.004])[:, None]
    co = r[..., None] * d
    q = np.stack([a, np.broadcast_to(w, a.shape), np.zeros(a.shape)], -1)
    flat = np.stack([a * np.cos(w), a * np.sin(w)], -1) * 0.128
    ids = m.grid(co, "plate", "helmet", q, uv=flat, flip=False)
    m.cap(ids[0, :-1], "plate", "helmet", flip=True)
    inner = np.stack([co[-1], co[-1] - 0.006 * d[-1], (r[2] - 0.011)[:, None] * d[2]])
    m.grid(inner, "lining", "black", dense=0.45, flip=False)
    m.weld()


def ribbon(m, path, piece="strap", zone="strap", wide=0.020, thick=0.003, n=7):
    """An elastic strap laid along directions (a, w in degrees) over the shell."""
    d = unit(curve(way(np.array([p[0] for p in path]) * D, np.array([p[1] for p in path]) * D), n))
    lift = np.array([p[2] for p in path])
    lift = np.interp(np.linspace(0, 1, n), np.linspace(0, 1, len(lift)), lift)
    p = (hull(d) + lift)[:, None] * d
    side = unit(np.cross(np.gradient(p, axis=0), d))
    w, h = wide / 2, thick
    body = np.stack([p + side * a + d * b for a, b in ((-w, -h), (-w, 0), (w, 0), (w, -h))], 1)
    q = np.stack([np.repeat(lengths(p)[:, None], 4, 1), np.broadcast_to([-w, -w, w, w], body.shape[:2]), np.zeros(body.shape[:2])], -1)
    m.tube(body, piece, zone, q, cuts=[0], dense=0.9)


def cage(m):
    """Cat-eye: two open eyes on both sides of a double middle bar, a close grid under them."""

    def on(x, u, over=0.0):
        """A point of the cage seen from the front (meters): the shell's plain form, bulged ahead of the mouth."""
        x, u = np.broadcast_arrays(np.asarray(x, float), np.asarray(u, float))
        f = 0.156 - 0.036 * (np.abs(x) / 0.085) ** 2.3 - 0.030 * (np.maximum(u + 0.035, 0) / 0.085) ** 1.6 - 0.008 * (np.maximum(-0.05 - u, 0) / 0.055) ** 2
        return np.stack([x, f + 0.006 + over, u], -1)

    def rim(w):
        a = opening(w) + 2.9 * D
        return shell(a, w) + 0.0030 * way(a, w)

    w = np.linspace(0, 2 * np.pi, 45)[:-1]
    frame = rim(w)
    m.rod(frame, 0.0029, "cage", "cage", sides=6, up=unit(frame), closed=True)

    def bar(points, n, radius=0.0023):
        """A bar that ends on the frame: the last points are pulled to the nearest place of it."""
        p = curve(np.array([on(*q) for q in points]), n)
        fine = rim(np.linspace(0, 2 * np.pi, 720))
        ends = [fine[np.argmin(np.linalg.norm((fine - e)[:, [0, 2]], axis=1))] for e in (p[0], p[-1])]
        k = np.linspace(0, 1, n)[:, None]
        p = p + (ends[0] - p[0]) * np.clip(1 - 3.2 * k, 0, 1) ** 1.6 + (ends[1] - p[-1]) * np.clip(3.2 * k - 2.2, 0, 1) ** 1.6
        m.rod(p, radius, "cage", "cage", sides=5, up=unit(p), caps=False)

    # The eyes: one bar sweeps from the brow beside the nose, under the eye, up to the temple.
    for s in (1, -1):
        bar([(s * 0.0085, 0.052), (s * 0.0080, 0.024), (s * 0.0125, 0.000), (s * 0.034, -0.0165), (s * 0.060, -0.0125), (s * 0.090, 0.012)], 15, 0.0026)
        bar([(s * 0.036, -0.0165), (s * 0.035, -0.045), (s * 0.031, -0.075), (s * 0.027, -0.108)], 8)
        bar([(s * 0.061, -0.0125), (s * 0.0585, -0.045), (s * 0.053, -0.098)], 7)
    bar([(0.0, -0.011), (0.0, -0.045), (0.0, -0.075), (0.0, -0.110)], 8)
    for u, x in ((-0.0125, 0.0), (-0.034, 0.090), (-0.0545, 0.085), (-0.0755, 0.076)):
        if x:
            bar([(-x, u + 0.004), (-x * 0.5, u - 0.001), (0, u - 0.003), (x * 0.5, u - 0.001), (x, u + 0.004)], 13)
        else:
            p = curve(np.array([on(-0.0125, -0.001), on(0, -0.0085), on(0.0125, -0.001)]), 5)
            m.rod(p, 0.0023, "cage", "cage", sides=5, up=unit(p), caps=False)


def clips(m):
    """Four plates with a screw hold the cage."""
    for deg in (28, 152, -28, 208):
        w = deg * D
        a = opening(np.array(w)) + np.array([1.6, 7.6]) * D
        ends = shell(a, np.full(2, w)) + way(a, np.full(2, w)) * np.array([[0.0062], [0.0030]])
        out = way(a[:1], np.array([w]))[0]
        m.rod(curve(np.vstack([ends[0], ends.mean(0) + out * 0.0014, ends[1]]), 4), 0.0068, "clip", "steel", sides=6, up=out, flat=0.28)


def make():
    m = Part("mask")
    front(m)
    back(m)
    cage(m)
    clips(m)
    # Five straps between shell and plate.
    ribbon(m, [(98, 90, 0.0065), (112, 90, 0.0045), (122, 90, 0.0055), (134, 90, 0.0085)], wide=0.024)
    for s in (0, 1):
        turn = lambda w: 180 - w if s else w
        ribbon(m, [(90, turn(30), 0.0060), (106, turn(30), 0.0045), (118, turn(31), 0.0050), (130, turn(33), 0.0085)])
        ribbon(m, [(90, turn(-22), 0.0095), (104, turn(-20), 0.0050), (116, turn(-16), 0.0050), (130, turn(-10), 0.0085)])
    return m


def weights(own, q, piece, pieces):
    return {"head": 1.0}


def exact(world, own, q):
    """Puts the shell's new vertices on the sculpted surface; lips, straps, cage stay where they are."""
    r = np.linalg.norm(own, axis=1)
    d = own / r[:, None]
    a, w = np.arccos(np.clip(d[:, 1], -1, 1)), np.arctan2(d[:, 2], d[:, 0])
    w = np.where(w < -np.pi / 2, w + 2 * np.pi, w)
    should = hull(d) + sculpt(a, w)
    on = (q[:, 2] == 0) & (a > opening(w) + 2 * D) & (a < rear(w) - 0.4 * D) & (np.abs(should - r) < 0.0035) & (np.abs(q[:, 0] - a) < 0.03)
    return world + ((should - r) * on)[:, None] * (d @ np.array(AXES))
