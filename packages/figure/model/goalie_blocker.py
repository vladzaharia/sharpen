"""The right blocker: a board over the back of the hand, and the glove under it, closed around the paddle's shaft.

Own frame: along (wrist to knuckles), up (thumb side, along the shaft), palm; its middle is the right wrist.
q on the board: x across (+ to the fingers' side), s down from the top, h over or under the board's face.
"""
import numpy as np

from goalie_build import Part, beyond, bump, curve, ease, lengths, unit
from rig import rig

HAND = rig()["frames"]["rightHand"]
ORIGIN = np.array(HAND["at"])
AXES = [HAND["along"], HAND["thumb"], HAND["palm"]]
LEAN = np.radians(8)  # the board stands steeper than the shaft
LONG, HALF, TOP = 0.382, 0.104, 0.176  # the board's length, half its width, how far it stands over the grip
FACE = -0.066  # its face, behind the palm's middle
GRIP = np.array([0.085, 0.0, 0.012])


def board(x, s, h):
    """Drawn face to the own frame. The top fourth leans back over the hand."""
    x, s, h = np.broadcast_arrays(np.asarray(x, float), np.asarray(s, float), np.asarray(h, float))
    over = np.maximum(0.125 - s, 0)
    turn = 3.2 * over
    y = TOP - s
    z = FACE + 1.6 * over**2 - h * np.cos(turn) + 0.10 * x**2 / HALF
    y = y + h * np.sin(turn)
    a = 0.055 + x * np.cos(LEAN) + y * np.sin(LEAN)
    b = -x * np.sin(LEAN) + y * np.cos(LEAN)
    return np.stack([a, b, z], -1)


def ring(s):
    end = min(s, LONG - s)
    corner, soft = 0.030, 0.009
    half = HALF - 0.006 * ease(0.10, 0.0, s) - 0.004 * ease(0.28, LONG, s)
    half -= corner - np.sqrt(max(corner**2 - max(corner - end, 0) ** 2, 0))
    lose = soft - np.sqrt(max(soft**2 - max(soft - end, 0) ** 2, 0))
    thick = 0.026
    roll = ease(0.0, 0.03, s) * ease(LONG, LONG - 0.03, s)
    i, o = -half, half
    points = [
        (i, -0.009), (i + 0.0014, -0.0030), (i + 0.006, -0.0002), (i + 0.018, 0.0), (0.0, 0.0012), (o - 0.036, 0.0),
        (o - 0.032, -0.0028), (o - 0.028, 0.0035 * roll), (o - 0.018, 0.0090 * roll), (o - 0.008, 0.0060 * roll), (o - 0.0015, -0.0005), (o, -0.010),
        (o, -thick + 0.007), (o - 0.003, -thick + 0.0015), (o - 0.012, -thick), (0, -thick), (i + 0.012, -thick), (i + 0.003, -thick + 0.0015), (i, -thick + 0.007),
    ]
    x, h = np.array(points).T
    flat = -thick / 2 + (h + thick / 2) * (1 - 2 * lose / thick)
    return np.stack([x, np.full(len(x), s), flat, h], 1)


STATIONS = [0, 0.002, 0.007, 0.018, 0.032, 0.055, 0.080, 0.105, 0.135, 0.20, 0.27, LONG - 0.032, LONG - 0.018, LONG - 0.007, LONG - 0.002, LONG]
LINES = [((0, 0.115), (-0.42, 1)), ((0, 0.200), (-0.42, 1)), ((0, 0.312), (0.55, 1))]


def slab(m):
    rings = np.array([ring(s) for s in STATIONS])
    m.tube(board(rings[..., 0], rings[..., 1], rings[..., 2]), "board", "pad", rings[..., [0, 1, 3]], cuts=[0, 11])
    number = m.piece("board")
    for line in LINES:
        m.cut(lambda q, co, line=line: beyond(line, q[0], q[1]), lambda f: f["piece"] == number and (0 <= f["col"] < 11 or f["col"] == 18))

    m.paint("padTrim", "board", lambda c, col: (0 <= col < 11 or col == 18) and (beyond(LINES[0], c[0], c[1]) > 0 > beyond(LINES[1], c[0], c[1]) or beyond(LINES[2], c[0], c[1]) > 0))
    m.paint("black", "board", lambda c, col: 11 <= col < 18 or col < 0)


def finger(m, base, b, size, reach, zone, tip=1.0):
    """One finger in its stall, from the knuckle around the shaft: three rolls with a crease between them."""
    path = np.array([(base, b, -0.022), (0.107 * reach, b, -0.020), (0.115 * reach, b, 0.004), (0.110 * reach, b, 0.028),
                     (0.092, b, 0.040), (0.070, b, 0.037), (0.062, b, 0.028)])
    p = curve(path, 12)
    k = np.linspace(0, 1, 12)
    r = size * (1 - 0.10 * k) * (1 - 0.16 * bump(k, 0.36, 0.045) - 0.16 * bump(k, 0.68, 0.045))
    r[-1] *= 0.35
    r[-2] *= 0.86
    m.rod(p, r, "finger", zone, sides=8, up=(0, 1, 0), flat=0.96, dense=0.9)


def body(m):
    """Back of the hand and palm in one: rings across the hand, from the cuff's mouth to the knuckles."""
    rows = [  # along, middle (b, palm), half sizes (b, palm)
        (-0.100, (-0.004, 0.000), (0.064, 0.050)), (-0.097, (-0.004, 0.000), (0.067, 0.053)), (-0.070, (-0.003, 0.000), (0.064, 0.050)), (-0.030, (-0.002, 0.000), (0.055, 0.043)),
        (-0.012, (0.000, -0.001), (0.050, 0.039)), (0.004, (0.000, -0.003), (0.050, 0.034)), (0.030, (0.000, -0.006), (0.052, 0.030)), (0.060, (0.000, -0.012), (0.051, 0.025)),
        (0.090, (-0.002, -0.018), (0.049, 0.019)), (0.104, (-0.002, -0.021), (0.045, 0.013)),
    ]
    n = 18
    w = np.arange(n) / n * 2 * np.pi
    c, s = np.cos(w), np.sin(w)
    c, s = np.sign(c) * np.abs(c) ** 0.78, np.sign(s) * np.abs(s) ** 0.78
    co = np.array([np.stack([np.full(n, a), mb + hb * c, mp + hp * s], 1) for a, (mb, mp), (hb, hp) in rows])
    q = np.stack([co[..., 0], np.broadcast_to(w, co.shape[:2]), np.zeros(co.shape[:2])], -1)
    ids = m.tube(co, "hand", "glove", q, cuts=[0, 9], caps=False, dense=0.8)
    m.cap(ids[-1], "hand", "glove", flip=False, dense=0.5)
    # The mouth of the cuff, turned in.
    inner = np.stack([co[0], (co[0] - co[0].mean(0)) * 0.86 + co[0].mean(0) + [0.004, 0, 0], (co[0] - co[0].mean(0)) * 0.80 + co[0].mean(0) + [0.05, 0, 0]])
    m.grid(inner, "lining", "black", closed=True, flip=True, dense=0.5)
    m.paint("black", "hand", lambda c, col: -0.03 < c[0] < 0.0)


def guard(m):
    """The wall that covers index finger and knuckles, stitched to the board's edge."""
    rings = []
    for t in np.linspace(0, 1, 7):
        s = 0.085 + 0.150 * t
        tall = 0.053 * (1 - 0.72 * abs(2 * t - 1) ** 2.6)
        w, r = 0.0085, HALF - 0.015
        across = [(-w, 0.0), (-w, 0.75), (-w * 0.6, 0.95), (0, 1.0), (w * 0.6, 0.95), (w, 0.75), (w, 0.0)]
        rings.append([[r + x - 0.010 * (v * v), s, -0.022 - tall * v] for x, v in across])
    q = np.array(rings)
    m.tube(board(q[..., 0], q[..., 1], q[..., 2]), "guard", "pad", q, cuts=[0], dense=0.8)


def make():
    m = Part("rightBlocker")
    slab(m)
    body(m)
    for b, size, reach in ((0.034, 0.0135, 0.98), (0.010, 0.0140, 1.02), (-0.014, 0.0138, 1.0), (-0.037, 0.0125, 0.93)):
        finger(m, 0.070, b, size, reach, "glove")
    thumb = curve(np.array([(0.012, 0.030, 0.020), (0.036, 0.046, 0.034), (0.066, 0.050, 0.044), (0.094, 0.043, 0.049), (0.112, 0.036, 0.047)]), 9)
    r = 0.0165 * np.array([0.9, 1.0, 1.0, 0.96, 0.9, 0.96, 0.92, 0.75, 0.3])
    m.rod(thumb, r, "finger", "glove", sides=8, up=(0, 0, 1), dense=0.9)
    # The guard beside the index finger, from the board's upper edge.
    guard(m)
    # The strap around the cuff.
    w = np.linspace(-0.62 * np.pi, 0.62 * np.pi, 9) + np.pi / 2
    strap = np.stack([np.full(9, -0.052), -0.003 + 0.0640 * np.cos(w), 0.0505 * np.sin(w)], 1)
    m.rod(strap, 0.019, "strap", "strap", sides=4, up=np.stack([np.zeros(9), np.cos(w), np.sin(w)], 1), flat=0.15)
    return m


def weights(own, q, piece, pieces):
    return {"rightHand": 1.0}
