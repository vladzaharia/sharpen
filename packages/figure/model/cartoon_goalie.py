"""The cartoon goalie's own gear: huge leg pad, big catcher, blocker. The mask is in cartoon_head.py."""
import numpy as np

from cartoon_form import J, Thing, along, band, bump, dome, ease, loft, oval, place, tube, unit
from cartoon_gear import fingers, hand, thumb

X = np.array([1.0, 0, 0])
ANKLE, KNEE = J["leftFoot"], J["leftLowerLeg"]
UP = unit(KNEE - ANKLE)
AHEAD = unit(np.cross(X, UP)) * np.sign(np.cross(X, UP) @ [0, -1, 0])
LONG = 0.735  # down the face, from the top of the rise to the toe


def _path():
    """The middle line of the face, seen from the side: the rise, the straight shin, the bend over the skate."""
    s = np.linspace(0, LONG, 700)
    a = np.radians(-9 + 9 * ease(0.16, 0.36, s) + 56 * ease(0.405, 0.60, s))
    step = s[1] - s[0]
    return s, 0.712 - np.cumsum(np.cos(a)) * step, 0.170 + np.cumsum(np.sin(a)) * step, a


S, PT, PD, PA = _path()


def face(x, s, h):
    """A point by its place across and down the pad's face and its height over it."""
    x, s, h = np.broadcast_arrays(np.asarray(x, float), np.asarray(s, float), np.asarray(h, float))
    a = np.interp(s, S, PA)
    past = np.maximum(s - LONG, 0) + np.minimum(s, 0)
    t, d = np.interp(s, S, PT) + h * np.sin(a) - past * np.cos(a), np.interp(s, S, PD) + h * np.cos(a) + past * np.sin(a)
    return place((ANKLE + X * 0.002, X, UP, AHEAD), x, t, d)


def slab(rows, cols, ends=0.02):
    """rows: (s, middle across, middle height, half width, half thickness, squareness). Closed at both ends."""
    g = []
    first, last = rows[0], rows[-1]
    w = np.linspace(0, np.pi / 2, 4)[1:]
    grown = [(first[0] - ends * np.sin(k), first[1], first[2], first[3] - ends * (1 - np.cos(k)) * 0.98, first[4] * max(np.cos(k), 0.05), first[5]) for k in w[::-1]] + list(rows)
    grown += [(last[0] + ends * np.sin(k), last[1], last[2], last[3] - ends * (1 - np.cos(k)) * 0.98, last[4] * max(np.cos(k), 0.05), last[5]) for k in w]
    for s, x, h, a, b, p in grown:
        o = oval(cols, a, b, p)
        g.append(face(x + o[:, 0], s, h + o[:, 1]))
    return np.array(g)


def pad():
    t = Thing("leftPad")

    def give(p):
        s = 0.712 - (p - ANKLE) @ UP
        low = ease(0.10, -0.04, (p - ANKLE) @ UP)
        thigh = 0.30 * ease(0.27, 0.05, s)
        return {"leftLowerLeg": 1 - thigh - 0.4 * low, "leftUpperLeg": thigh, "leftFoot": 0.4 * low}

    s = np.array([0.02, 0.055, 0.065, 0.135, 0.15, 0.205, 0.27, 0.335, 0.37, 0.41, 0.425, 0.495, 0.51, 0.54, 0.555, 0.59, 0.625, 0.655, 0.665, 0.711])
    trim = {(0.065, 0.135), (0.425, 0.495), (0.51, 0.54), (0.665, 0.711)}
    rows = [(k, 0.0, -0.040 + 0.010 * ease(0.60, 0.75, k), 0.150 + 0.012 * bump(k, 0.28, 0.14) - 0.010 * ease(0.60, LONG, k), 0.046 - 0.012 * ease(0.60, 0.75, k), 4.5) for k in s]
    name = lambda i, j: "padTrim" if any(abs(s[int(np.clip(i - 3, 0, len(s) - 1))] - a) < 1e-6 for a, _ in trim) else "pad"
    t.grid(slab(rows, 22, 0.024), name, give, "pad")
    # The fat roll down the outside, pinched at the knee and over the skate; a thin one inside.
    s = np.array([0.045, 0.10, 0.17, 0.215, 0.235, 0.26, 0.31, 0.36, 0.385, 0.41, 0.47, 0.53, 0.55, 0.57, 0.595, 0.62, 0.64])
    pinch = 1 - 0.42 * bump(s, 0.232, 0.016) - 0.42 * bump(s, 0.385, 0.016) - 0.42 * bump(s, 0.572, 0.018)
    t.grid(slab([(k, 0.116, 0.014, 0.043 * (0.5 + 0.5 * q), 0.044 * q, 2.3) for k, q in zip(s, pinch)], 12, 0.03), "pad", give, "roll")
    t.grid(slab([(k, -0.140, 0.004, 0.020, 0.022 * q, 2.2) for k, q in zip(s[::2], pinch[::2])], 9, 0.02), "padTrim", give, "roll")
    # Three rolls across the knee.
    for k, r in ((0.262, 0.026), (0.309, 0.028), (0.356, 0.026)):
        x = np.array([-0.108, -0.085, -0.02, 0.045, 0.064])
        mid = face(x, k, 0.006)
        down, out = face(0, k + 0.01, 0) - face(0, k - 0.01, 0), face(0, k, 0.01) - face(0, k, 0)
        st = [(mid[i], down, out, r * 0.93, 0.030 * (0.92 if i in (0, 4) else 1), 2.3) for i in range(5)]
        t.grid(tube(st, 5, 10, (0.016, 0.016), caps=1), "padTrim" if r > 0.027 else "pad", give, "roll")
    # Straps round the calf, from edge to edge behind the leg.
    for up in (0.36, 0.25, 0.145):
        a = np.radians(np.linspace(-108, 108, 13)) + np.pi
        r = 0.118 - 0.022 * ease(0.36, 0.14, up)
        d = np.interp(up, PT[::-1], PD[::-1]) - 0.07
        path = [ANKLE + UP * up + X * (np.sin(k) * (r + 0.012)) + AHEAD * (np.cos(k) * (r + 0.004) + d * 0.35) for k in a]
        t.grid(tube(along(path, 0.0055, 0.016, 3.0, up=UP), 10, 6, (0.002, 0.002), caps=1), "black", give, "strap", density=0.6)
    return t


def blocker():
    t = Thing("rightBlocker")
    H = hand("right")
    rigid = {"rightHand": 1.0}
    lean = np.radians(16)
    tall, half = 0.440, 0.140

    def board(x, s, h):
        """x across, + toward the finger tips; s down from the top; h over the face."""
        x, s, h = np.broadcast_arrays(np.asarray(x, float), np.asarray(s, float), np.asarray(h, float))
        y = 0.215 - s
        z = -0.086 - h + 2.0 * np.maximum(0.13 - s, 0) ** 2 + 0.9 * x**2
        return place(H, 0.045 + x * np.cos(lean) + y * np.sin(lean), -x * np.sin(lean) + y * np.cos(lean), z)

    s = np.array([0.024, 0.075, 0.085, 0.15, 0.16, 0.185, 0.195, 0.25, 0.31, 0.32, 0.385, 0.395, tall - 0.024])
    trim = {2, 4, 9}
    g = []
    w = np.linspace(0, np.pi / 2, 4)[1:]
    rows = [(s[0] - 0.024 * np.sin(k), half - 0.03 * (1 - np.cos(k)), 0.026 * max(np.cos(k), 0.05)) for k in w[::-1]] + [(k, half, 0.026) for k in s] + [(s[-1] + 0.024 * np.sin(k), half - 0.03 * (1 - np.cos(k)), 0.026 * max(np.cos(k), 0.05)) for k in w]
    for k, a, b in rows:
        o = oval(20, a, b, 4.5)
        slant = 0.16 * o[:, 0] * (0.024 < k < tall - 0.024) * ease(0.02, 0.07, k) * ease(tall - 0.02, tall - 0.07, k)
        g.append(board(o[:, 0], k + slant, o[:, 1]))
    t.grid(np.array(g), lambda i, j: "padTrim" if i - 3 in trim else "pad", rigid, "pad")
    # A fat edge on the side of the fingers.
    k = np.linspace(0.05, tall - 0.05, 9)
    mid = board(half - 0.018, k, 0.020)
    st = along(mid, 0.024, 0.026, 2.3, up=H[3])
    t.grid(tube(st, 7, 9, (0.022, 0.022), caps=2), "pad", rigid, "roll")
    st = [(place(H, a, u, p), H[2], H[3], hu, hp, 2.8) for a, u, p, hu, hp in (
        (-0.070, 0, -0.010, 0.074, 0.070), (-0.025, 0, -0.016, 0.071, 0.060), (0.015, 0, -0.030, 0.070, 0.044), (0.060, 0, -0.040, 0.074, 0.030), (0.104, 0, -0.034, 0.072, 0.027))]
    t.grid(tube(st, 5, 14, (0.012, 0.012), caps=1), "glove", rigid, "mitt")
    fingers(t, H, "right", "glove", cols=7, rows=8)
    thumb(t, H, "right", "glove")
    return t


def catcher():
    t = Thing("leftCatcher")
    H = hand()
    rigid = {"leftHand": 1.0}
    cols = 32
    turn = np.arange(cols) / cols * 2 * np.pi
    deg = np.degrees(turn)
    near = lambda at, wide: np.exp(-((((deg - at + 180) % 360 - 180) / wide) ** 2))
    # Seen into the palm: 0 degrees to the finger tips, 90 past the thumb. The web between them reaches farthest.
    r = 0.150 + 0.036 * near(48, 42) + 0.016 * near(-20, 40) - 0.022 * near(185, 55) - 0.010 * near(100, 18) - 0.006 * near(10, 14)
    rim = 0.052 + 0.020 * near(100, 34) + 0.018 * near(-30, 50) - 0.020 * near(48, 26) - 0.014 * near(185, 50)
    middle = np.array([0.092, 0.040])
    ridge = 0.5 + 0.5 * np.cos(np.radians(deg * 9))
    g = []
    for f, p in ((0.06, -0.058), (0.22, -0.055), (0.42, -0.044), (0.60, -0.024), (0.75, 0.002)):
        g.append((f, p + (rim - 0.052) * f**2))
    for f, d in ((0.855, 0.030), (0.90, 0.047), (0.955, 0.052), (1.0, 0.041), (1.005, 0.020)):
        g.append((f, rim - 0.052 + d))
    for f, p in ((0.95, -0.030), (0.86, -0.060), (0.70, -0.085), (0.48, -0.100), (0.26, -0.106), (0.06, -0.108)):
        fold = 0.012 * ridge * ease(0.15, 0.45, f) * ease(1.0, 0.85, f) * (near(-10, 70) + 0.5 * near(100, 30))
        g.append((f, p - fold))
    pts = []
    for f, p in g:
        a, u = middle[0] + f * r * np.cos(turn), middle[1] + f * r * np.sin(turn)
        pts.append(place(H, a, u, p))

    def zone(i, j):
        d = (deg[j] + 5 + 180) % 360 - 180
        if 5 <= i < 10:
            return "padTrim"
        if i < 5:
            return "black" if 2 <= i and 20 < d < 78 else "pad"
        return "pad"

    t.grid(np.array(pts), zone, rigid, "pocket")
    # The web's lacing: bars over the dark field.
    for f in (0.50, 0.66):
        k = np.radians(np.linspace(20, 76, 6))
        rr = np.interp(np.degrees(k), deg, r) * f
        line = place(H, middle[0] + rr * np.cos(k), middle[1] + rr * np.sin(k), np.interp(f, [0.42, 0.60, 0.75], [-0.044, -0.030, -0.008]) + 0.004)
        t.grid(tube(along(line, 0.0075, 0.006, 2.4, up=H[3]), 6, 7, (0.004, 0.004), caps=1), "pad", rigid, "lace")
    k = np.radians(48)
    rr = np.interp(48, deg, r) * np.array([0.36, 0.55, 0.72, 0.86])
    line = place(H, middle[0] + rr * np.cos(k), middle[1] + rr * np.sin(k), np.array([-0.045, -0.030, -0.006, 0.018]))
    t.grid(tube(along(line, 0.011, 0.008, 2.4, up=H[3]), 5, 8, (0.004, 0.004), caps=1), "padTrim", rigid, "lace")
    # The gauntlet, wide, over the sleeve's end.
    st = [(place(H, a, 0.004, p), H[2], H[3], hu, hp, 3.2) for a, p, hu, hp in ((0.045, -0.040, 0.100, 0.066), (0.000, -0.018, 0.124, 0.108), (-0.050, -0.008, 0.138, 0.128), (-0.100, -0.005, 0.144, 0.134))]
    body = loft(st, [0, 0.7, 1.4, 1.9, 2.1, 2.6, 3], 24)
    end = band(body[-1], -H[1], 0.008, 0.030, 0.004)
    front = dome(body[0], H[1], 0.02, 2)[::-1]
    t.grid(np.concatenate([front, body, end]), lambda i, j: "padTrim" if i in (5, 6) else "black" if i > 11 else "pad", rigid, "cuff", poles=(True, False))
    return t
