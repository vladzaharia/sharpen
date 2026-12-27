"""The left leg pad. Own frame: x to the outer side, t up the shank from the ankle, d ahead of the shank's line.
q on the slab: x across, s down the face from the top, h over (+) or under (-) the face.
"""
import numpy as np

from goalie_build import Part, beyond, bump, curve, ease, lengths, unit
from rig import rig

TOP_T, TOP_D = 0.710, 0.146  # where the face begins, beyond the knee at t 0.44
KNEE, BOOT = 0.292, 0.492  # the two breaks, down the face
LENGTH = 0.744
R = rig()
ORIGIN, KNEE_AT = np.array(R["joints"]["leftFoot"]), np.array(R["joints"]["leftLowerLeg"])
UP = unit(KNEE_AT - ORIGIN)
AXES = [[1, 0, 0], UP, np.cross([1, 0, 0], UP) * np.sign(np.cross([1, 0, 0], UP) @ [0, -1, 0])]


def _path():
    """The middle line of the face: rise a little forward, straight shin, the bend over the skate."""
    s = np.linspace(0, LENGTH + 0.05, 800)
    a = np.radians(-7 + 7 * ease(0.16, 0.34, s) + 68 * ease(0.40, 0.585, s))
    step = s[1] - s[0]
    t = TOP_T - np.cumsum(np.cos(a)) * step
    d = TOP_D + np.cumsum(np.sin(a)) * step
    return s, np.stack([t, d], 1), a


S, PATH, ANGLE = _path()


def face(x, s, h):
    """From the drawn face to the own frame."""
    x, s, h = np.broadcast_arrays(np.asarray(x, float), np.asarray(s, float), np.asarray(h, float))
    a = np.interp(s, S, ANGLE)
    t = np.interp(s, S, PATH[:, 0]) + np.minimum(s, 0) * -np.cos(ANGLE[0]) + h * np.sin(a)
    d = np.interp(s, S, PATH[:, 1]) + h * np.cos(a)
    return np.stack([x, t, d], -1)


# Across the slab, inner edge to outer: x as a share of the half width, or meters from an edge; h.
def ring(s):
    half = 0.137 + 0.003 * bump(s, 0.30, 0.16) - 0.010 * ease(0.60, LENGTH, s) - 0.004 * ease(0.14, 0.0, s)
    thick = 0.062 + 0.008 * bump(s, 0.27, 0.10) - 0.012 * ease(0.12, 0.0, s) - 0.020 * ease(0.46, 0.66, s)
    end = min(s, LENGTH - s)
    corner, soft = (0.034, 0.012) if s < 0.3 else (0.026, 0.010)
    half -= corner - np.sqrt(max(corner**2 - max(corner - end, 0) ** 2, 0))
    lose = soft - np.sqrt(max(soft**2 - max(soft - end, 0) ** 2, 0))
    crease = 0.006 * (bump(s, KNEE, 0.006) + bump(s, BOOT, 0.006))
    roll = (1 - 0.75 * bump(s, KNEE, 0.010) - 0.75 * bump(s, BOOT, 0.010)) * ease(0.0, 0.03, s) * ease(LENGTH, LENGTH - 0.05, s)
    i, o = -half, half
    points = [
        (i, -0.010), (i + 0.0014, -0.0032), (i + 0.006, -0.0002), (i + 0.018, 0.0), (-0.050, 0.0018), (0.030, 0.0018), (o - 0.056, 0.0),
        (o - 0.0515, -0.0035), (o - 0.047, 0.004 * roll), (o - 0.038, 0.0125 * roll), (o - 0.024, 0.0155 * roll), (o - 0.011, 0.0115 * roll),
        (o - 0.0025, 0.002 * roll - 0.002), (o, -0.012),
        (o, -0.030), (o, -thick + 0.012), (o - 0.004, -thick + 0.003), (o - 0.014, -thick), (0.0, -thick), (i + 0.014, -thick), (i + 0.004, -thick + 0.003), (i, -thick + 0.012), (i, -0.030),
    ]
    x, h = np.array(points).T
    flat = -thick / 2 + (h + thick / 2) * (1 - 2 * lose / thick) - crease * ((h > -0.02) & (np.abs(x) < half - 0.004))
    # The ends are cut aslant: the rise is higher on the outer side, the toe runs with the ice.
    down = s - 0.010 * (x / 0.14) * ease(0.10, 0.0, s) + 0.45 * flat * ease(0.66, LENGTH, s) - 0.25 * flat * ease(0.06, 0.0, s)
    return np.stack([x, down, flat, h], 1)


STATIONS = [0, 0.0025, 0.009, 0.022, 0.036, 0.085, 0.14, 0.20, 0.25, 0.279, KNEE, 0.305, 0.36, 0.41, 0.45, 0.478, BOOT, 0.506, 0.54, 0.58, 0.63, 0.68,
            LENGTH - 0.028, LENGTH - 0.018, LENGTH - 0.007, LENGTH - 0.002, LENGTH]

# The bold panels: lines (a point and the direction across) in x, s. Stitched where the color changes.
BAND = [((0, 0.128), (-0.42, 1)), ((0, 0.205), (-0.42, 1))]
WEDGE = [((0, 0.375), (0.95, 1)), ((0, 0.470), (0.95, 1))]
TOE = [((0, 0.625), (-0.30, 1))]


def slab(pad):
    rings = np.array([ring(s) for s in STATIONS])
    ids = pad.tube(face(rings[..., 0], rings[..., 1], rings[..., 2]), "pad", "pad", rings[..., [0, 1, 3]], cuts=[0, 13], caps=True)
    front = pad.piece("pad")

    def face_side(f):
        return f["piece"] == front and (0 <= f["col"] < 14 or f["col"] == 22)

    for line in [*BAND, *WEDGE, *TOE]:
        pad.cut(lambda q, co, line=line: beyond(line, q[0], q[1]), face_side)

    def panel(c, col):
        x, s, _ = c
        if not (0 <= col < 14 or col == 22):
            return False
        if 7 <= col < 14:  # the roll: one long block of color between the breaks
            return KNEE < s < BOOT or beyond(TOE[0], x, s) > 0
        return beyond(BAND[0], x, s) > 0 > beyond(BAND[1], x, s) or (beyond(WEDGE[0], x, s) > 0 > beyond(WEDGE[1], x, s)) or beyond(TOE[0], x, s) > 0

    pad.paint("padTrim", "pad", panel)
    pad.paint("black", "pad", lambda c, col: 14 <= col < 22 or col < 0)
    return ids


def sheet(pad, line, tops, thick, piece, zone, rows):
    """A soft wall behind the slab: a line across it (x, d) drawn at each height, with round edges and round free corners."""
    line = curve(line, 5)
    way = unit(np.gradient(line, axis=0))
    side = np.stack([-way[:, 1], way[:, 0]], 1)
    taper = np.array([1, 1, 1, 0.92, 0.55])[:, None]
    out = np.concatenate([np.linspace(0, 1, 5), [1.03], np.linspace(1, 0, 5)])
    low, high = tops
    body = []
    for k in np.concatenate([[0, 0.03], np.linspace(0.12, 0.88, rows - 2), [0.97, 1]]):
        half = thick / 2 * taper * np.interp(min(k, 1 - k), [0, 0.03, 0.12], [0.35, 0.85, 1])
        ring = np.vstack([line + side * half, line[-1:] + way[-1:] * half[2] * 0.7, (line - side * half)[::-1]])
        slope = 0.034 * (1 - 2 * k) * out**2.5  # the free edge is shorter than the root
        body.append(np.stack([ring[:, 0], low + (high - low) * k + slope, ring[:, 1]], 1))
    body = np.array(body)
    q = np.stack([np.broadcast_to(lengths(body[2])[None], body.shape[:2]), body[..., 1], np.zeros(body.shape[:2])], -1)
    pad.tube(body, piece, zone, q, cuts=[0], dense=0.75)


def block(pad, lo, hi, piece, zone, layers=1, soft=0.010, lean=0.0):
    """A foam block with soft corners, made of layers from the slab backwards (d falling)."""
    lo, hi = np.array(lo, float), np.array(hi, float)
    n = 4
    corner = np.arange(n) / (n - 1) * np.pi / 2
    mid, half = (lo + hi) / 2, (hi - lo) / 2
    ring = []
    for quarter, (sx, sy) in enumerate([(1, 1), (-1, 1), (-1, -1), (1, -1)]):
        c = np.array([mid[0] + sx * (half[0] - soft), mid[1] + sy * (half[1] - soft)])
        a = corner + quarter * np.pi / 2
        ring.append(c + soft * np.stack([np.cos(a), np.sin(a)], 1))
    ring = np.vstack(ring)
    depth, inset = [hi[2]], [0.0]
    for k in range(layers):
        a, b = hi[2] + (lo[2] - hi[2]) * k / layers, hi[2] + (lo[2] - hi[2]) * (k + 1) / layers
        last = k == layers - 1
        depth += [a - 0.004, b + (0.008 if last else 0.004)] + ([b + 0.002, b] if last else [b])
        inset += [0.0, 0.0] + ([0.003, 0.010] if last else [0.0035])
    c = ring.mean(0)
    rings = []
    for d, i in zip(depth, inset):
        r = c + (ring - c) * (1 - i / half[:2].min())
        rings.append(np.concatenate([r + [lean * (hi[2] - d), 0], np.full((len(r), 1), d)], 1))
    rings = np.array(rings)
    pad.tube(rings, piece, zone, rings, cuts=[2, 10], dense=0.75)


def strap(pad, path, piece="strap", zone="strap", wide=0.036, thick=0.0035, up=(0, 1, 0), n=9):
    p = curve(path, n)
    way = unit(np.gradient(p, axis=0))
    up = unit(np.asarray(up, float) - way * (way @ np.asarray(up, float))[:, None])
    out = np.cross(way, up)
    w, h = wide / 2, thick / 2
    ring = [(-w, -h), (-w, h), (0, h * 1.5), (w, h), (w, -h)]
    body = np.stack([p + up * a + out * b for a, b in ring], 1)
    q = np.stack([np.repeat(lengths(p)[:, None], 5, 1), np.broadcast_to([a for a, _ in ring], body.shape[:2]), np.zeros(body.shape[:2])], -1)
    pad.tube(body, piece, zone, q, cuts=[0], dense=0.8)


def make():
    pad = Part("leftPad")
    slab(pad)
    back = 0.060
    # The leg channel: two soft walls around sock and calf, longer outside.
    sheet(pad, [(0.100, back + 0.012), (0.106, 0.015), (0.098, -0.035), (0.070, -0.072)], (0.128, 0.375), 0.017, "wrap", "black", 6)
    sheet(pad, [(-0.098, back + 0.012), (-0.103, 0.020), (-0.095, -0.022), (-0.072, -0.052)], (0.135, 0.345), 0.017, "wrap", "black", 6)
    # The knee's landing blocks inside, and the wing outside.
    block(pad, (-0.138, 0.372, -0.022), (-0.078, 0.512, back + 0.012), "stack", "pad", layers=3, soft=0.014)
    sheet(pad, [(0.112, back + 0.014), (0.118, 0.030), (0.112, -0.008), (0.098, -0.034)], (0.400, 0.560), 0.015, "wing", "pad", 5)
    # Straps: behind the knee, two around the calf, one under the heel of the skate's shaft.
    strap(pad, [(0.108, 0.470, 0.0), (0.075, 0.462, -0.068), (0.0, 0.455, -0.096), (-0.070, 0.452, -0.062), (-0.108, 0.450, 0.0)], wide=0.042)
    strap(pad, [(0.100, 0.310, -0.045), (0.060, 0.306, -0.082), (0.0, 0.302, -0.094), (-0.058, 0.298, -0.074), (-0.094, 0.295, -0.040)])
    strap(pad, [(0.100, 0.180, -0.045), (0.060, 0.176, -0.080), (0.0, 0.172, -0.090), (-0.058, 0.170, -0.070), (-0.094, 0.170, -0.034)])
    return pad


def weights(own, q, piece, pieces):
    """The shank carries it; the rise gives with the thigh, the boot with the foot."""
    slab_ = piece == pieces.index("pad")
    s = np.where(slab_, q[:, 1], np.clip(TOP_T - own[:, 1], 0, 0.40))
    thigh = 0.30 * ease(0.27, 0.05, s)
    foot = 0.40 * ease(0.48, 0.66, s)
    return {"leftLowerLeg": 1 - thigh - foot, "leftUpperLeg": thigh, "leftFoot": foot}
