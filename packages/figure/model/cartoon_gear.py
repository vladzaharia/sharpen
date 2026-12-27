"""The cartoon player's gear below the neck: gloves, skates, socks, pants, sticks. The left of each pair, in place in the bind pose."""
import numpy as np

from cartoon_form import FRAME, J, Thing, along, band, dome, ease, loft, place, tube, unit

X, Z = np.array([1.0, 0, 0]), np.array([0, 0, 1.0])
TURN = np.pi * 2


# ---- hands --------------------------------------------------------------------------------------------------------------------
def hand(side="left"):
    """Origin at the wrist: along the forearm, toward the thumb, into the palm."""
    f = FRAME[side + "Hand"]
    return f["at"], f["along"], f["thumb"], f["palm"]


SHAFT = np.array([0.085, 0.012])  # where the shaft runs through the hand: along, palm


def fingers(t, H, side, zone, tips=None, spread=0.0355, thick=0.0195, reach=0.0415, rows=9, cols=7):
    """Four fat fingers around the shaft, each in padded links."""
    w = np.radians(np.linspace(-78, 150, rows))
    for k, u in enumerate((1.5, 0.5, -0.5, -1.5)):
        long = 1 - 0.06 * abs(u)
        a, p = SHAFT[0] + reach * np.cos(w) * long, SHAFT[1] + reach * np.sin(w)
        path = place(H, a, u * spread + 0 * a, p)
        out = place((np.zeros(3), *H[1:]), np.cos(w), 0 * w, np.sin(w))
        r = thick * (1 + 0.10 * np.cos(np.linspace(0, 3 * TURN, rows))) * np.where(np.arange(rows) == rows - 1, 0.9, 1)
        st = [(path[i], H[2], out[i], thick * 1.0, r[i], 2.5) for i in range(rows)]
        g = tube(st, np.arange(rows), cols, (0.004, 0.012), caps=2)
        at = np.degrees(w)[np.clip(np.arange(len(g)) - 2, 0, rows - 1)]
        at = np.r_[np.repeat(at, cols), at[0], at[-1]]
        one, two = ease(-75, -35, at), ease(-5, 32, at)
        z = (lambda i, j: tips if tips and i >= 7 else zone) if tips else zone
        t.grid(g, z, {side + "Hand": 1 - one, side + "Fingers1": one * (1 - two), side + "Fingers2": one * two}, "finger")


def thumb(t, H, side, zone, path=((0.012, 0.045, -0.018), (0.034, 0.082, 0.014), (0.060, 0.097, 0.042), (0.098, 0.095, 0.052)), r=(0.027, 0.026, 0.0235, 0.022)):
    q = place(H, *np.array(path).T)
    st = along(q, r, np.array(r) * 0.95, 2.3, up=H[2])
    g = tube(st, np.linspace(0, 3, 6), 9, (0.01, 0.018), caps=2)
    w = np.repeat(ease(1, 5, np.arange(len(g))), 9)
    w = np.r_[w, w[0], w[-1]]
    t.grid(g, zone, {side + "Hand": 1 - w, side + "Thumb": w}, "thumb")


def glove():
    t = Thing("leftGlove")
    H = hand()
    rigid = {"leftHand": 1.0}
    # The hand itself: a thick mitt behind the shaft, flaring into the cuff that goes up the sleeve.
    st = [(place(H, a, u, p), H[2], H[3], hu, hp, 2.8) for a, u, p, hu, hp in (
        (-0.075, 0, -0.004, 0.074, 0.070), (-0.030, 0, -0.008, 0.070, 0.062), (0.010, 0, -0.022, 0.068, 0.046), (0.055, 0, -0.036, 0.073, 0.028), (0.100, 0, -0.030, 0.071, 0.026))]
    t.grid(tube(st, np.linspace(0, 4, 6), 16, (0.012, 0.012), caps=1), lambda i, j: "gloveTrim" if i < 3 else "glove", rigid, "mitt")
    # Four fat rolls over the back of the hand, the last over the knuckles.
    for k, (a, p, hu, ra, rp) in enumerate(((0.000, -0.062, 0.066, 0.0215, 0.025), (0.036, -0.066, 0.072, 0.0215, 0.027), (0.072, -0.064, 0.075, 0.0215, 0.027), (0.106, -0.050, 0.075, 0.0220, 0.027))):
        us = np.array([-1, -0.62, 0, 0.62, 1]) * (hu - 0.012)
        bow = 0.012 * (us / hu) ** 2
        st = [(place(H, a - bow[i] * 0.4, us[i], p + bow[i]), H[1], H[3], ra * (0.93 if abs(i - 2) == 2 else 1), rp * (0.90 if abs(i - 2) == 2 else 1), 2.4) for i in range(5)]
        t.grid(tube(st, 5, 9, (0.014, 0.014), caps=2), "gloveTrim" if k == 3 else "glove", rigid, "roll")
    fingers(t, H, "left", "glove")
    thumb(t, H, "left", "glove")
    return t.scaled(place(H, SHAFT[0], 0, SHAFT[1]), 1.1)


# ---- feet ---------------------------------------------------------------------------------------------------------------------
def foot():
    """Origin on the ice under the ankle: to the outside, ahead, up."""
    f = FRAME["leftFoot"]
    return f["under"], np.cross(f["along"], Z) * np.sign(np.cross(f["along"], Z)[0]), f["along"], Z


def boot(t, F, w, wide=1.0):
    """One soft L from the cuff to the toe. Stations: ahead, up, lean of the section, half width, half depth, squareness."""
    plan = [(0.068, 0.268, -21, 0.071, 0.089, 2.3), (0.043, 0.229, -13, 0.063, 0.079, 2.3), (0.022, 0.194, 0, 0.058, 0.075, 2.4), (0.011, 0.158, 30, 0.062, 0.079, 2.6),
            (0.053, 0.143, 68, 0.063, 0.061, 2.7), (0.105, 0.134, 84, 0.065, 0.050, 2.8), (0.160, 0.130, 90, 0.067, 0.045, 2.7), (0.205, 0.128, 92, 0.060, 0.041, 2.5)]
    st = []
    for y, z, lean, a, b, p in plan:
        c, s = np.cos(np.radians(lean)), np.sin(np.radians(lean))
        st.append((place(F, 0, y, z), F[1], c * F[2] + s * F[3], a * wide, b, p))
    rows = np.array([0, 0.6, 1.3, 2, 2.5, 3, 3.5, 4, 4.6, 5.2, 5.75, 5.85, 6.4, 7])
    g = loft(st, rows, 20)
    # The toe cap is a hard shell of its own: proud of the boot behind it.
    mid = g.mean(1, keepdims=True)
    g[11:] = mid[11:] + (g[11:] - mid[11:]) * 1.075
    end = dome(g[-1], unit(F[2] + 0.05 * Z), 0.036, 3)
    # A padded collar: over the edge and down inside.
    top = band(g[0], unit(g[0].mean(0) - g[1].mean(0)), 0.010, 0.032)
    g = np.concatenate([top[::-1], g, end])
    n = len(top)
    zone = lambda i, j: "black" if i < n or i >= n + 10 else "skateTrim" if n + 1 <= i < n + 2 else "skate"

    def flex(p):
        """The cuff gives a little with the shin."""
        shin = 0.45 * ease(0.17, 0.27, p[:, 2])
        return {"leftFoot": 1 - shin, "leftLowerLeg": shin}

    t.grid(g, zone, flex, "boot", poles=(False, True))
    return g[n:]


def blade(t, F, w, goalie=False):
    """Tall white holder: two posts on a runner, and thick steel with a round toe and heel."""
    if goalie:
        # A low cowling around the boot and a flat, long blade.
        st = [(place(F, 0, y, 0.088), F[1], F[3], a, 0.030, 3.2) for y, a in ((-0.095, 0.045), (-0.03, 0.062), (0.08, 0.068), (0.17, 0.068), (0.215, 0.058))]
        t.grid(tube(st, 7, 14, (0.02, 0.03), caps=2), "holder", w, "holder")
        posts = ((-0.04, 0.075), (0.13, 0.075))
        base, runner = 0.075, 0.046
    else:
        posts = ((-0.045, 0.050), (0.140, 0.056))
        base, runner = 0.108, 0.050
    for y, long in posts:
        st = [(place(F, 0, y + d, z), F[1], F[2], a, long * l, 3.0) for z, a, l, d in ((base, 0.040, 1.05, 0), (base * 0.55 + runner * 0.45, 0.023, 0.86, 0), (runner, 0.0145, 0.95, 0))]
        t.grid(tube(st, 4, 10, (0.004, 0.004), caps=1), "holder", w, "holder")
    y = np.array([-0.118, -0.10, 0.05, 0.19, 0.215])
    st = [(place(F, 0, k, runner + 0.002 + (0.006 if i in (0, 4) else 0)), F[1], F[3], 0.0145, 0.0165 if i not in (0, 4) else 0.011, 3.2) for i, k in enumerate(y)]
    t.grid(tube(st, 5, 8, (0.008, 0.010), caps=1), "holder", w, "holder")
    y = np.array([-0.128, -0.105, -0.05, 0.05, 0.15, 0.205, 0.236])
    lift = np.array([0.016, 0.004, 0.0004, 0, 0.0004, 0.005, 0.021])
    top = runner - 0.004
    st = [(place(F, 0, k, (l + top) / 2), F[1], F[3], 0.0052, (top - l) / 2, 5) for k, l in zip(y, lift)]
    t.grid(tube(st, np.arange(7), 8, (0.004, 0.006), caps=1), "steel", w, "steel")


def skate(goalie=False):
    t = Thing("leftGoalieSkate" if goalie else "leftSkate")
    F, w = foot(), {"leftFoot": 1.0}
    g = boot(t, F, w, 1.04 if goalie else 1.0)
    # The tongue, thick, folded forward over the collar.
    if not goalie:
        st = [(place(F, 0, y, z), F[1], c * F[2] + s * F[3], a, 0.017, 2.8) for y, z, c, s, a in (
            (0.106, 0.186, 0.70, -0.71, 0.038), (0.150, 0.219, 0.72, -0.69, 0.046), (0.185, 0.254, 0.76, -0.65, 0.050), (0.208, 0.280, 0.80, -0.60, 0.044))]
        t.grid(tube(st, 5, 10, (0.01, 0.012), caps=2), "skateTrim", w, "tongue")
        # Fat laces across the instep: from eyelet to eyelet over the boot's front columns.
        for row in (5.2, 6.1, 7.0):
            i = int(row + 1)
            ring = g[i] * (1 - (row + 1 - i)) + g[i + 1] * (row + 1 - i)
            line = np.array([(ring[int(k)] + ring[int(np.ceil(k))]) / 2 for k in (2, 3.5, 5, 6.5, 8)])
            out = unit(line - ring.mean(0))
            st = along(line + out * 0.004, 0.0092, 0.0092, 2.0, up=unit(g[i + 1].mean(0) - g[i].mean(0)))
            t.grid(tube(st, 5, 6, (0.005, 0.005), caps=1), "white", w, "lace")
    blade(t, F, w, goalie)
    return t


# ---- legs ---------------------------------------------------------------------------------------------------------------------
HIP, KNEE, ANKLE = J["leftUpperLeg"], J["leftLowerLeg"], J["leftFoot"]
THIGH, SHANK = unit(KNEE - HIP), unit(ANKLE - KNEE)
AHEAD = unit(np.cross(X, SHANK)) * np.sign(np.cross(X, SHANK) @ [0, -1, 0])  # out of the shin


def sock():
    t = Thing("leftSock")
    # Along the leg, 0 at the knee: place, how far ahead, half width, half depth.
    plan = [(-0.170, 0.0, 0.092, 0.092), (-0.080, 0.004, 0.098, 0.098), (0.0, 0.014, 0.104, 0.110), (0.080, 0.016, 0.102, 0.104), (0.150, 0.010, 0.091, 0.092), (0.210, 0.003, 0.074, 0.076), (0.262, -0.002, 0.058, 0.062), (0.310, -0.004, 0.050, 0.054)]
    s = np.array([p[0] for p in plan])
    st = []
    for k, d, a, b in plan:
        w = unit((1 - ease(-0.10, 0.10, k)) * THIGH + ease(-0.10, 0.10, k) * SHANK)
        at = KNEE + (THIGH if k < 0 else SHANK) * k
        f = unit(AHEAD - w * (AHEAD @ w))
        st.append((at + f * d, f, np.cross(w, f), b, a, 2.15))
    # Rows, and the bold bands between them.
    rows = [-0.170, -0.11, -0.06, -0.02, 0.02, 0.055, 0.075, 0.105, 0.135, 0.150, 0.170, 0.190, 0.215, 0.235, 0.262, 0.310]
    trim = {6, 7, 9}
    g = loft(st, np.interp(rows, s, np.arange(len(s))), 20)
    t.grid(g, lambda i, j: "sockTrim" if i in trim else "sock", lambda p: _knee(p), "sock", poles=(False, False), density=0.8)
    return t


def _knee(p):
    along_ = (p - KNEE) @ unit(THIGH + SHANK)
    low = ease(-0.07, 0.07, along_)
    return {"leftUpperLeg": 1 - low, "leftLowerLeg": low}


def pants(name="pants", more=0.0):
    t = Thing(name)
    trunk = FRAME["trunk"]
    mid, up, out = trunk["at"], trunk["along"], trunk["ahead"]
    # The seat, under the sweater.
    st = [(mid + up * h + out * f, X, out, a + more, b + more, 2.6) for h, f, a, b in ((-0.115, 0.010, 0.165, 0.105), (-0.06, 0.012, 0.200, 0.140), (0.02, 0.020, 0.205, 0.142), (0.10, 0.026, 0.192, 0.134), (0.17, 0.028, 0.176, 0.124), (0.24, 0.022, 0.160, 0.115))]
    spine = lambda p: {"hips": 1 - ease(0.05, 0.16, (p - mid) @ up), "spine": ease(0.05, 0.16, (p - mid) @ up)}
    t.grid(tube(st, 6, 18, (0.03, 0.02), caps=1), "pants", spine, "seat", density=0.6)
    # Boxy legs, wide at the opening, above the knee.
    side = unit(X - THIGH * (X @ THIGH))
    front = np.cross(THIGH, side)
    front = front * np.sign(front @ [0, -1, 1])
    plan = [(-0.055, -0.004, 0.0, 0.100, 0.105), (0.0, 0.0, 0.0, 0.122, 0.128), (0.08, 0.004, 0.004, 0.130, 0.137), (0.18, 0.006, 0.008, 0.134, 0.141), (0.27, 0.008, 0.010, 0.139, 0.146), (0.335, 0.010, 0.012, 0.145, 0.152)]
    st = [(HIP + THIGH * s + side * o + front * f, front, side, b + more, a + more, 3.0) for s, o, f, a, b in plan]
    g = loft(st, 8, 22)
    end = np.array(band(g[-1], THIGH, 0.007, 0.034, 0.10))
    top = dome(g[0], -THIGH, 0.03, 2)[::-1]
    full = np.concatenate([top, g, end])
    n, k = len(top), 22
    # The stripe runs down the outside; the way round decides which columns those are.
    outside = int(np.argmax((g[5] - g[5].mean(0)) @ side))
    zone = lambda i, j: "black" if i > n + 8 + 2 else "pantsTrim" if min((j - outside) % k, (outside - 1 - j) % k) < 1 else "pants"

    def hip(side_):
        def w(p):
            s = (p - (HIP if side_ == "left" else HIP * [-1, 1, 1])) @ (THIGH if side_ == "left" else THIGH * [-1, 1, 1])
            leg = ease(-0.06, 0.10, s)
            return {"hips": 1 - leg, side_ + "UpperLeg": leg}
        return w

    t.grid(full, zone, hip("left"), "short", poles=(True, False), density=0.8)
    t.grid(full * [-1, 1, 1], zone, hip("right"), "short", poles=(True, False), density=0.8)
    return t


# ---- sticks -------------------------------------------------------------------------------------------------------------------
HEEL = J["stickBlade"]
FLEX = J["stickLower"][1] - HEEL[1]
PV, QV = np.array([1, -1, 0]) / 2**0.5, np.array([1, 1, 0]) / 2**0.5  # toward the toe, toward the blade's upper edge

PLAYER = dict(
    long=1.442, wide=0.045, thick=0.032, ice=-0.036, curve=(0.95, 0.06),
    shaft=[(1.442, 0.052, 0.040, "grip"), (1.418, 0.054, 0.042, "grip"), (1.408, 0.047, 0.034, "grip"), (1.27, 0.047, 0.034, "grip"), (1.262, 0.045, 0.032, "shaft"), (1.00, 0.045, 0.032, "shaft"), (0.82, 0.045, 0.032, "shaftTrim"),
           (0.62, 0.045, 0.032, "shaftTrim"), (0.585, 0.045, 0.032, "shaft"), (0.555, 0.045, 0.032, "shaftTrim"), (0.35, 0.045, 0.032, "shaft"), (0.20, 0.043, 0.030, "shaft"), (0.13, 0.041, 0.028, "shaft")],
    outer=[(-55, 27), (-26, -3), (4, -27), (42, -35.5), (52, -36), (110, -36), (175, -36), (228, -35), (262, -28), (280, -13), (289, 6)],
    inner=[(-27, 58), (-4, 50), (16, 50), (47, 53), (56, 53.5), (112, 58), (177, 62), (230, 61), (262, 52), (280, 38), (289, 19)],
    half=[13, 12.5, 11.5, 10.5, 11.5, 11, 10.5, 9.5, 8.5, 7.5, 5.5], tape=4,
)
KEEPER = dict(
    long=1.30, wide=0.047, thick=0.034, ice=-0.046, curve=(0.42, 0.09),
    shaft=[(1.30, 0.056, 0.044, "grip"), (1.272, 0.058, 0.046, "grip"), (1.262, 0.049, 0.036, "grip"), (1.16, 0.049, 0.036, "grip"), (1.152, 0.047, 0.034, "shaft"), (0.96, 0.047, 0.034, "shaft"), (0.78, 0.048, 0.034, "shaft"),
           (0.735, 0.070, 0.034, "shaftTrim"), (0.69, 0.104, 0.034, "shaftTrim"), (0.50, 0.108, 0.034, "shaftTrim"), (0.34, 0.108, 0.034, "shaft"), (0.18, 0.106, 0.033, "shaft")],
    outer=[(-92, 17), (-50, -23), (-6, -44), (40, -46), (110, -46), (200, -46), (300, -45), (348, -39), (372, -24), (384, 2)],
    inner=[(-14, 92), (8, 76), (28, 72), (52, 72), (115, 73), (203, 76), (302, 77), (348, 68), (372, 53), (384, 26)],
    half=[16, 15, 14, 14.5, 14, 13, 12, 10.5, 8.5, 6], tape=3,
)


def stick(name, spec):
    t = Thing(name)
    c, p0 = spec["curve"]
    st, zones = [], []
    for k, w, d, z in spec["shaft"]:
        st.append((HEEL + [0, k, 0], X, Z, w / 2, d / 2, 3.4))
        zones.append(z)
    for (p, q), (r, s), h in zip(spec["outer"], spec["inner"], spec["half"]):
        a, b = HEEL + (PV * p + QV * q) / 1000, HEEL + (PV * r + QV * s) / 1000
        mid = (a + b) / 2
        far = max((mid - HEEL) @ PV - p0, 0)
        mid = mid - Z * c * far**2
        tilt = unit(b - a) + Z * 0.14 * float(ease(0.0, 0.25, far))  # the face opens toward the toe
        st.append((mid, tilt, Z, np.linalg.norm(b - a) / 2, h / 1000, 3.2))
        zones.append("shaft")
    n = len(spec["shaft"])
    for i in range(n + spec["tape"], len(zones)):
        zones[i] = "tape"
    # Rows on every station, more where the blade bends; a step up onto the tape.
    rows, name_of = [], []
    for i in range(len(st) - 1):
        for x in ((0.0, 0.5) if i >= n - 1 else (0.0,)):
            rows.append(i + x)
            name_of.append(zones[i])
    rows.append(len(st) - 1)
    name_of.append(zones[-1])
    g = loft(st, rows, 12)
    top, tip = dome(g[0], [0, 1, 0], 0.012, 2)[::-1], dome(g[-1], PV, 0.0025, 1)
    full = np.concatenate([top, g, tip])
    zone = lambda i, j: name_of[int(np.clip(i - 2, 0, len(name_of) - 1))]

    def w(p):
        k = p[:, 1] - HEEL[1]
        upper = ease(FLEX - 0.2, FLEX + 0.2, k)
        low = 1 - ease(0.02, 0.09, np.where(p[:, 0] - HEEL[0] > 0.03, 0, k))
        return {"stick": upper, "stickLower": (1 - upper) * (1 - low), "stickBlade": low}

    first = next(i for i, x in enumerate(rows) if x >= 5) + 2
    second = next(i for i, x in enumerate(rows) if x >= n - 1) + 2
    t.grid(full, zone, w, "stick", density=0.75, cut=[first, second], wide=0.17)
    return t
