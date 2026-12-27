"""The cartoon head: a face under a helmet, with a cage or a visor, and the goalie's mask.

Own frame, meters: x to the figure's left, y ahead, z up through the crown; its middle lies between the eyes, well inside the head.
"""
import numpy as np

from cartoon_form import FRAME, Thing, along, ease, bump, place, spline, tube, unit, wheel

H = FRAME["head"]
SIDE = np.array([1.0, 0, 0])
MIDDLE = H["at"] + H["along"] * 0.102 + H["ahead"] * 0.012
F = (MIDDLE, SIDE, H["ahead"], H["along"])
HEAD = {"head": 1.0}
LARGE = 1.17  # the finished head is this much larger than drawn, around a point in the throat
THROAT = MIDDLE - H["along"] * 0.125 - H["ahead"] * 0.03


def out_of(p):
    """Room to own frame, as drawn."""
    return np.stack([(p - MIDDLE) @ a for a in F[1:]], -1)


def put(q):
    q = np.asarray(q, float)
    return place(F, q[..., 0], q[..., 1], q[..., 2])


# ---- the face ------------------------------------------------------------------------------------------------------------------
EYE = np.array([0.0490, 0.0865, 0.004])  # the left one; the right one is its mirror
BALL = np.array([0.0430, 0.036, 0.0510])


def join(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b * (1 - h) + a * h - k * h * (1 - h)


def egg(p, at, r):
    q = (p - at) / r
    n = np.linalg.norm(q, axis=-1)
    return (n - 1) * np.min(r)


def bar(p, a, b, ra, rb):
    a, b = np.array(a), np.array(b)
    t = np.clip(((p - a) @ (b - a)) / ((b - a) @ (b - a)), 0, 1)
    return np.linalg.norm(p - a - t[..., None] * (b - a), axis=-1) - (ra + (rb - ra) * t)


def head_form(p):
    """Under 0 inside the head. Both sides the same."""
    p = p * np.array([1, 1, 1.0])
    p[..., 0] = np.abs(p[..., 0])
    d = egg(p, [0, -0.012, 0.035], np.array([0.122, 0.137, 0.138]))
    d = join(d, egg(p, [0, 0.022, -0.062], np.array([0.101, 0.100, 0.082])), 0.05)
    d = join(d, bar(p, [0, 0.086, -0.114], [0.022, 0.078, -0.112], 0.034, 0.030), 0.045)
    d = join(d, egg(p, [0.062, 0.070, -0.054], np.array([0.042, 0.044, 0.036])), 0.045)
    d = join(d, bar(p, [0.02, 0.102, 0.070], [0.082, 0.076, 0.066], 0.022, 0.020), 0.035)
    # Sockets, then the nose between them.
    d = -join(-d, egg(p, EYE + [0, 0.040, 0], BALL * [1.06, 1.0, 1.06]), 0.014)
    nose = join(bar(p, [0, 0.106, 0.012], [0, 0.141, -0.032], 0.010, 0.0235), egg(p, [0.019, 0.129, -0.036], np.array([0.0125, 0.014, 0.011])), 0.012)
    d = join(d, nose, 0.016)
    return d


def cast(way, form, far=0.30):
    """The outermost point of the form in each direction from the middle."""
    hi = np.full(way.shape[:-1], far)
    lo = np.zeros_like(hi)
    for t in np.linspace(far, 0, 90):
        inside = form(way * t) < 0
        lo = np.where((lo == 0) & inside, t, lo)
    hi = lo + far / 89
    for _ in range(12):
        m = (lo + hi) / 2
        inside = form(way * m[..., None]) < 0
        lo, hi = np.where(inside, m, lo), np.where(inside, hi, m)
    return way * lo[..., None]


def turned(az, polar):
    """Directions: az from the front toward the left, polar from the crown."""
    return np.stack([np.sin(az) * np.sin(polar), np.cos(az) * np.sin(polar), np.cos(polar)], -1)


def grin(k):
    """The mouth's upper and lower edge at k, -1 to 1 from corner to corner: a crooked grin. Also where k lies, across."""
    room = np.sqrt(np.clip(1 - k**2, 0, 1))
    line = -0.0765 + 0.0095 * k**2 + 0.0022 * k
    return 0.004 + 0.042 * k, line + 0.0045 * room, line - 0.0160 * room * (1 + 0.15 * k)


def front_of(x, z):
    """The face's surface straight ahead of a place."""
    x, z = np.broadcast_arrays(np.asarray(x, float), np.asarray(z, float))
    lo, hi = np.full(x.shape, 0.05), np.full(x.shape, 0.20)
    for _ in range(30):
        m = (lo + hi) / 2
        inside = head_form(np.stack([x, m, z], -1)) < 0
        lo, hi = np.where(inside, m, lo), np.where(inside, hi, m)
    return lo


def skin():
    t = Thing("skin")
    cols = 40
    k = np.arange(cols) / cols * 2 - 1  # columns crowd toward the front
    az = np.pi * (0.52 * k + 0.48 * k**3 * np.sign(k) ** 2)
    rows = np.radians(np.r_[10, 32, 50, 60, 67, 73, 79, 85, 90, 95, 100, 105, 110, 115, 120, 125, 130, 136, 143, 151, 160, 170])
    A, B = np.meshgrid(az, rows)
    q = cast(turned(A, B), lambda p: head_form(p.copy()))
    mid = (q + np.roll(q, -1, 1)) / 2

    def bare(i, j):
        """Cropped hair at the temples, along the net."""
        a = np.concatenate([mid, mid[-1:]])[i : i + 2, j].mean(0)
        return "own" if a[1] < 0.030 and a[2] > -0.045 or a[2] > 0.100 else "skin"

    t.grid(put(q), bare, HEAD, "face", density=1.6, wide=0.52)
    # The mouth is a piece of its own, so that teeth stay white on every skin.
    k = np.sin(np.linspace(-1, 1, 15) * np.pi / 2)
    x, top, low = grin(k)
    rows = []
    for v, wide, over in ((0, 1.13, -0.004), (0, 1.09, 0.0012), (0.10, 1.0, 0.0022), (0.5, 1.0, 0.0026), (0.90, 1.0, 0.0022), (1, 1.09, 0.0012), (1, 1.13, -0.004)):
        z = top + (low - top) * v
        z = z + (0.0020 if v == 0 else -0.0020 if v == 1 else 0) * (wide - 1) / 0.09 * np.sqrt(np.clip(1.02 - k**2, 0, 1))
        at = 0.004 + (x - 0.004) * (1 + (wide - 1) * 0.5)
        rows.append(np.stack([at, front_of(at, z) + over, z], -1))
    t.grid(put(np.array(rows)), "own", HEAD, "mouth", density=3.0, closed=False, poles=(False, False), outward=False)
    n = 6 * 14
    co, f = np.vstack(t.co), t.faces[-n // 2]
    if np.cross(co[f[1]] - co[f[0]], co[f[2]] - co[f[0]]) @ H["ahead"] < 0:
        t.faces[-n:], t.uv[-n:] = [a[::-1] for a in t.faces[-n:]], [a[::-1] for a in t.uv[-n:]]
    neck = [(-0.046, -0.085, 0.074), (-0.054, -0.14, 0.073), (-0.066, -0.19, 0.078), (-0.080, -0.232, 0.088)]
    st = [(put([0, y + 0.012, z]), SIDE, H["ahead"], r * 1.05, r, 2.1) for y, z, r in neck]
    g = tube(st, 5, 16, (0.02, 0.01), caps=1)

    def w(p):
        z = out_of(p)[:, 2]
        up, low = ease(-0.17, -0.09, z), ease(-0.20, -0.27, z)
        return {"head": up, "neck": np.clip(1 - up - low, 0, 1), "upperChest": low}

    t.grid(g, "skin", w, "neck", density=0.7)
    for s in (1, -1):
        m = np.array([s, 1, 1])
        # The ball, as a polar net around its own axis, so that the iris is round and sharp.
        polar, turn = np.radians([4, 16, 32, 54, 80, 106]), np.arange(16) / 16 * 2 * np.pi
        P, U = np.meshgrid(polar, turn, indexing="ij")
        ball = EYE + BALL * np.stack([np.sin(P) * np.cos(U), np.cos(P), np.sin(P) * np.sin(U)], -1)
        t.grid(put(ball * m), "own", HEAD, "eye", density=2.2, poles=(True, False), disc=True)
        # The upper lid: a thick shell over the ball, low toward the nose: he means it.
        a = np.radians(np.linspace(-92, 92, 13))
        edge = np.radians(40 + 7 * np.sin(a) - 9 * np.abs(np.sin(a)) ** 3)
        rows_ = []
        for rise, big in ((-0.10, 1.0), (-0.07, 1.085), (0.02, 1.13), (0.35, 1.135), (0.75, 1.12), (1.0, 1.0)):
            e = edge + (np.radians(88) - edge) * max(rise, 0) + min(rise, 0)
            rows_.append(EYE + BALL * big * np.stack([np.cos(e) * np.sin(a), np.cos(e) * np.cos(a), np.sin(e)], -1))
        t.grid(put(np.array(rows_) * m), "skin", HEAD, "lid", density=1.2, closed=False, poles=(False, False), outward=False)
        lid = t.faces[-(5 * 12) :]
        co = np.vstack(t.co)
        f = lid[30]
        if np.cross(co[f[1]] - co[f[0]], co[f[2]] - co[f[0]]) @ H["ahead"] < 0:
            t.faces[-60:] = [x[::-1] for x in lid]
            t.uv[-60:] = [x[::-1] for x in t.uv[-60:]]
        # A brow like a brush stroke.
        path = np.array([[0.015, 0.128, 0.0605], [0.034, 0.133, 0.0715], [0.058, 0.125, 0.0790], [0.082, 0.102, 0.0775], [0.099, 0.077, 0.066]]) * m
        g = tube(along(put(path), [0.0085, 0.012, 0.0125, 0.0105, 0.006], [0.007, 0.009, 0.009, 0.008, 0.005], 2.3, up=H["ahead"]), 7, 7, (0.005, 0.006), caps=1)
        t.grid(g, "own", HEAD, "brow")
    # The flow: locks from under the helmet, flicked up at the ends.
    for turn, long, wide, flick in ((-126, 0.90, 0.034, 1.1), (-150, 1.12, 0.043, 1.0), (-176, 1.20, 0.048, 0.8), (158, 0.98, 0.036, 1.2), (138, 1.16, 0.042, 1.0), (118, 0.86, 0.030, 1.1)):
        a = np.radians(turn)
        o, by = np.array([np.sin(a), np.cos(a), 0]), np.array([np.cos(a), -np.sin(a), 0])
        path = [o * out + by * aside + [0, -0.014, down * long] for out, aside, down in ((0.116, 0, 0.0), (0.127, 0.003, -0.052), (0.124, 0.002, -0.100), (0.134 + 0.006 * flick, -0.006, -0.134), (0.146 + 0.024 * flick, -0.016, -0.146))]
        g = tube(along(put(np.array(path)), [wide * k for k in (0.9, 1.0, 0.95, 0.66, 0.20)], [0.022, 0.026, 0.024, 0.017, 0.006], 2.2, up=put(o) - MIDDLE), 6, 8, (0.01, 0.006), caps=1)
        t.grid(g, "own", HEAD, "hair", density=0.6)
    return t.scaled(THROAT, LARGE)


# ---- helmet, cage, visor ----------------------------------------------------------------------------------------------------
SHELL = np.array([0, -0.014, 0.022])
SIZE = np.array([0.152, 0.180, 0.182])


def shell(way, size=SIZE, p=2.35):
    """How far the shell is from its middle, that way."""
    return 1 / (np.abs(way / size) ** p).sum(-1) ** (1 / p)


RIM = np.array([0.094, 0.092, 0.083, 0.052, -0.035, -0.070, -0.066, -0.040, -0.030, -0.030])  # heights of the rim, every 20 degrees from the front


def helmet():
    t = Thing("helmet")
    cols = 36
    az = np.arange(cols) / cols * 2 * np.pi
    deg = np.degrees(np.minimum(az, 2 * np.pi - az))
    rim = spline(RIM, deg / 20) - SHELL[2]
    # The polar angle at which the shell reaches the rim's height.
    lo, hi = np.zeros(cols), np.full(cols, np.pi)
    for _ in range(30):
        m = (lo + hi) / 2
        w = turned(az, m)
        above = (w[:, 2] * shell(w)) > rim
        lo, hi = np.where(above, m, lo), np.where(above, hi, m)
    end = lo
    rows = []
    share = np.array([0.06, 0.18, 0.31, 0.44, 0.56, 0.67, 0.78, 0.875, 0.955])
    for v in share:
        w = turned(az, end * v)
        q = w * shell(w)[:, None]
        n = unit(q / SIZE**2)
        # A raised band runs over the head, a step runs round above the rim.
        crest = bump(q[:, 0], 0, 0.052) * ease(0.0, 0.08, q[:, 2])
        rows.append(SHELL + q + n * (0.0085 * crest + 0.006 * ease(0.86, 0.95, v))[:, None])
    w = turned(az, end)
    q = w * shell(w)[:, None]
    n = unit((q / SIZE**2) * [1, 1, 0.3])
    down = np.array([0, 0, -1.0])
    for o, d in ((0.0070, 0.004), (0.0045, 0.0105), (-0.004, 0.0115), (-0.012, 0.004), (-0.014, -0.03)):
        rows.append(SHELL + q + n * o + down * d)
    t.grid(put(np.array(rows)), lambda i, j: "helmetTrim" if i >= 9 else "helmet", HEAD, "shell", poles=(True, False), density=0.9)

    def pill(at, way, a, b, zone, deep=0.0012, p=2.2):
        """A soft lozenge lying on the shell. at: a direction; way: its long axis, roughly."""
        w = unit(np.asarray(at, float))
        q = w * shell(w)
        n = unit(q / SIZE**2)
        q = q + n * 0.0085 * float(bump(q[0], 0, 0.052) * ease(0.0, 0.08, q[2]))
        x = np.asarray(way, float)
        x = unit(x - n * (x @ n))
        y = np.cross(n, x)
        base = SHELL + q
        st = [(put(base + n * h), sum(x[i] * F[i + 1] for i in range(3)), sum(y[i] * F[i + 1] for i in range(3)), a * s, b * s, p) for h, s in ((-0.010, 1), (deep, 0.96))]
        t.grid(tube(st, 2, 12, (0.001, 0.0004), caps=1), zone, HEAD, "pill", density=0.8)

    for s in (1, -1):
        # Slots over the head, the ear's hole, the bolts of the cage.
        pill([s * 0.62, 0.55, 0.80], [0.15 * s, 1, -0.5], 0.030, 0.0105, "helmetTrim")
        pill([s * 0.78, 0.0, 0.80], [0, 1, 0], 0.032, 0.0105, "helmetTrim")
        pill([s * 0.62, -0.62, 0.72], [-0.15 * s, 1, 0.6], 0.030, 0.0105, "helmetTrim")
        pill([s * 1.0, -0.13, -0.36], [0, 0.1, 1], 0.022, 0.0165, "black")
        pill([s * 0.88, 0.62, 0.30], [0, 1, 0], 0.0095, 0.0095, "steel", 0.006, 2)
    pill([0, 1, 0.78], [1, 0, 0], 0.026, 0.0095, "helmetTrim")
    pill([0, -1, 0.35], [1, 0, 0], 0.030, 0.0085, "helmetTrim")
    pill([0, -1, 0.02], [1, 0, 0], 0.030, 0.0085, "helmetTrim")
    return t.scaled(THROAT, LARGE)


def bowl(az, z, out=0.0):
    """The surface the cage lies on: az from the front in degrees, height in the head's frame."""
    a = np.radians(az)
    at = [-0.16, -0.12, -0.06, 0.0, 0.05, 0.10]
    k = np.interp(z, at, np.arange(6))
    ahead, wide = spline(np.array([0.150, 0.182, 0.203, 0.206, 0.201, 0.186]), k) + out, spline(np.array([0.100, 0.128, 0.148, 0.154, 0.155, 0.154]), k) + out
    return np.stack([wide * np.sign(np.sin(a)) * np.abs(np.sin(a)) ** 0.9, ahead * np.sign(np.cos(a)) * np.abs(np.cos(a)) ** 0.9, z], -1)


def bars(t, lines, r, sides=6, zone="cage"):
    for path in lines:
        path = put(np.array(path))
        t.grid(tube(along(path, r, r, 2.0, up=H["ahead"] * 0.3 + H["along"] + SIDE * 0.2), len(path), sides, (0.002, 0.002), caps=1), zone, HEAD, "bar", density=0.5)


def cage():
    t = Thing("cage")
    # The frame: over the brow, down the cheeks, round the chin.
    a = np.r_[np.linspace(-78, 78, 13), 84, 86, 80, 66, 48, 25, 0, -25, -48, -66, -80, -86, -84]
    z = np.r_[np.full(13, 0.100), 0.080, 0.035, -0.015, -0.068, -0.108, -0.134, -0.141, -0.134, -0.108, -0.068, -0.015, 0.035, 0.080]
    g = wheel(put(bowl(a, z)), 0.0088, 7)
    g = np.concatenate([g, g[:1]])
    t.grid(g, "cage", HEAD, "bar", poles=(False, False), density=0.5)
    r = 0.0066
    low = lambda az: np.interp(abs(az), [0, 25, 48, 66, 80], [-0.141, -0.134, -0.108, -0.068, -0.015])
    lines = [bowl(np.linspace(-79, 79, 13), np.full(13, -0.040)), bowl(np.linspace(-56, 56, 9), np.full(9, -0.090))]
    lines += [bowl(np.full(8, float(az)), np.linspace(0.100, low(az), 8)) for az in (-48, 0, 48)]
    lines += [bowl(np.full(4, float(az)), np.linspace(-0.040, low(az), 4)) for az in (-23, 23)]
    bars(t, lines, r)
    chin(t)
    return t.scaled(THROAT, LARGE)


def chin(t):
    """The cup the chin rests in."""
    st = [(put([0, y, z]), SIDE, sum(np.array([0, c, s])[i] * F[i + 1] for i in range(3)), a, b, 2.6) for y, z, a, b, c, s in ((0.128, -0.104, 0.036, 0.011, 0.95, 0.3), (0.129, -0.126, 0.044, 0.013, 0.9, 0.45), (0.108, -0.150, 0.042, 0.013, 0.6, 0.8), (0.074, -0.160, 0.032, 0.011, 0.1, 1.0))]
    t.grid(tube(st, 7, 12, (0.008, 0.008), caps=2), "white", HEAD, "cup")


def strap():
    t = Thing("strap")
    chin(t)
    for s in (1, -1):
        path = np.array([[0.138, -0.004, -0.058], [0.128, 0.040, -0.098], [0.092, 0.080, -0.130], [0.036, 0.116, -0.138]]) * [s, 1, 1]
        t.grid(tube(along(put(path), 0.0035, 0.010, 3.0, up=H["along"]), 7, 8, (0.002, 0.002), caps=1), "strap", HEAD, "strap")
    return t.scaled(THROAT, LARGE)


def visor():
    t = Thing("visor")
    cols, a = 17, np.linspace(-76, 76, 17)
    top, low = np.full(cols, 0.098), -0.026 - 0.010 * np.cos(np.radians(a)) + 0.045 * ease(48, 76, np.abs(a))
    outer = [bowl(a, top + (low - top) * v, 0.004) for v in (0, 0.33, 0.66, 0.94, 1.0)]
    inner = [bowl(a, top + (low - top) * v, -0.001) for v in (1.0, 0.94, 0.66, 0.33, 0)]
    # Closed: the outer face down and the inner one up, as one loop around the lower edge, and shut at both sides.
    g = np.array(outer + inner)
    ends = [np.repeat(g[:, k].reshape(2, 5, 3).mean(0)[None], 1, 0) for k in (0, -1)]
    for k, e in zip((0, -1), ends):
        g[:5, k] = e[0]
        g[5:, k] = e[0][::-1]
    g = np.concatenate([g, g[:1]])
    t.grid(put(g), "own", HEAD, "visor", closed=False, poles=(False, False), density=0.3, outward=False)
    co = np.vstack(t.co)
    f = t.faces[20]
    if np.cross(co[f[1]] - co[f[0]], co[f[2]] - co[f[0]]) @ H["ahead"] < 0:
        t.faces, t.uv = [x[::-1] for x in t.faces], [x[::-1] for x in t.uv]
    return t.scaled(THROAT, LARGE)


# ---- the goalie's mask --------------------------------------------------------------------------------------------------------
BIG = np.array([0.180, 0.212, 0.206])
BIG_AT = np.array([0, 0.0, 0.004])


def mask_point(psi, phi, lift=0.0):
    """psi: round the way ahead, from the left side upward; phi: away from the way ahead."""
    w = np.stack([np.sin(phi) * np.cos(psi), np.cos(phi), np.sin(phi) * np.sin(psi)], -1)
    q = w * shell(w, BIG, 2.3)[..., None]
    n = unit(q / BIG**2)
    x, y, z = q[..., 0], q[..., 1], q[..., 2]
    # The jaw comes forward, the brow and the crown carry a ridge, the cheeks are cut in.
    more = 0.016 * ease(-0.05, -0.13, z) * ease(0.02, 0.12, y) + 0.010 * ease(0.050, 0.034, np.abs(x)) * ease(0.05, 0.11, z)
    more -= 0.011 * bump(z, -0.055, 0.034) * ease(0.02, 0.09, y) * ease(0.09, 0.13, np.abs(x))
    # Behind and below it is cut short, so that the hair comes out.
    tuck = 0.30 * ease(-0.02, -0.10, z) * ease(0.06, -0.06, y)
    return BIG_AT + q * (1 - tuck[..., None] * [0.6, 1, 0.55]) + n * (np.asarray(more) + lift)[..., None]


def opening(psi):
    """How far from the way ahead the opening's edge is."""
    c, s = np.cos(psi), np.sin(psi)
    x, z = 0.122, np.where(s > 0, 0.088, 0.108)
    r = 1 / ((np.abs(c / x) ** 2.7 + np.abs(s / z) ** 2.7) ** (1 / 2.7))
    return np.arctan2(r, 0.172)


def mask():
    t = Thing("mask")
    cols = 40
    psi = np.arange(cols) / cols * 2 * np.pi
    edge = opening(psi)
    rows = [mask_point(psi, edge + 0.02, -0.040), mask_point(psi, edge, -0.006), mask_point(psi, edge + 0.008, 0.007), mask_point(psi, edge + 0.055, 0.009), mask_point(psi, edge + 0.075, 0.001)]
    for v in (0.10, 0.20, 0.32, 0.45, 0.58, 0.71, 0.84, 0.95):
        rows.append(mask_point(psi, edge + (np.pi - edge) * v, 0.0))
    g = np.array(rows)
    mid = lambda i, j: (g[i, j] + g[min(i + 1, len(g) - 1), (j + 1) % cols]) / 2

    def zone(i, j):
        if i < 4:
            return "padTrim"
        x, y, z = mid(i, j)
        a = np.degrees(psi[j] + np.pi / cols) % 360
        if i >= 9:
            return "helmet"
        # Flashes from the opening's corners back over the temples and the jaw.
        return "padTrim" if min(abs(a - k) for k in (28, 152)) < 13 or min(abs(a - k) for k in (214, 326)) < 9 else "helmet"

    t.grid(put(g), zone, HEAD, "mask", poles=(False, True), density=0.8)
    # The cage: bold bars with two wide eyes.
    q = lambda x, z, out=0.0: _on(np.asarray(x, float), np.asarray(z, float), out)
    loop = mask_point(psi[::2], edge[::2] - 0.02, 0.002)
    w = wheel(put(loop), 0.0085, 7)
    t.grid(np.concatenate([w, w[:1]]), "cage", HEAD, "bar", poles=(False, False), density=0.5)
    n = 9
    lines = [q(np.linspace(-0.118, 0.118, n), -0.040 + 0 * np.arange(n)), q(np.linspace(-0.105, 0.105, n), -0.074 + 0 * np.arange(n)), q(np.zeros(8), np.linspace(0.086, -0.104, 8))]
    lines += [q(np.full(4, x), np.linspace(-0.040, -0.098, 4)) for x in (-0.048, 0.048, -0.086, 0.086)]
    lines += [q(np.array([s * 0.088, s * 0.094, s * 0.098]), np.array([0.078, 0.02, -0.04])) for s in (1, -1)]
    bars(t, lines, 0.0068)
    # The harness: a band round the back, and the plate that hangs before the throat.
    a = np.radians(np.linspace(62, 298, 13))
    way = np.stack([np.sin(a), np.cos(a), 0.10 + 0 * a], -1)
    path = [mask_point(np.arctan2(w[2], w[0]), np.arccos(w[1] / np.linalg.norm(w)), 0.002) for w in way]
    t.grid(tube(along(put(np.array(path)), 0.0045, 0.013, 3.0, up=H["along"]), 13, 8, (0.002, 0.002), caps=1), "black", HEAD, "strap")
    st = [(put([0, y, z]), SIDE, H["ahead"], a_, 0.0065, 3.0) for y, z, a_ in ((0.128, -0.190, 0.066), (0.142, -0.215, 0.074), (0.146, -0.245, 0.066), (0.140, -0.272, 0.044))]
    t.grid(tube(st, 5, 14, (0.003, 0.004), caps=1), "white", HEAD, "plate")
    return t.scaled(THROAT, LARGE)


def _on(x, z, out=0.0):
    """The point of the mask's surface straight ahead of (x, z), brought a little out."""
    r = np.hypot(x, z)
    psi = np.arctan2(z, x)
    lo, hi = np.zeros_like(r), np.full_like(r, np.pi / 2)
    for _ in range(24):
        m = (lo + hi) / 2
        q = mask_point(psi, m)
        far = np.hypot(q[..., 0], q[..., 2] - BIG_AT[2]) > r
        lo, hi = np.where(far, lo, m), np.where(far, m, hi)
    return mask_point(psi, lo, 0.004 + out)
