"""The left glove, closed around the stick: four rolls over the back, padded fingers, a stiff thumb, a flared cuff.

  blender -t 5 -b --factory-startup -P glove.py -- [form | test | look]
  no word: the full make with textures. form: shapes only, in clay. test: the full make and its pictures. look: pictures with the textures there are.

Every piece is a tube: rows along it, columns around it, 0.5 in the middle of its padded side, its seam opposite.
Pads are rounded rectangles on that sheet, swollen outward. The high mesh is the sheet at full density, the low
mesh takes a few of the same rows and columns (leftGloveHD twice as many), so all share one UV map and one set of
textures: the dense one carries the low one's normals, which the normal map is made for. All lengths are millimeters in the
hand's frame: a toward the knuckles, t toward the thumb, p out of the palm.
"""
import math, os, sys

import bmesh
import bpy
import numpy as np
from mathutils import Quaternion, Vector
from mathutils.kdtree import KDTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tools
from rig import build_rig, rig
from tools import ZONE

WAY = (sys.argv[sys.argv.index("--") + 1 :] + [""])[0] if "--" in sys.argv else ""
STEP = 0.32 if WAY in ("", "test") else 0.9  # between the high mesh's points
OUT = os.path.join(tools.WORK, "parts", "glove")
LOOK = os.path.join(tools.WORK, "look", "glove-")
SIZE = 2048  # of the textures
SHEET = 412.0  # millimeters of surface across the texture
HAND = rig()["frames"]["leftHand"]
AXES = np.array([HAND["along"], HAND["thumb"], HAND["palm"]])
WRIST = np.array(HAND["at"])
SHAFT = (85.0, 12.0, 15.0, 10.0, 4.0)  # its middle (a, p), half sizes, corner


# ---------------------------------------------------------------- small mathematics

def world(q):
    return WRIST + np.asarray(q) @ AXES / 1000


def ease(x, lo, hi):
    x = np.clip((x - lo) / (hi - lo), 0, 1)
    return x * x * (3 - 2 * x)


def curve(x, keys, soft=0.0):
    """A soft line through (x, value) pairs; values may be points. Cubic, with the slope of the neighbors."""
    k = np.array([p[0] for p in keys], float)
    v = np.array([p[1] for p in keys], float).reshape(len(k), -1)
    m = np.gradient(v, k, axis=0)
    x = np.clip(np.asarray(x, float), k[0], k[-1])
    i = np.clip(np.searchsorted(k, x, side="right") - 1, 0, len(k) - 2)
    h = (k[i + 1] - k[i])[..., None]
    f = ((x - k[i]) / (k[i + 1] - k[i]))[..., None]
    out = (2 * f**3 - 3 * f**2 + 1) * v[i] + (f**3 - 2 * f**2 + f) * h * m[i] + (-2 * f**3 + 3 * f**2) * v[i + 1] + (f**3 - f**2) * h * m[i + 1]
    return out[..., 0] if v.shape[1] == 1 else out


def noise(q, size, seed=0):
    """Smooth noise in space, about -1 to 1, one value for each point."""
    q = np.asarray(q, float) / size + 100.5 + seed * 7.3
    i = np.floor(q).astype(np.int64)
    f = q - i
    f = f * f * (3 - 2 * f)
    total = np.zeros(q.shape[:-1])
    for c in range(8):
        o = np.array([c & 1, c >> 1 & 1, c >> 2 & 1])
        n = i + o
        h = np.sin((n[..., 0] * 127.1 + n[..., 1] * 311.7 + n[..., 2] * 74.7 + seed * 53.1) % 6283.18530718) * 43758.5453
        total += (h - np.floor(h)) * np.prod(np.where(o, f, 1 - f), -1)
    return total * 2 - 1


def from_shaft(q):
    """The distance to the shaft's surface, less than 0 inside, and what it was found from."""
    ca, cp, ha, hp, r = SHAFT
    d = np.stack([q[..., 0] - ca, q[..., 2] - cp], -1)
    e = np.abs(d) - np.array([ha - r, hp - r])
    long = np.linalg.norm(np.maximum(e, 0), axis=-1)
    return long + np.minimum(e.max(-1), 0) - r, e, long, np.sign(d)


def off_the_shaft(q, clear=-0.3):
    """Moves points that lie in the stick's shaft out to its surface; the hand presses on it."""
    far, e, long, side = from_shaft(q)
    corner = np.maximum(e, 0) / np.maximum(long, 1e-6)[..., None]
    flat = np.stack([e[..., 0] > e[..., 1], e[..., 0] <= e[..., 1]], -1).astype(float)
    way = np.where((long > 1e-6)[..., None], corner, flat) * side
    push = np.maximum(clear - far, 0)
    out = q.copy()
    out[..., 0] += way[..., 0] * push
    out[..., 2] += way[..., 1] * push
    return out


# ---------------------------------------------------------------- a piece: rows along, columns around

class Pad:
    """A swollen pad on a sheet, s0 to s1 along, v0 to v1 around."""

    def __init__(self, s0, s1, v0, v1, high, zone, soft=9.0, corner=5.0, crown=1.0, stitch=False, cloth=False, holes=()):
        self.box, self.high, self.zone, self.soft, self.corner, self.crown = (s0, s1, v0, v1), high, ZONE[zone], soft, corner, crown
        self.stitch, self.cloth, self.holes = stitch, cloth, holes  # holes: (s, v) of small eyelets

    def inside(self, s, v, around):
        """Millimeters from the pad's edge, more than 0 inside."""
        s0, s1, v0, v1 = self.box
        x = np.abs(s - (s0 + s1) / 2) - (s1 - s0) / 2 + self.corner
        y = (np.abs(v - (v0 + v1) / 2) - (v1 - v0) / 2) * around + self.corner
        return self.corner - np.hypot(np.maximum(x, 0), np.maximum(y, 0)) - np.minimum(np.maximum(x, y), 0)


class Piece:
    """The sheet of one piece at full density, and what the low mesh, textures and weights need of it."""

    def __init__(self, name, middle, out, side, half, back, front, bulge, rows, cols, pads, islands, bend=None, base="black", after=None, dent=None):
        """middle, out, side: a row's middle and its two directions. half, back, front: half width, height on the padded side and on the other.
        bulge: 2 is an ellipse, more is squarer. rows (s), cols (0 to 1): the low mesh. islands: (s0, s1, x, y, width, height) on the sheet."""
        self.name, self.pads, self.islands, self.base = name, pads, islands, ZONE[base]
        line = middle + out * back[:, None]
        s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))])
        self.length = s[-1]
        n = int(self.length / STEP) + 1
        self.s = np.linspace(0, self.length, n)
        pick = lambda a: np.stack([np.interp(self.s, s, a[:, i]) for i in range(a.shape[1])], 1) if a.ndim == 2 else np.interp(self.s, s, a)
        middle, out, side, half, back, front, bulge = map(pick, (middle, out, side, half, back, front, bulge))
        across = int((2 * half + back + front).max() * 1.75 / STEP) // 2 * 2
        self.v = np.linspace(0, 1, across + 1)[:-1]
        turn = np.linspace(-math.pi, math.pi, 1441)
        co, si = np.cos(turn), np.sin(turn)
        q = np.empty((n, across, 3))
        self.around = np.empty(n)
        for i in range(n):
            y = np.sign(co) * np.abs(co) ** (2 / bulge[i]) * np.where(co > 0, back[i], front[i])
            x = np.sign(si) * np.abs(si) ** (2 / bulge[i]) * half[i]
            long = np.concatenate([[0], np.cumsum(np.hypot(np.diff(x), np.diff(y)))])
            self.around[i] = max(long[-1], 1e-3)
            at = self.v * long[-1]
            # The middle of the padded side stays at 0.5, whatever the two halves measure.
            q[i] = middle[i] + out[i] * np.interp(at, long, y)[:, None] + side[i] * np.interp(at, long, x)[:, None]
        S, V = np.meshgrid(self.s, self.v, indexing="ij")
        self.S, self.V, self.R = S, V, np.broadcast_to(self.around[:, None], S.shape)
        if bend:
            q = bend(q, S, V)
        if dent:
            q = q + self.normals(q) * dent(q, S, V)[..., None]
        self.dress(q)
        q = q + self.normals(q) * self.rise[..., None]
        self.q = after(q, S, V) if after else q
        self.rows = sorted({int(np.argmin(abs(self.s - r))) for r in rows})
        self.cols = [int(round(c * across)) % across for c in cols]
        self.weights = {}

    def normals(self, q):
        along = np.gradient(q, axis=0)
        around = np.roll(q, -1, 1) - np.roll(q, 1, 1)
        n = np.cross(along, around)
        n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-9)
        return n * np.sign(np.sum(n * (q - q.mean(1, keepdims=True))))

    def dress(self, q):
        """Heights, colors, roughness and zones from the pads."""
        S, V, R = self.S, self.V, self.R
        grain = noise(q, 1.7, 1) * 0.6 + noise(q, 0.9, 2) * 0.4
        cloud = noise(q, 22, 3)
        crumple = noise(q * np.array([1.0, 0.45, 1.0]), 7, 4)
        rise = 0.07 * grain
        shade = 0.80 + 0.10 * cloud + 0.06 * grain
        rough = 0.74 + 0.05 * cloud
        zone = np.full(S.shape, self.base)
        # The leather between the pads breathes: a grid of pinholes.
        pin = np.hypot((S / 4.4 + 0.5) % 1 - 0.5, (V * np.round(R / 4.4) + 0.5) % 1 - 0.5) * 4.4
        pin = ease(-pin, -1.0, -0.5) * ease(np.linalg.norm(np.gradient(q, self.s, axis=0), axis=-1), 0.6, 0.8)  # none where the sheet is gathered
        rise, shade = rise - 0.5 * pin, shade * (1 - 0.6 * pin)
        self.cover = np.full(S.shape, -99.0)
        for pad in self.pads:
            d = pad.inside(S, V, R)
            on = d > 0
            f = np.clip(d / pad.soft, 0, 1)
            roll = np.sqrt(np.maximum(1 - (1 - f) ** 2, 0))
            h = pad.high * roll + pad.crown * ease(d, 0, 16) + 0.45 * crumple * f * (1 - 0.6 * f)
            # Where the cover is sewn down it gathers in small folds.
            edge = along_edge(pad.box, S, V, R)
            fold = noise(np.stack([edge, 0 * S, 0 * S + 9.7 * pad.box[0]], -1), 3.4, 5) + 0.6 * noise(np.stack([edge, d, 0 * S], -1), 7.5, 6)
            h = h + 0.55 * fold * ease(d, 0, 2) * np.exp(-d / 5.0) * min(pad.high / 5, 1)
            weave = 0.10 * np.sin(S * 2.6) * np.sin(V * R * 2.6) if pad.cloth else 0.05 * grain
            h = h + weave * ease(d, 1, 3)
            tone = 0.95 + 0.03 * cloud + (0.05 * np.sin(S * 2.6) * np.sin(V * R * 2.6) if pad.cloth else 0.02 * grain)
            tone = tone * (0.45 + 0.55 * ease(d, 0.0, 2.6))
            if pad.stitch:
                h, tone = sew(h, tone, d, edge)
            for s, v in pad.holes:
                far = np.hypot(S - s, (V - v) * R)
                h = h + 0.7 * np.exp(-(((far - 2.7) / 0.7) ** 2)) - 1.6 * ease(-far, -2.1, -1.4)
                tone = tone * (1 - 0.9 * ease(-far, -2.1, -1.6))
            rise, shade = np.where(on, h, rise), np.where(on, tone, shade)
            rough = np.where(on, (0.78 if pad.cloth else 0.56) + 0.05 * grain, rough)
            s0, s1, v0, v1 = pad.box  # by the box, not its round corners: the low mesh has its edges there
            box = (S > s0 - 1) & (S < s1 + 1) & (V > v0 - 0.006) & (V < v1 + 0.006)
            zone = np.where(box, pad.zone, zone)
            self.cover = np.maximum(self.cover, d)
        # Down between pads it is dark, whatever the kit's color.
        shade = np.where(self.cover <= 0, shade * (1 - 0.86 * ease(self.cover, -6.0, -3.0)), shade)
        self.rise, self.rough, self.zone = rise, rough, zone
        own = (zone == ZONE["own"])[..., None]  # the palm's suede has its color from here
        self.color = shade[..., None] * np.where(own, np.where(self.cover[..., None] > 0, [0.50, 0.47, 0.43], 0.06), 1.0)


def along_edge(box, S, V, R):
    """Millimeters along the pad's nearest edge."""
    return np.where(np.minimum(abs(S - box[0]), abs(S - box[1])) < np.minimum(abs(V - box[2]), abs(V - box[3])) * R, V * R, S)


def sew(h, tone, d, edge, at=2.6):
    """A row of stitches a little inside a pad's edge."""
    thread = np.clip(1 - np.hypot(((edge / 3.6) % 1 - 0.5) * 2.7, (d - at) / 0.55) ** 2, 0, 1)
    groove = np.exp(-(((d - at) / 0.9) ** 2))
    return h - 0.45 * groove + 0.7 * np.sqrt(thread), tone * (1 - 0.22 * groove) + 0.25 * thread


# ---------------------------------------------------------------- the pieces

def straight(a, center):
    """Rows square to the forearm, their middles at p = center(a)."""
    n = len(a)
    return np.stack([a, np.zeros(n), center], 1), np.tile([0.0, 0, -1], (n, 1)), np.tile([0.0, 1, 0], (n, 1))


def spread(lo, hi, n):
    return [lo + (hi - lo) * i / n for i in range(n)]


def hand():
    a = np.concatenate([np.linspace(-24, 98, 600), 98 + 15 * np.sin(np.linspace(0, math.pi / 2, 200))[1:]])
    shut = np.maximum(1 - (np.clip(a - 98, 0, 15) / 15) ** 2.4, 0) ** (1 / 2.4)
    shut = np.maximum(shut, 0.004)
    middle, out, side = straight(a, np.full(len(a), -16.0))
    half = curve(a, [(-24, 38), (0, 41), (30, 46), (60, 48.5), (90, 48), (113, 46)]) * shut
    back = curve(a, [(-24, 15), (0, 17), (30, 19), (60, 19), (90, 16.5), (113, 13)]) * shut
    front = curve(a, [(-24, 20), (0, 23), (25, 27), (45, 26), (62, 20.5), (72, 18.4), (113, 18)]) * shut
    bulge = np.full(len(a), 2.7)

    def bend(q, S, V):
        # The knuckles lie on an arc, the little finger's side farther back.
        x = np.clip((V - 0.5) / 0.28, -1.4, 1.4)
        q = q.copy()
        q[..., 0] -= (5.5 * x**2 - 2.6 * np.sin(2 * math.pi * (V - 0.5))) * ease(q[..., 0], -10, 60)
        return q

    def dent(q, S, V):
        low = ease(np.abs(V - 0.5), 0.27, 0.33)
        blob = lambda a, t, ra, rt: np.exp(-(((q[..., 0] - a) / ra) ** 2) - ((q[..., 1] - t) / rt) ** 2)
        return low * (5.0 * blob(34, 27, 22, 14) + 4.0 * blob(24, -30, 26, 13) - 1.5 * blob(40, -3, 30, 9))

    start = 25.0  # s where a = 1
    rolls = [Pad(start + i * 25.6, start + i * 25.6 + 24.2, 0.215, 0.785, 7.4 if i < 3 else 6.6, "glove", soft=8, corner=7, crown=1.2, cloth=i in (1,)) for i in range(4)]
    # The palm's patch lies across the seam, so it is there twice, once for each side.
    palm = [Pad(rolls[0].box[0] + 8.5, rolls[3].box[1] - 8.5, v - 0.14, v + 0.14, 1.0, "own", soft=1.5, corner=12, crown=0.2, stitch=True) for v in (0, 1)]
    rows = [0, start - 1]
    for r in rolls:
        rows += [r.box[0] + 2.6, r.box[0] + 8.5, r.box[1] - 8.5, r.box[1] - 2.6, r.box[1] + 0.7]
    rows += [start + 106, start + 112, 999]
    cols = spread(0.215, 0.785, 14) + spread(0.785, 0.86, 2) + spread(0.86, 1.14, 6) + spread(1.14, 1.215, 2)
    piece = Piece("hand", middle, out, side, half, back, front, bulge, rows, cols, rolls + palm,
                  [(0, 999, 4, 104, 262, 134)], bend=bend, dent=dent, after=lambda q, S, V: off_the_shaft(q))
    piece.weights = {"leftHand": 1.0}
    return piece


def tube(points, outward, n=1600, tip=13.0):
    """Middles and directions of a bent tube through the points, rounded at its end."""
    p = np.array(points, float)
    long = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    x = np.concatenate([np.linspace(0, long[-1] - tip, n), long[-1] - tip + tip * np.sin(np.linspace(0, math.pi / 2, n // 3))[1:]])
    m = curve(x, list(zip(long, p)))
    way = np.gradient(m, x, axis=0)
    way[-3:] = way[-4]
    way /= np.linalg.norm(way, axis=1, keepdims=True)
    o = outward(m, x / long[-1])
    o -= way * np.sum(o * way, 1, keepdims=True)
    o /= np.linalg.norm(o, axis=1, keepdims=True)
    shut = np.maximum(np.maximum(1 - (np.clip(x - long[-1] + tip, 0, tip) / tip) ** 2.2, 0) ** (1 / 2.2), 0.004)
    return m, o, np.cross(way, o), x / long[-1], shut


FINGERS = {  # t of the middle, how far the knuckle lies ahead, a of the tip, size
    "index": (37.5, 0.0, 83, 1.0),
    "middle": (12.4, 2.6, 79, 1.02),
    "ring": (-12.6, 1.2, 80, 1.0),
    "little": (-36.8, -3.6, 85, 0.95),
}


def reach(m, o, back, when):
    """The length of a tube along its padded side, and how far along it a test on (a, p) first holds."""
    line = m + o * back[:, None]
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))])
    return s[-1], s[np.argmax(when(m[:, 0], m[:, 2]))]


def finger(i, name):
    t, ahead, end, size = FINGERS[name]
    line = [(95, -11), (103, -10), (111.5, -4), (116.5, 8), (115, 23), (107, 34.5), (94, 39.5), (end, 39)]
    pts = [(a + ahead * ease(a, 90, 108), t * (1 - 0.05 * k / 7), p) for k, (a, p) in enumerate(line)]
    round_shaft = lambda m, x: np.stack([m[:, 0] - 88, 0 * x, m[:, 2] - 13], 1)
    m, o, side, x, shut = tube(pts, lambda m, x: np.where((m[:, :1] < 102) & (m[:, 2:] < 0), np.array([[0.12, 0, -1.0]]), round_shaft(m, x)))
    o = np.stack([np.convolve(np.pad(o[:, k], 80, "edge"), np.ones(161) / 161, "valid") for k in range(3)], 1)
    o /= np.linalg.norm(o, axis=1, keepdims=True)
    # A round root close to the knuckle's joint: it stays inside the hand however far the finger opens.
    run = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(m, axis=0), axis=1))])
    shut = shut * np.sqrt(1 - 0.9 * (1 - np.clip(run / 8, 0, 1)) ** 2)
    half = curve(x, [(0, 11.2), (0.3, 11.6), (0.6, 11.2), (1, 10.2)]) * size * shut
    back = curve(x, [(0, 12.5), (0.3, 13), (0.6, 12), (1, 10.5)]) * size * shut
    front = np.clip(from_shaft(m)[0], 7, 16.5) * shut  # up to the shaft
    long, joint = reach(m, o, back, lambda a, p: (a > 100) & (p > 21))
    _, first = reach(m, o, back, lambda a, p: a > 101.5)
    cut = [first, (first + joint) / 2, joint, long - 6]  # creases along the outer side
    pads = [Pad(cut[k] + 0.8, cut[k + 1] - 0.8, 0.2, 0.8, 5.0, "glove", soft=5.5, corner=5, crown=1.1, cloth=k == 1) for k in range(3)]
    rows = [0, cut[0]]
    for p in pads:
        rows += [p.box[0] + 2.4, p.box[0] + 9, p.box[1] - 9, p.box[1] - 2.4, p.box[1] + 0.9]
    rows += [p.box[0] + 20, p.box[1] - 5, 999]
    piece = Piece(name, m, o, side, half, back, front, np.full(len(x), 2.9), rows, spread(0, 1, 10), pads, [(0, 999, 4 + i * 88, 244, 83, 108)], after=lambda q, S, V: off_the_shaft(q))
    bent = ease(piece.S, cut[2] - 9, cut[2] + 5)
    piece.weights = {"leftFingers1": 1 - bent, "leftFingers2": bent}
    return piece


def thumb():
    pts = [(26, 24, -4), (38, 40, 7), (51, 52, 20), (67, 61, 32), (84, 64.5, 38), (99, 62, 39), (113, 57, 37)]
    def outward(m, x):
        return np.stack([-0.75 * (1 - ease(x, 0.35, 0.75)) + 0.15 * ease(x, 0.8, 1), 0.75 - 0.25 * ease(x, 0.4, 0.9), 0.15 + 0.85 * ease(x, 0.2, 0.7)], 1)
    m, o, side, x, shut = tube(pts, outward, tip=15)
    half = curve(x, [(0, 15), (0.3, 16.5), (0.6, 15.5), (0.85, 14.5), (1, 13)]) * shut
    back = curve(x, [(0, 12), (0.4, 13), (1, 11.5)]) * shut
    web = curve(x, [(0, 13), (0.2, 20), (0.36, 31), (0.5, 27), (0.7, 17), (1, 13)])  # deep between thumb and hand
    front = np.minimum(web, from_shaft(m)[0] + 5) * shut
    long, _ = reach(m, o, back, lambda a, p: a > 0)
    end = long - 9
    pads = [Pad(24, 53, 0.22, 0.78, 5.2, "glove", soft=6.5, corner=7, crown=1),
            Pad(54.6, end, 0.22, 0.78, 5.6, "glove", soft=6, corner=9, crown=1.6, stitch=True)]
    rows = [4, 23, 26, 32, 45, 51, 53.8, 57, 64, 76, 88, 100, 112, end - 8, end - 2.5, end + 1, end + 5.5, 999]
    piece = Piece("thumb", m, o, side, half, back, front, np.full(len(x), 2.5), rows, spread(0.2, 0.8, 7) + spread(0.8, 1.2, 5), pads, [(0, 999, 272, 104, 104, 134)], after=lambda q, S, V: off_the_shaft(q, 1.5))
    root = ease(piece.S, 12, 40)
    piece.weights = {"leftThumb": root, "leftHand": 1 - root}
    return piece


def cuff():
    # The profile: out of the hand, over a lip, up to the rim, around it, back inside, shut.
    line = [(3, -14), (0, -4), (-4, 2.5), (-9, 4), (-22, 4), (-40, 4), (-60, 4), (-78, 4), (-85.5, 3.2), (-88, 0.0), (-86, -3.2), (-78, -4), (-60, -4), (-44, -4), (-32, -4), (-29, -8), (-28, -14), (-28, -44)]
    p = np.array(line, float)
    long = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    x = np.linspace(0, long[-1], 3000)
    prof = np.stack([np.interp(x, long, p[:, k]) for k in (0, 1)], 1)
    prof = np.stack([np.convolve(np.pad(prof[:, k], 24, "edge"), np.ones(49) / 49, "valid") for k in (0, 1)], 1)
    a = prof[:, 0]
    end = np.where(x > long[14], (x - long[14]) / (long[-1] - long[14]), 0.0)
    thick, shut = np.maximum(prof[:, 1], np.where(x > long[10], -8, -99)), np.maximum(1 - end, 0.004)  # the inside ends in a dark wall
    middle, out, side = straight(a, curve(a, [(-90, 1), (-45, -4), (5, -8)]))
    wide = lambda keys: (curve(a, keys) + thick) * shut
    half = wide([(-90, 63), (-60, 55), (-30, 48.5), (5, 45)])
    back = wide([(-90, 52), (-60, 45), (-30, 39), (5, 35)])
    front = wide([(-90, 45), (-60, 39), (-30, 32), (5, 27)])

    def bend(q, S, V):
        # Shorter on the inner side of the arm.
        low = ease(np.abs(V - 0.5), 0.22, 0.42)
        q = q.copy()
        q[..., 0] = np.where(q[..., 0] < 0, q[..., 0] * (1 - 0.24 * low), q[..., 0])
        return q

    line3 = middle + out * back[:, None]
    along = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(line3, axis=0), axis=1))])
    at = lambda want, inner=False: float(along[(np.argmin(np.where((x > long[9]) == inner, abs(a - want), 1e9)))])
    lip, mid, rim, deep = at(-5), at(-37), at(-83.5), at(-31, True)
    top = along[np.argmin(a)]
    pads = [Pad(lip, mid - 0.9, 0.265, 0.735, 6.0, "gloveTrim", soft=10, corner=8, crown=1.6),
            Pad(mid + 0.9, rim - 0.6, 0.265, 0.735, 5.0, "glove", soft=8, corner=9, crown=1.6, stitch=True),
            Pad(lip + 2, rim - 0.6, 0.745, 0.885, 4.2, "glove", soft=7, corner=9, crown=0.8, cloth=True, holes=[(mid + k, 0.815) for k in (0, 11, 22)]),
            Pad(lip + 2, rim - 0.6, 0.115, 0.255, 4.2, "glove", soft=7, corner=9, crown=0.8, cloth=True, holes=[(mid + k, 0.185) for k in (0, 11, 22)]),
            Pad(rim + 0.2, top + 7, -0.5, 1.5, 0.9, "black", soft=2.5, corner=1, crown=0.0, stitch=True)]
    rows = [at(1), lip - 1, lip + 2.6, lip + 9.5, mid - 10, mid - 3, mid, mid + 3, mid + 10, rim - 12, rim - 3.4, rim, top - 1, top + 5, deep, deep + 12, 9999]
    cols = spread(0.26, 0.74, 14) + spread(0.74, 0.89, 4) + spread(0.89, 1.11, 6) + spread(1.11, 1.26, 4)
    split = top + 5
    piece = Piece("cuff", middle, out, side, half, back, front, np.full(len(a), 2.5), rows, cols, pads,
                  [(0, split, 4, 4, 366, 96), (split, 9999, 4, 358, 200, 50)], bend=bend)
    far = ease(-piece.q[..., 0], 20, 88) * 0.35
    piece.weights = {"leftHand": 1 - far, "leftLowerArm": far}
    inner = ease(piece.S, top + 6, top + 9)
    piece.color *= (1 - 0.35 * inner)[..., None]
    piece.rough += 0.1 * inner
    return piece


# ---------------------------------------------------------------- meshes

def build(name, piece, rows, cols, islands=True):
    """A mesh from some rows and columns of a piece, a point at its end."""
    q = piece.q[np.ix_(rows, cols)]
    nr, nc, n = len(rows), len(cols), len(piece.v)
    verts = world(q.reshape(-1, 3))
    i, j = np.meshgrid(np.arange(nr - 1), np.arange(nc), indexing="ij")
    i, j = i.ravel(), j.ravel()
    k = (j + 1) % nc
    faces = np.stack([i * nc + j, i * nc + k, (i + 1) * nc + k, (i + 1) * nc + j], 1)
    r, c = np.asarray(rows), np.asarray(cols)
    c0, c1 = c[j], np.where(c[k] <= c[j], c[k] + n, c[k])
    r0, r1 = r[i], r[i + 1]
    uv = np.zeros((len(faces), 4, 2))
    s = np.minimum(piece.s, piece.s[-1])
    mids = (s[r0] + s[r1]) / 2
    for isle in piece.islands:
        lo, hi, x, y, w, h = isle
        hi = min(hi, piece.s[-1])
        on = (mids >= lo - 0.01) & (mids < hi + 0.01) & (uv.sum((1, 2)) == 0)
        # Columns that run over the seam are cut there by the caller's columns, so a face lies on one side of it.
        shift = np.where(c0 >= n, n, 0)
        for m, (rr, cc) in enumerate(((r0, c0), (r0, c1), (r1, c1), (r1, c0))):
            uv[on, m, 0] = (x + (cc - shift)[on] / n * w) / SHEET
            uv[on, m, 1] = (y + (s[rr[on]] - lo) / (hi - lo) * h) / SHEET
    # Outward: away from the row's middle, as most faces see it.
    e = verts[faces]
    out = e.mean(1) - verts.reshape(nr, nc, 3).mean(1)[i]
    if np.sum(np.cross(e[:, 2] - e[:, 0], e[:, 3] - e[:, 1]) * out) < 0:
        faces, uv = faces[:, ::-1], uv[:, ::-1]
        r0, r1 = r1, r0
    return verts, faces, uv, (np.minimum(r0, r1), c0 % n, np.maximum(r0, r1), c1)


def to_mesh(name, verts, faces, uv, color=None):
    m = bpy.data.meshes.new(name)
    m.vertices.add(len(verts))
    m.vertices.foreach_set("co", verts.astype(np.float32).ravel())
    m.loops.add(faces.size)
    m.loops.foreach_set("vertex_index", faces.astype(np.int32).ravel())
    m.polygons.add(len(faces))
    m.polygons.foreach_set("loop_start", np.arange(0, faces.size, faces.shape[1], dtype=np.int32))
    m.uv_layers.new(name="UVMap").data.foreach_set("uv", uv.astype(np.float32).ravel())
    m.polygons.foreach_set("use_smooth", np.ones(len(faces), bool))
    for k, c in (color or {}).items():
        full = np.concatenate([c.reshape(-1, 3), np.ones((len(verts), 1))], 1)
        m.color_attributes.new(k, "FLOAT_COLOR", "POINT").data.foreach_set("color", full.astype(np.float32).ravel())
    m.update(calc_edges=True)
    ob = bpy.data.objects.new(name, m)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def highs(pieces):
    obs = []
    for p in pieces:
        v, f, uv, _ = build(p.name, p, range(len(p.s)), range(len(p.v)))
        three = np.stack([np.zeros_like(p.rough), p.rough, np.zeros_like(p.rough)], -1)
        obs.append(to_mesh(p.name + "High", v, f, uv, {"Paint": p.color, "Rough": three}))
    return obs


def low(name, pieces, dense=False):
    """The game's mesh: all pieces in one object, with zones and weights. dense: a row and a column more between each two."""
    V, F, U, Z, W, part = [], [], [], [], {}, []
    n = 0
    for k, p in enumerate(pieces):
        rows, cols = grid(p, dense)
        v, f, uv, (r0, c0, r1, c1) = build(p.name, p, rows, cols)
        V.append(v), F.append(f + n), U.append(uv)
        Z.append(p.zone[(r0 + r1) // 2, ((c0 + c1) // 2) % len(p.v)])
        for bone, w in p.weights.items():
            W.setdefault(bone, []).append((n, np.broadcast_to(w, p.S.shape)[np.ix_(rows, cols)].ravel()))
        part += [k] * len(v)
        n += len(v)
    ob = to_mesh(name, np.concatenate(V), np.concatenate(F), np.concatenate(U))
    ob.data.attributes.new("zone", "INT", "FACE").data.foreach_set("value", np.concatenate(Z).astype(np.int32))
    ob.data.attributes.new("part", "INT", "POINT").data.foreach_set("value", np.array(part, np.int32))
    full = {}
    for bone, bits in W.items():
        full[bone] = np.zeros(n)
        for start, w in bits:
            full[bone][start : start + len(w)] = w
    tools.weigh(ob, full)
    # A tube ends in a point: one vertex, triangles around it.
    b = bmesh.new()
    b.from_mesh(ob.data)
    bmesh.ops.remove_doubles(b, verts=b.verts, dist=0.00025)
    b.to_mesh(ob.data)
    b.free()
    return ob


def grid(p, dense):
    rows, cols = p.rows, sorted({0, *p.cols})
    if dense:
        rows = sorted({*rows, *[(a + b) // 2 for a, b in zip(rows, rows[1:])]})
        cols = sorted({*cols, *[(a + b) // 2 for a, b in zip(cols, cols[1:] + [len(p.v)])]})
    return rows, cols


def lend_normals(low_ob, dense_ob, pieces):
    """Gives the dense mesh the low one's shading normals, so that one normal map is right for both."""
    tree = KDTree(len(low_ob.data.vertices))
    for v in low_ob.data.vertices:
        tree.insert(v.co, v.index)
    tree.balance()
    at, normal = [], []
    for p in pieces:
        rows, cols = grid(p, False)
        pts = world(p.q[np.ix_(rows, cols)])
        n = np.array([[low_ob.data.vertices[tree.find(q)[1]].normal for q in line] for line in pts])
        more_r, more_c = grid(p, True)
        closed = np.concatenate([n, n[:, :1]], 1)
        n = np.stack([np.stack([np.interp(more_c, cols + [len(p.v)], line[:, k]) for line in closed]) for k in range(3)], -1)
        n = np.stack([np.stack([np.interp(more_r, rows, n[:, c, k]) for c in range(len(more_c))], 1) for k in range(3)], -1)
        at.append(world(p.q[np.ix_(more_r, more_c)]).reshape(-1, 3)), normal.append(n.reshape(-1, 3))
    at, normal = np.concatenate(at), np.concatenate(normal)
    tree = KDTree(len(at))
    for i, q in enumerate(at):
        tree.insert(q, i)
    tree.balance()
    dense_ob.data.normals_split_custom_set_from_vertices([Vector(normal[tree.find(v.co)[1]]).normalized() for v in dense_ob.data.vertices])


# ---------------------------------------------------------------- textures

def bake_colors(low_ob, high_obs, attribute, cage):
    """An attribute of the high meshes, projected onto the low one like the normals."""
    s = bpy.context.scene
    glow = bpy.data.materials.new("glow")
    glow.cycles.emission_sampling = "NONE"  # or millions of faces are sorted as lamps, for minutes
    glow.use_nodes = True
    t = glow.node_tree
    t.nodes.clear()
    a, e, o = (t.nodes.new(k) for k in ("ShaderNodeVertexColor", "ShaderNodeEmission", "ShaderNodeOutputMaterial"))
    a.layer_name = attribute
    t.links.new(a.outputs[0], e.inputs[0]), t.links.new(e.outputs[0], o.inputs[0])
    for h in high_obs:
        h.data.materials.clear()
        h.data.materials.append(glow)
    im = bpy.data.images.new("bake-" + attribute, SIZE, SIZE, float_buffer=True)
    im.colorspace_settings.name = "Non-Color"
    mat = bpy.data.materials.new("bake")
    mat.use_nodes = True
    node = mat.node_tree.nodes.new("ShaderNodeTexImage")
    node.image = im
    mat.node_tree.nodes.active = node
    low_ob.data.materials.clear()
    low_ob.data.materials.append(mat)
    bpy.ops.object.select_all(action="DESELECT")
    for h in high_obs:
        h.select_set(True)
    low_ob.select_set(True)
    bpy.context.view_layer.objects.active = low_ob
    s.cycles.samples = 8
    s.cycles.use_light_tree = False
    bpy.ops.object.bake(type="EMIT", use_selected_to_active=True, cage_extrusion=cage, margin=16)
    px = np.empty(SIZE * SIZE * 4, np.float32)
    im.pixels.foreach_get(px)
    low_ob.data.materials.clear()
    return px.reshape(SIZE, SIZE, 4)


def write(path, px):
    size = px.shape[0]
    im = bpy.data.images.new(os.path.basename(path), size, size)
    im.colorspace_settings.name = "Non-Color"
    full = np.ones((size, size, 4), np.float32)
    full[..., :3] = np.clip(px[..., :3], 0, 1)
    im.pixels.foreach_set(full.ravel())
    im.filepath_raw, im.file_format = path, "PNG"
    im.save()
    bpy.data.images.remove(im)


def read(path):
    im = bpy.data.images.load(path)
    im.colorspace_settings.name = "Non-Color"
    px = np.empty(len(im.pixels), np.float32)
    im.pixels.foreach_get(px)
    px = px.reshape(im.size[1], im.size[0], 4)
    bpy.data.images.remove(im)
    return px


def textures(ob, high_obs):
    os.makedirs(OUT, exist_ok=True)
    out = os.path.join(OUT, "glove")
    # AO on the high meshes where they are, close together; they share the low mesh's map.
    whole = [h.copy() for h in high_obs]
    for h in whole:
        h.data = h.data.copy()
        bpy.context.scene.collection.objects.link(h)
    tools.only(whole[0])
    for h in whole:
        h.select_set(True)
    bpy.ops.object.join()
    whole = bpy.context.view_layer.objects.active
    for h in high_obs:
        h.hide_render = True
    ob.hide_render = True
    s = bpy.context.scene
    s.world = s.world or bpy.data.worlds.new("Bake")
    s.world.light_settings.distance = 0.06
    ao = read(tools.bake(whole, [], out, SIZE, samples=64, passes=("ao",))["ao"])[..., 0]
    os.remove(out + "_ao.png")
    bpy.data.objects.remove(whole)
    ob.hide_render = False
    # Everything else with the pieces a meter apart, so that none catches its neighbor's surface.
    co = np.empty(len(ob.data.vertices) * 3, np.float32)
    ob.data.vertices.foreach_get("co", co)
    part = np.empty(len(ob.data.vertices), np.int32)
    ob.data.attributes["part"].data.foreach_get("value", part)
    away = co.reshape(-1, 3).copy()
    away[:, 0] += part
    ob.data.vertices.foreach_set("co", away.ravel())
    ob.data.update()
    for k, h in enumerate(high_obs):
        h.hide_render = False
        h.location.x = k
    tools.bake(ob, high_obs, out, SIZE, cage=0.006, samples=16, passes=("normal",))
    paint = bake_colors(ob, high_obs, "Paint", 0.006)[..., :3]
    rough = bake_colors(ob, high_obs, "Rough", 0.006)[..., 1]
    ob.data.vertices.foreach_set("co", co)
    ob.data.update()
    write(out + "_color.png", paint * (0.55 + 0.45 * ao[..., None]))
    write(out + "_orm.png", np.stack([ao, rough, np.zeros_like(ao)], -1))


# ---------------------------------------------------------------- pictures

VIEWS = {"back": (0.1, 0.25, -1), "thumb": (0, 1, -0.15), "palm": (0.05, 0.15, 1), "tips": (1, 0.05, 0.1), "little": (0, -1, -0.2), "open": (-1, 0.1, -0.25),
         "hero": (0.45, 0.75, -0.75), "under": (0.55, 0.6, 0.8)}


def way(name):
    return tuple(np.array(VIEWS[name]) @ AXES)


def test_shaft():
    b = bmesh.new()
    bmesh.ops.create_cube(b, size=1)
    ob = bpy.data.objects.new("testShaft", bpy.data.meshes.new("testShaft"))
    b.to_mesh(ob.data)
    b.free()
    ca, cp, ha, hp, r = SHAFT
    co = np.array([v.co for v in ob.data.vertices]) * [2 * ha, 700, 2 * hp] + [ca, 60, cp]
    ob.data.vertices.foreach_set("co", world(co).astype(np.float32).ravel())
    bpy.context.scene.collection.objects.link(ob)
    tools.modify(ob, "BEVEL", width=r / 1000, segments=4)
    tools.zone(ob, "shaft")
    return ob


def main():
    tools.fresh()
    pieces = [hand(), *[finger(i, n) for i, n in enumerate(FINGERS)], thumb(), cuff()]
    for p in pieces:
        print("PIECE", p.name, "length", round(p.length, 1), "around", round(p.around.max(), 1), p.S.shape)
    ob, dense = low("leftGlove", pieces), low("leftGloveHD", pieces, dense=True)
    lend_normals(ob, dense, pieces)
    dense.hide_render = True
    at = world([20, 5, 0])
    high_obs = [] if WAY == "look" else highs(pieces)
    if WAY == "form":
        clay(ob, dense, high_obs, at)
        return
    if high_obs:
        textures(ob, high_obs)
    out = os.path.join(OUT, "glove")
    gear = tools.material("Gear", out + "_color.png", out + "_normal.png", out + "_orm.png")
    for o in [o for o in bpy.data.objects if o not in (ob, dense)]:
        bpy.data.objects.remove(o)
    for o in (ob, dense):
        o.data.attributes.remove(o.data.attributes["part"])
        o.data.materials.append(gear)
        tools.tint(o)
        o.hide_render = False
    tools.counts([ob, dense])
    tools.save("glove")
    if WAY:
        pictures(ob, dense, at)


def clay(ob, dense, high_obs, at):
    """The shapes alone: high, low, dense."""
    test_shaft()
    ob.hide_render = True
    see = lambda name, views: tools.look(LOOK + name, [way(k) for k in views], at=at, size=0.30, each=(700, 700), clay=True)
    see("high.png", ("back", "hero", "thumb"))
    see("high2.png", ("palm", "tips", "under"))
    for h in high_obs:
        h.hide_render = True
    ob.hide_render = False
    see("low.png", ("back", "hero", "under"))
    tools.counts([ob, dense])


def pictures(ob, dense, at):
    dense.hide_render = True
    shaft = test_shaft()
    tools.tint(shaft)
    shaft.data.materials.append(tools.material("Shaft", rough=0.35))
    tools.look(LOOK + "1.png", [way(k) for k in ("back", "hero", "thumb")], at=at, size=0.30, each=(800, 800))
    tools.look(LOOK + "2.png", [way(k) for k in ("palm", "tips", "under")], at=at, size=0.30, each=(800, 800))
    tools.look(LOOK + "3.png", [way(k) for k in ("little", "open", "back")], at=at, size=0.34, each=(800, 800))
    ob.hide_render, dense.hide_render = True, False
    tools.look(LOOK + "hd.png", [way(k) for k in ("back", "hero", "under")], at=at, size=0.26, each=(1000, 1000))
    ob.hide_render, dense.hide_render = False, True
    tools.look(LOOK + "far.png", ["front", "three", "back"], at=at, size=1.1, each=(700, 700))
    arm, _ = build_rig()
    tools.bind(ob, arm)
    axis = AXES[1]
    for turn in (40, 70):
        for name in ("leftFingers1", "leftFingers2"):
            bone = arm.pose.bones[name]
            bone.rotation_mode = "QUATERNION"
            local = bone.bone.matrix_local.to_3x3().inverted() @ Vector(axis)
            bone.rotation_quaternion = Quaternion(local, math.radians(turn) * TURN)
        shaft.hide_render = True
        tools.look(LOOK + f"open{turn}.png", [way(k) for k in ("back", "thumb", "under")], at=at, size=0.36, each=(800, 800), objects=[ob])


TURN = 1.0  # which way around the thumb's axis opens the hand

if __name__ == "__main__":
    main()
