"""The left skate, and the goalie's: boot, toe cap, tongue, tendon guard, laces, outsole, holder and steel.

  blender -t 5 -b --factory-startup -P skate.py [-- --draft --look]

Made in a frame of its own in millimeters: x from the ankle toward the toe, y outward (the little toe's side), z up from the ice.
The boot is one spline surface S(u, v): u goes around from the toe (0) over the outer side to the heel (10) and back along the inner
side (20); v from the sole's edge (0) to the opening (6). Whatever sits on the boot (cap, flash, eyelets, cowling) is placed by S.
"""
import hashlib, os, sys

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import surface as sf
import tools
from rig import rig

SIZE = 1024 if "--draft" in sys.argv else 2048
OUT = os.path.join(tools.WORK, "parts", "skate")
LOOK = os.path.join(tools.WORK, "look", "skate-")
FOOT = rig()["frames"]["leftFoot"]
ALONG = np.array(FOOT["along"])
AXES = np.array([ALONG, np.cross([0, 0, 1], ALONG), [0, 0, 1]])  # along, outward, up
RAISE, LEAN = 4, 0.20  # mm the boot stands higher than drawn; how far the cuff leans over the bent shin above z = 140

# The outer half, toe to heel. Each row runs from the sole's edge up to the opening: throat, eyestay, corner, collar.
HALF = [
    [(221, 0, 62), (230.5, 0, 76), (229, 0, 92), (216, 0, 105.5), (193, 0, 114), (165, 0, 123.5), (138, 0, 135)],
    [(207, 27, 62), (213.5, 35, 77), (211, 33, 93), (200, 26, 106.5), (182, 18, 115.5), (159, 12.5, 125), (136.5, 9, 135.5)],
    [(173, 38, 61), (177, 47, 77), (175, 47, 94), (169, 41, 109), (159, 32, 121.5), (146, 23, 133.5), (130, 15.5, 141)],
    [(133, 41, 61), (135, 50, 79), (134, 49.5, 99), (131, 43.5, 117), (126, 34.5, 131.5), (119, 26, 142), (110, 18.5, 149.5)],
    [(90, 35, 63), (90, 43.5, 82), (90, 44, 104), (91, 40, 126), (91, 34, 143.5), (90, 27, 156), (87, 20, 165)],
    [(45, 30.5, 65), (45, 37.5, 85), (47, 39.5, 108), (52, 39, 132), (58, 36, 155), (63, 30, 172), (68, 23, 184)],
    [(8, 30, 66.5), (6, 35.5, 84), (6, 37, 106), (12, 43, 133), (26, 42.5, 163), (42, 37, 189), (57, 28, 208)],
    [(-30, 27.5, 68), (-34, 32.5, 84), (-34, 32, 104), (-26, 35, 133), (-7, 41, 168), (16, 41, 201), (43, 34, 231)],
    [(-49, 21.5, 69), (-54, 25.5, 84), (-54, 24.5, 104), (-42, 26, 133), (-31, 33, 168), (-19, 37, 204), (1, 37, 234)],
    [(-57.5, 11.5, 69.5), (-63.5, 14, 84), (-63.5, 13.5, 103), (-51, 14.5, 131), (-43, 19.5, 166), (-40, 23, 202), (-34, 25, 230)],
    [(-61, 0, 70), (-67, 0, 84), (-67, 0, 103), (-54, 0, 130), (-46, 0, 165), (-46, 0, 200), (-48, 0, 227)],
]


def net(goalie):
    """The 20 by 7 points the boot's surface runs through."""
    outer, inner = np.array(HALF, float), np.array(HALF, float)
    inner[..., 1] *= -1
    inner[4:6, 0, 1] *= 0.80  # the arch
    inner[4:6, 1, 1] *= 0.87
    inner[4:6, 2, 1] *= 0.95
    inner[1:3, :4, 1] *= 1.05  # the big toe's side is fuller
    inner[6:8, 3:5] += (4, 0, 6)  # the inner ankle lies higher and farther ahead
    outer[6:8, 3:5] += (-2, 0, -4)
    p = np.concatenate([outer, inner[9:0:-1]])
    p[..., 1] -= 7 * sf.step(p[..., 0], 100, 230)  # the toe turns in
    return stand(p, goalie)


def stand(p, goalie):
    """From the drawing's upright boot to the one in the bind pose. The goalie's stands lower and has a lower cuff."""
    p = np.array(p, float)
    x, z = p[..., 0], p[..., -1]
    x += LEAN * np.maximum(z - 140, 0)
    if goalie:
        z -= 0.3 * np.maximum(z - 140, 0) + 16
    z += RAISE
    return p


class Boot:
    def __init__(self, goalie):
        self.goalie, self.net = goalie, net(goalie)

    def at(self, u, v):
        """Points and outward normals for arrays u and v of one length."""
        f = lambda u, v: np.einsum("nc,nr,crk->nk", sf.basis(20, u, True), sf.basis(7, v), self.net)
        u, v = np.broadcast_arrays(np.atleast_1d(np.asarray(u, float)), np.atleast_1d(np.asarray(v, float)))
        w = np.clip(v, 0.02, 5.98)
        return f(u, v), sf.unit(np.cross(f(u + 0.02, w) - f(u - 0.02, w), f(u, w + 0.02) - f(u, w - 0.02)))

    def rows(self, u, v):
        """The same over a grid [u, v]."""
        p, n = self.at(np.repeat(u, len(v)), np.tile(v, len(u)))
        return p.reshape(len(u), len(v), 3), n.reshape(len(u), len(v), 3)


# ---- the tongue, a curved plate along a line in the side view, which the laces and the bow lie on -----------------------------
TONGUE = [(152, 120), (131, 139), (112, 153.5), (96, 168), (84, 188), (78, 211), (81, 236), (95, 262), (112, 285)]


class Tongue:
    def __init__(self, goalie):
        c = np.array(TONGUE, float)
        c[:, 0] -= LEAN * np.maximum(c[:, 1] - 140, 0)
        self.line = stand(c, goalie)
        self.t = sf.even(self.line, 201)
        self.points = sf.curve(self.line, self.t)
        self.long = np.linalg.norm(np.diff(self.points, axis=0), axis=1).sum()

    def frame(self, s):
        t = np.interp(s, np.linspace(0, 1, 201), self.t)
        d = sf.unit(self.points[-1] - self.points[-2])
        c = sf.curve(self.line, t) + np.maximum(s - 1, 0)[:, None] * self.long * d
        d = sf.unit(sf.curve(self.line, np.minimum(t + 0.01, 8)) - sf.curve(self.line, np.maximum(t - 0.01, 0)))
        return c, np.stack([d[:, 1], -d[:, 0]], 1), np.interp(s, [0, 0.3, 0.55, 0.7, 1], [20, 24, 32, 44, 56])

    def at(self, s, y, lift=0.0):
        """Points on the outer face, y mm around from the middle, and the normals there."""
        s, y, lift = np.broadcast_arrays(*(np.atleast_1d(np.asarray(k, float)) for k in (s, y, lift)))
        c, n, r = self.frame(s)
        a = y / r
        p = np.stack([c[:, 0] + n[:, 0] * ((r + lift) * np.cos(a) - r), (r + lift) * np.sin(a), c[:, 1] + n[:, 1] * ((r + lift) * np.cos(a) - r)], 1)
        return p, np.stack([n[:, 0] * np.cos(a), np.sin(a), n[:, 1] * np.cos(a)], 1)

    def near(self, p):
        """The place along the line closest to a point."""
        return np.argmin(np.hypot(self.points[:, 0] - p[0], self.points[:, 1] - p[2])) / 200


# ---- pieces -------------------------------------------------------------------------------------------------------------------
def shell(b, boot):
    u = np.arange(0, 41) / 40
    u = np.interp(u, np.linspace(0, 1, 801), sf.even(boot.net[:, 2], 801, True))
    v = np.array([0, 0.7, 1.5, 2.3, 3.1, 3.9, 4.7, 5.4, 6])
    p, n = boot.rows(u[:-1], v)
    edge, out = p[:, -1], n[:, -1]
    up = sf.unit(p[:, -1] - p[:, -2])
    thick = (3.2 + 4.8 * sf.step(np.minimum(u, 20 - u)[:-1], 5.5, 8))[:, None]
    rim = np.stack([edge + up * 1.3 - out * thick * 0.5, edge - out * thick, edge - out * (thick + 1.5) - up * 24], 1)
    v = np.r_[v, 6.2, 6.4, 8]
    verts, faces, corners = sf.sheet(np.concatenate([p, rim], 1), u, v, around=True)
    # What lies wholly under the toe cap is left out.
    keep = [k for k, f in enumerate(faces) if not all(verts[i][0] > border(verts[i][2], boot) + 5 for i in f)]
    corners = [c for k in keep for c in corners[4 * k : 4 * k + 4]]
    b.add("shell", verts, [faces[k] for k in keep], corners, "skate")


def border(z, boot):
    """How far back the toe cap reaches at the height z."""
    return 168 + 14 * (z - boot.net[0, 0, 2]) / 60


def cap(b, boot):
    u = np.linspace(-2.15, 2.15, 19)
    v = np.linspace(0, 5.5, 111)
    top = []
    for k in u:
        p, _ = boot.at(np.full(111, k), v)
        over = p[:, 0] - border(p[:, 2], boot)
        i = np.nonzero(over >= 0)[0]
        top.append(np.interp(0, [-over[i[-1] + 1], -over[i[-1]]][::-1], [v[i[-1]], v[i[-1] + 1]]) if len(i) else 0.0)
    share = np.array([0, 0.16, 0.36, 0.58, 0.8, 0.985, 1.0])
    lift = np.array([2.2, 2.4, 2.4, 2.4, 2.3, 2.1, -0.6])
    p, n = boot.at(np.repeat(u, 7), np.outer(top, share).ravel())
    p = (p + n * np.tile(lift, 19)[:, None]).reshape(19, 7, 3)
    b.add("cap", *sf.sheet(p, u, share), "black")


def flash(b, boot):
    """A raised band low around the heel, cut on a slant at both ends: the skate's own accent color."""
    u = np.r_[3.9, np.linspace(4.5, 15.5, 17), 16.1]
    end = np.abs(u - 10)
    lo, hi = np.full(19, 0.34), np.interp(end, [0, 5.5, 6.1], [1.02, 0.86, 0.36])
    rows = []
    for f, h in ((-0.05, -0.6), (0.05, 1.1), (0.95, 1.1), (1.05, -0.6)):
        p, n = boot.at(u, lo + (hi - lo) * f)
        rows.append(p + n * h)
    b.add("flash", *sf.sheet(np.stack(rows, 1), u * 10, np.array([0.0, 1, 11, 12])), "skateTrim")


def tongue(b, t):
    s = np.array([0, 0.14, 0.28, 0.42, 0.55, 0.67, 0.78, 0.87, 0.94, 0.98, 1.0])
    wide = np.interp(s, [0, 0.3, 0.55, 0.68, 0.94, 0.98, 1], [15, 22, 31, 43, 46, 42, 33])
    thick = np.interp(s, [0, 0.4, 0.8, 0.98, 1], [5, 6, 10, 9, 6])
    ring, a = [], []
    outer = np.array([-1, -0.82, -0.6, -0.3, 0, 0.3, 0.6, 0.82, 1])
    for y in outer:
        ring.append(t.at(s + 0.035 * (1 - y * y) * sf.step(s, 0.85, 1), y * wide, -0.18 * thick * abs(y) ** 6)[0])
    for y in (1.03, 0.9, 0.45, 0, -0.45, -0.9, -1.03):
        ring.append(t.at(s + 0.035 * max(1 - y * y, 0) * sf.step(s, 0.85, 1), y * wide, -thick * (0.5 if abs(y) > 1 else 1))[0])
    a = np.r_[np.arange(16.0), 16]
    verts, faces, corners = sf.sheet(np.array(ring), a, s, around=True, flip=True)
    zones = ["black" if 2 <= i <= 5 and j < 8 else "white" for i in range(16) for j in range(10)]
    b.add("tongue", verts, faces, corners, zones)
    end = np.array(ring)[:, -1]
    b.add("tongue", end, [list(range(16))[::-1]], [(50 + p[1] / 100, p[0] / 100) for p in end[::-1]], "white")


def guard(b, boot):
    """The tendon guard: it lies on the boot's back, then rises above the collar and narrows to a round top."""
    y = np.linspace(-1, 1, 9)
    rows = []
    for v, w, h in ((3.5, 0.75, -0.8), (3.6, 0.8, 1.8), (4.4, 1.12, 2.2), (5.2, 1.22, 2.2), (5.98, 1.2, 2.2)):
        p, n = boot.at(10 + y * w, np.full(9, v))
        rows.append(p + n * h)
    base = rows[-1]
    flat = base[4] * [1, 0, 1]
    for f, x, z in ((0.97, 1.5, 13), (0.86, 1.8, 25), (0.66, 0, 34), (0.34, -2.5, 39.5)):
        d = base - flat
        rows.append(flat + d * [f * f, f, f * f] + [x, 0, z * (0.8 if boot.goalie else 1)])
    outer = np.array(rows).transpose(1, 0, 2)
    # The inner face: the same rows, thinner ahead, 4.5 mm farther in.
    inner = (outer * [1, 0.86, 1] + [4.5, 0, 0])[::-2]
    a = np.arange(15.0)
    ring = np.concatenate([outer, inner])
    b.add("guard", *sf.sheet(ring, a, np.arange(9.0) * 1.25, around=True), "skate")
    b.add("guard", ring[:, -1], [list(range(14))], [(50 + p[1] / 100, p[0] / 100) for p in ring[:, -1]], "skate")


def eyelets(boot):
    """Eight on each side, evenly along the eyestay: their u, and the points."""
    u = np.linspace(1.25, 7.0, 200)
    p = boot.at(u, np.full(200, 6.0))[0]
    run = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    u = np.interp(np.linspace(0.02, 0.93, 8) * run[-1], run, u)
    return u, 5.38


def ribbon(b, name, points, normals, wide=7.2, thick=1.7, shift=0.0):
    """A flat lace along points; open below, where nobody looks."""
    t = sf.unit(np.gradient(points, axis=0))
    side = sf.unit(np.cross(t, normals))
    up = np.cross(side, t)
    across = [(-0.5, -0.5), (-0.36, 1), (0.36, 1), (0.5, -0.5)]
    at = np.stack([points + side * wide * y + up * (thick / 2) * z for y, z in across], 1)
    run = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))]
    b.add(name, *sf.sheet(at, run + shift, np.array([-1, -0.72, 0.72, 1]), flip=True), "white")


def laces(b, boot, t):
    u, v = eyelets(boot)
    hole = [boot.at(k, np.full(8, v)) for k in (u, 20 - u)]
    lip = [boot.at(k, np.full(8, 5.97)) for k in (u, 20 - u)]
    station = [t.near(p) for p in hole[0][0]]
    count = 0

    def cross(i, j, side, lift):
        nonlocal count
        pts, nrm = [], []
        for k, where, h in ((i, hole, -1.2), (i, lip, 2.4)):
            pts.append(where[side][0][k] + where[side][1][k] * h), nrm.append(where[side][1][k])
        y0, y1 = lip[side][0][i][1], lip[1 - side][0][j][1]
        for f in (0.2, 0.5, 0.8):
            p, n = t.at(station[i] + (station[j] - station[i]) * f, y0 + (y1 - y0) * f, 2.0 + lift * (1 - abs(f - 0.5) * 3))
            pts.append(p[0]), nrm.append(n[0])
        for k, where, h in ((j, lip, 2.4), (j, hole, -1.2)):
            pts.append(where[1 - side][0][k] + where[1 - side][1][k] * h), nrm.append(where[1 - side][1][k])
        # A soft lace takes its corners round.
        way = sf.basis(7, np.array([0, 0.75, 1.4, 2.2, 3, 3.8, 4.6, 5.25, 6]))
        pts = np.array(pts)
        pts[[1, 5]] = pts[[1, 5]] * 0.7 + (pts[[0, 4]] + pts[[2, 6]]) * 0.15 + np.array(nrm)[[1, 5]] * 0.8
        ribbon(b, "lace", way @ pts, sf.unit(way @ np.array(nrm)), shift=1000 * count)
        count += 1

    bar, n = boot.at(np.linspace(u[0], -u[0], 9), np.array([v, 5.44, 5.5, 5.52, 5.52, 5.52, 5.5, 5.44, v]))  # straight across, below the throat
    ribbon(b, "lace", bar + n * np.array([-1.2, 1.2, 1.8, 1.8, 1.8, 1.8, 1.8, 1.2, -1.2])[:, None], n, shift=1000 * count)
    count += 1
    for i in range(7):
        cross(i, i + 1, i % 2, 0)
        cross(i, i + 1, 1 - i % 2, 1.7)
    # The bow lies flat on the tongue: two loops and two ends around a small knot.
    s = station[7] + 0.035
    lay = lambda ps, h: t.at(s - np.array([p[1] for p in ps]) / t.long, np.array([p[0] for p in ps]), h)
    for m in (1, -1):
        loop = sf.curve([(2, 0), (14, 1), (27, 8), (34, 17), (30, 24.5), (19, 20), (9, 9), (2, 2)], np.linspace(0, 7, 11))
        ribbon(b, "lace", *lay(loop * [m, 1], np.linspace(4.2, 2.6, 11)), 6.4, 1.7, 1000 * count)
        tail = sf.curve([(1, 2), (6, 15), (9, 30), (15, 44)], np.linspace(0, 3, 5))
        ribbon(b, "lace", *lay(tail * [m, 1], [3.6, 2.6, 2.2, 2, 1.8]), 6.4, 1.7, 1000 * (count + 1))
        count += 2
    ribbon(b, "lace", *lay([(-5.5, 2), (-3, 1), (0, 0.6), (3, 1), (5.5, 2)], np.array([2.5, 5.2, 6, 5.2, 2.5])), 9, 2, 1000 * count)


def outsole(b, boot):
    u = np.linspace(0, 20, 31)
    p, n = boot.at(u[:-1], np.zeros(30))
    n = sf.unit(n * [1, 1, 0])
    rows = np.stack([p + n * o + [0, 0, z] for o, z in ((0.2, 1.2), (1.6, 0.6), (1.6, -3.4), (0.2, -5))], 1)
    b.add("outsole", *sf.sheet(rows[:, ::-1], u, np.array([0.0, 1, 2, 3]), around=True, flip=True), "black")
    b.add("outsole", rows[:, 3], [list(range(30))[::-1]], [(100 + q[0] / 100, q[1] / 100) for q in rows[::-1, 3]], "black")


def sole(boot, x):
    """The height of the outsole's underside at x."""
    e = boot.net[:11, 0]
    return np.interp(x, e[::-1, 0], e[::-1, 2]) - 5


def holder(b, boot):
    """White, two towers with an open window between them over a slim bridge. A grid seen from the side, given its thickness, then bevelled."""
    back = [[-49, 6], [-53, 6], [-54.5, 15], [-54, 7], [-53.5, 4], [-54, 8], [-56, 17], [-58, 25], [-58, 25]]
    fore = [[140, 203], [140, 213], [131, 216.5], [138, 215], [140, 213], [136, 213], [126, 215], [117, 217], [117, 217]]
    wide = [4.4, 6.0, 7.0, 7.2, 8.4, 13, 22, 28, 28]
    rise = [None, None, None, 0.16, 0.42, 0.66, 0.85]
    tower, gap = np.linspace(0, 1, 7), 4
    xs = [("back", c) for c in tower] + [("gap", c) for c in np.linspace(0, 1, gap + 2)[1:-1]] + [("fore", c) for c in tower]

    def point(i, j):
        kind, c = xs[i]
        x = back[j][1] + (fore[j][0] - back[j][1]) * c if kind == "gap" else np.interp(c, [0, 1], (back if kind == "back" else fore)[j])
        low = 19.5 + (3 if x > 205 else 0) * (j == 0)
        z = [low, 27.5, 34 - 2.0 * (kind == "gap")][j] if j < 3 else 0
        if j >= 3:
            z = sole(boot, x) - (0 if j == 8 else 3.2 if j == 7 else (1 - rise[j]) * (sole(boot, x) - 34))
        y = wide[j]
        if kind != "gap" and j >= 5:  # the flanges, rounded in plan and as broad as the sole allows
            k = np.array([0.62, 0.90, 1, 1, 0.98, 0.93, 0.78]) if kind == "back" else np.array([0.80, 1.02, 1.16, 1.2, 1.14, 0.98, 0.66])
            y *= 1 + (np.interp(c, tower, k) - 1) * [0.35, 0.75, 1, 1][j - 5]
        if (kind == "fore" and c == 1) or (kind == "back" and c == 0):
            y *= 0.8 if j < 5 else 1
        return x, y, z, -5 * float(sf.step(x, 110, 225)) * (0 if j < 4 else (j - 3) / 5)

    verts, index, faces = [], {}, []
    for side in (1, -1):
        for i in range(len(xs)):
            for j in range(3 if xs[i][0] == "gap" else 9):
                x, y, z, off = point(i, j)
                index[side, i, j] = len(verts)
                verts.append((x, side * y + off, z))
    cells = [(i, j) for i in range(len(xs) - 1) for j in range(8) if j < 2 or (xs[i][0] == xs[i + 1][0] != "gap")]
    uses = {}
    for i, j in cells:
        q = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]
        faces.append([index[(1, *k)] for k in q])
        faces.append([index[(-1, *k)] for k in q[::-1]])
        for k in range(4):
            uses.setdefault(tuple(sorted((q[k], q[(k + 1) % 4]))), []).append((q[k], q[(k + 1) % 4]))
    for e in uses.values():
        if len(e) == 1 and not (e[0][0][1] == 8 and e[0][1][1] == 8):
            m, n = e[0]
            faces.append([index[(1, *n)], index[(1, *m)], index[(-1, *m)], index[(-1, *n)]])
    ob = tools.mesh("holder", verts, faces)
    tools.modify(ob, "BEVEL", width=1.5, segments=1, limit_method="ANGLE", angle_limit=np.radians(48))
    b.add_object("holder", ob, "holder")
    # The trigger that lets the steel go, in the front tower's back edge.
    x0, x1, z0, z1 = 131.5, 141, 36.5, 45
    corner = [(x, y, z) for x in (x0, x1) for y in (-3.6, 3.6) for z in (z0, z1)]
    corner[1], corner[3] = (x0 + 3, -3.6, z1), (x0 + 3, 3.6, z1)
    box = tools.mesh("trigger", corner, [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (1, 5, 7, 3), (0, 2, 6, 4)])
    tools.modify(box, "BEVEL", width=1.0, segments=1)
    b.add_object("trigger", box, "black", 0.8)


def steel(b, goalie):
    """The runner. Its lowest point is z = 0, under the middle of the foot."""
    r, half, x0, x1, hold = (9000, 2.0, -72, 236, 14) if goalie else (3000, 1.75, -62, 227, 11)
    rock = lambda x: (x - 85) ** 2 / (2 * r)
    heel = [(x0 + hold, 35), (x0 + 4, 32.5), (x0 + 0.8, 26), (x0, 18), (x0 + 1.5, 10.5), (x0 + 6, 5.2), (x0 + 13, rock(x0 + 13) + 0.6)]
    toe = [(x1 - 27, rock(x1 - 27) + 0.3), (x1 - 17, rock(x1 - 17) + 1.8), (x1 - 8, 7.5), (x1 - 2.5, 14), (x1, 21), (x1 - 0.8, 28), (x1 - 4.5, 33), (x1 - hold, 35)]
    flat = [(x, rock(x)) for x in (-32, -8, 18, 42, 64, 85, 106, 128, 152, 176)]
    line = np.array(heel + flat + toe)
    top = np.stack([np.clip(line[:, 0], x0 + hold + 1, x1 - hold - 1), np.clip(line[:, 1], 32, 34)], 1)
    n = len(line)
    run = np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))]
    face = lambda y: np.stack([np.stack([k[:, 0], np.full(n, y), k[:, 1]], 1) for k in (line, line * [1, 1] + (top - line) * 0.14, top)], 1)
    b.add("steel", *sf.sheet(face(half), run, np.array([0, 0.14, 1])), "steel")
    b.add("steel", *sf.sheet(face(-half), run + 1000, np.array([0, 0.14, 1]), flip=True), "steel")
    under = np.stack([np.stack([line[:, 0], np.full(n, y), line[:, 1]], 1) for y in (half, -half)], 1)
    b.add("steel", *sf.sheet(under, run + 2000, np.array([0.0, 1]), flip=True), "steel")


def cowling(b, boot):
    """The goalie's plastic shell around the lower boot, down to the runner, highest over the toe."""
    u = np.linspace(0, 20, 37)
    w = u[:-1]
    side = np.minimum(w, 20 - w)
    top = np.interp(side, [0, 1.6, 2.6, 4.6, 7, 8.5, 10], [2.75, 2.5, 1.95, 1.3, 1.35, 1.75, 1.95])
    foot, n0 = boot.at(w, np.zeros(36))
    n0 = sf.unit(n0 * [1, 1, 0])
    x = foot[:, 0]
    turn = -7 * sf.step(x, 100, 230)  # the toe turns in, the runner does not
    off = foot[:, 1] - turn
    low = lambda y, z, grow, c: np.stack([85 + (x - 85) * grow, c * turn + np.sign(off) * np.minimum(np.abs(off), y), np.full(36, float(z))], 1)
    rows = [low(6.5, 22, 1.0, 0), low(8.5, 31, 1.02, 0), low(17, 39, 1.03, 0.4), foot + n0 * 3.5 - [0, 0, 2]]
    more = 1 + 0.5 * (1 - sf.step(side, 2, 3))  # room for the toe cap
    for f, h in ((0.35, 5), (0.72, 5), (0.985, 4.6), (1.0, 3.4), (0.97, 0.6)):
        p, n = boot.at(w, top * f)
        rows.append(p + n * (h * more)[:, None])
    b.add("cowling", *sf.sheet(np.stack(rows, 1), u, np.arange(9.0), around=True), "white")


def skate(goalie):
    b, boot, t = sf.Body(), Boot(goalie), Tongue(goalie)
    shell(b, boot), cap(b, boot), flash(b, boot), tongue(b, t), guard(b, boot), laces(b, boot, t), steel(b, goalie)
    if goalie:
        cowling(b, boot)
    else:
        outsole(b, boot), holder(b, boot)
    return b, boot


def world(v):
    return np.asarray(v, float) / 1000 @ AXES + np.array(FOOT["under"])


def local(v):
    return (np.asarray(v, float) - np.array(FOOT["under"])) @ AXES.T * 1000


# ---- surface ------------------------------------------------------------------------------------------------------------------
class Paint:
    """Height (mm), tone, roughness and metal for the texels of one piece after the other, written into the whole sheet."""

    def __init__(self, r, b):
        self.r, self.b = r, b
        self.height, self.tone, self.rough, self.metal = np.zeros((r.n, r.n)), np.ones((r.n, r.n)), np.full((r.n, r.n), 0.5), np.zeros((r.n, r.n))

    def piece(self, name):
        m = self.r.part == self.b.names.index(name)
        at = self.r.at[m]
        return m, at, self.r.a[m], self.r.b[m], lambda size, seed, octaves=3, way=(1, 1, 1): sf.noise(at * np.array(way), size * 1000, seed, octaves)

    def put(self, m, height=0.0, tone=1.0, rough=0.5, metal=0.0):
        self.height[m], self.tone[m], self.rough[m], self.metal[m] = height, tone, rough, metal


def line(d, w):
    return np.exp(-((d / w) ** 2))


def stitch(d, along, pitch=3.4):
    """A sewn line: a thread that dips every few millimeters, lying in a shallow furrow. Height, and where the thread is."""
    f = np.abs((along / pitch) % 1 - 0.5) * 2
    thread = line(d, 0.62) * (1 - sf.step(f, 0.62, 0.9))
    return 0.5 * thread - 0.28 * line(d, 1.3), thread


def box(x, z, cx, cz, hx, hz, r):
    """Signed distance to a rounded box, below 0 inside."""
    a, b = np.abs(x - cx) - hx + r, np.abs(z - cz) - hz + r
    return np.hypot(np.maximum(a, 0), np.maximum(b, 0)) + np.minimum(np.maximum(a, b), 0) - r


def paint(ob, b, boot, ao):
    r = sf.Raster(ob, SIZE, local)
    w = Paint(r, b)

    m, at, u, v, noise = w.piece("shell")
    x, z = at[:, 0], at[:, 2]
    e = np.linspace(0, 20, 121)
    d, along = sf.near3(boot.at(e, np.full(121, 6.0))[0], at)
    half = np.minimum(u, 20 - u)
    band = 17 - 3 * sf.step(half, 6.4, 7.6)  # the eyestay's facing, which goes over into the collar's soft edge
    outside = 1 - sf.step(v, 5.9, 6.4)  # over the rim into the lining
    lean = LEAN * np.maximum(z - 144, 0)
    # Two seams seen from the side: the ankle's soft upper over the hard quarter, and the heel counter.
    soften = lambda ps: sf.curve(ps, np.linspace(0, len(ps) - 1, 33))
    upper = soften([(-56, 183), (-14, 170), (24, 149), (66, 132), (106, 126), (140, 135)])
    heel = soften([(-78, 121), (-40, 120), (-4, 113), (26, 95), (44, 62)])
    seam, run = sf.near(upper, x - lean, z)
    above = sf.step(z - np.interp(x - lean, *upper.T), -0.4, 0.4)
    counter, back = sf.near(heel, x, z)
    low = sf.step(np.interp(x, *heel.T) - z, -0.4, 0.4) * (x < 44)
    fine, soft = noise(0.0011, 1, 2), noise(0.012, 2)
    weave = np.sin((x + z) * 2 * np.pi / 2.4) * np.sin((x - z) * 2 * np.pi / 2.4)
    s1, t1 = stitch(d - 4, along)
    s2, t2 = stitch(d - band + 2.2, along)
    s3, t3 = stitch(seam - 2.6, run)
    s4, t4 = stitch(counter - 2.6, back)
    facing = 1 - sf.step(d - band, -0.5, 0.5)
    s3, t3, s4, t4 = s3 * (1 - facing) * above, t3 * (1 - facing) * above, s4 * low * (1 - above), t4 * low * (1 - above)
    h = 0.7 * facing + 0.5 * above * (1 - facing) + 0.8 * low + s1 + s2 + s3 + s4 + 0.05 * fine + 0.10 * weave * above * (1 - facing) + 0.03 * soft
    tone = 0.84 - 0.10 * above + 0.05 * soft + 0.05 * weave * above + 0.10 * low * (1 - facing) + 0.16 * np.maximum.reduce([t1, t2, t3, t4])
    rough = 0.40 + 0.26 * above * (1 - facing) + 0.10 * facing + 0.05 * soft + 0.03 * fine - 0.05 * low
    knock = sf.step(noise(0.0016, 5, 2, (0.12, 0.3, 0.7)) + 0.35 * noise(0.05, 6), 1.0, 1.5) * (1 - above)
    h, tone, rough, metal = h - 0.08 * knock, tone + 0.05 * knock, rough + 0.2 * knock, np.zeros(len(x))
    us, vs = eyelets(boot)
    for k in np.r_[us, 20 - us]:
        c = np.linalg.norm(at - boot.at(k, vs)[0][0], axis=1)
        on = c < 4.9
        h = np.where(on, 0.7 + 0.7 * line(c - 3.7, 0.9) - 0.8 * (c < 2.5), h)
        tone, rough, metal = np.where(on, np.where(c < 2.4, 0.25, 1.0), tone), np.where(on, np.where(c < 2.4, 0.9, 0.26), rough), np.where(on & (c > 2.4), 1.0, metal)
    into = lambda a, b: b + (a - b) * outside
    w.put(m, into(h, 0.7 + 0.08 * fine), into(tone, 0.72 + 0.1 * soft), into(rough, 0.93), metal * outside)

    m, at, u, share, noise = w.piece("cap")
    scuff = sf.step(noise(0.0016, 7, 2, (0.5, 0.12, 0.8)) + 0.35 * noise(0.03, 8) + 0.3 * sf.step(at[:, 0], 195, 228), 0.95, 1.5)
    w.put(m, -0.5 * line(at[:, 0] - border(at[:, 2], boot) - 5, 0.8) + 0.02 * noise(0.002, 9), 0.92 + 0.04 * noise(0.02, 10) + 0.08 * scuff, 0.32 + 0.05 * noise(0.02, 11) + 0.22 * scuff)

    m, at, u, f, noise = w.piece("flash")
    scuff = sf.step(noise(0.0014, 12, 2, (0.1, 0.1, 1)) + 0.4 * noise(0.04, 13), 0.95, 1.5)
    w.put(m, 0.3 * line(f - 6, 3.6) - 0.05 * scuff, 0.97 - 0.12 * scuff, 0.36 + 0.2 * scuff)

    m, at, a, s, noise = w.piece("tongue")
    dark = r.zone[m] == tools.ZONE["black"]
    edge = np.minimum(np.minimum(a - 2, 6 - a) * 10.5, (0.94 - s) * 190)
    sew, thread = stitch(edge - 3, s * 190 + a * 10)
    quilt = np.abs((s * 190 / 16) % 1 - 0.5) * 2
    fuzz, mat = noise(0.0016, 14, 3), noise(0.012, 15)
    w.put(m, np.where(dark, sew - 0.9 * line(1 - quilt, 0.10) * sf.step(edge, 3, 6) + 0.06 * fuzz, 0.16 * fuzz),
          np.where(dark, 0.80 + 0.06 * mat + 0.05 * fuzz + 0.2 * thread, 0.84 + 0.06 * fuzz + 0.05 * mat), np.where(dark, 0.74, 0.96))

    m, at, a, s, noise = w.piece("guard")
    outer = a <= 8
    ribs = sum(line(at[:, 2] - k, 1.1) for k in (236, 244, 252)) * (1 - sf.step(np.abs(a - 4), 2.4, 2.9))
    rim = line(np.abs(a - 4) - 3.45, 0.10)
    w.put(m, outer * (-1.0 * ribs - 0.5 * rim) + 0.02 * noise(0.0015, 16), 0.94 - 0.15 * ribs * outer + 0.04 * noise(0.02, 17), np.where(outer, 0.42, 0.85) + 0.04 * noise(0.01, 18))

    m, at, a, f, noise = w.piece("lace")
    along = a % 1000
    braid = np.sin(2 * np.pi * (along / 2.1 + np.abs(f) * 1.3))
    w.put(m, 0.16 * braid * (1 - f**4) - 0.35 * f**2, 0.93 + 0.05 * braid - 0.10 * np.clip(noise(0.01, 19) + 0.2, 0, 1) - 0.10 * f**4, 0.88)

    m, at, u, f, noise = w.piece("outsole")
    w.put(m, 0.04 * noise(0.002, 20) - 0.4 * line(at[:, 2] - boot.net[0, 0, 2] + 1, 0.7) * (f < 3), 0.86 + 0.08 * noise(0.012, 21), 0.55 + 0.08 * noise(0.01, 22))

    m, at, _, _, noise = w.piece("holder")
    x, z = at[:, 0], at[:, 2]
    pocket = np.minimum(box(x, z, 176, 45, 25, 6.0, 4), box(x, z, -22, 47, 20, 7.0, 4))
    groove = line(z - 28.2, 0.5) * (x > -50) * (x < 210)
    scuff = sf.step(noise(0.0014, 23, 2, (0.1, 0.2, 1)) + 0.4 * noise(0.04, 24) + 0.2 * (1 - sf.step(z, 22, 34)), 0.95, 1.5)
    w.put(m, -0.8 * (1 - sf.step(pocket, -0.7, 0.5)) - 0.35 * groove - 0.05 * scuff + 0.012 * noise(0.002, 25), 0.97 - 0.16 * scuff - 0.12 * groove - 0.10 * line(pocket, 0.7) - 0.04 * np.clip(noise(0.03, 26), 0, 1), 0.36 + 0.22 * scuff)

    m, *_ = w.piece("trigger")
    w.put(m, 0.0, 0.95, 0.5)

    m, at, a, f, noise = w.piece("steel")
    grind = noise(0.0009, 27, 3, (0.035, 1, 1))
    bright = 1 - sf.step(at[:, 2] - (at[:, 0] - 85) ** 2 / 6000, 4.2, 5.0)  # the band the sharpening stone has polished
    w.put(m, 0.0008 * grind * (1 - bright), 0.95 + 0.01 * grind + 0.04 * bright, 0.15 + 0.008 * grind - 0.07 * bright, 1.0)

    m, at, u, f, noise = w.piece("cowling")
    x, z = at[:, 0], at[:, 2]
    rivet = np.min([np.where(np.abs(at[:, 1]) > 4, np.hypot(x - k, z - np.interp(k, [-60, 30, 110, 210], [60, 57, 55, 62])), 99) for k in (-38, 10, 60, 110, 158)], 0)
    slots = np.minimum.reduce([box(x, z, k, 33, 21, 4.0, 3.5) for k in (12, 70, 128, 186)])
    scuff = sf.step(noise(0.0018, 28, 2, (0.12, 0.2, 1)) + 0.45 * noise(0.05, 29), 0.95, 1.5)
    marks = np.clip(noise(0.035, 30, 4) + 0.1, 0, 1)
    h = -0.7 * line(f - 4.45, 0.05) + 0.9 * np.sqrt(np.clip(1 - (rivet / 2.8) ** 2, 0, 1)) - 1.2 * (1 - sf.step(slots, -0.8, 0.5)) - 0.05 * scuff
    w.put(m, h, 0.96 - 0.16 * scuff - 0.07 * marks - 0.15 * line(rivet - 3.2, 0.5) - 0.12 * line(slots, 0.8), 0.40 + 0.2 * scuff)

    # AO baked once from each skate at half size; the furrows add their own.
    big = np.repeat(np.repeat(np.where(small_part(r, b, "cowling")[..., None], ao[1], ao[0])[..., 0], 2, 0), 2, 1)
    big = sf.blur(big, 2)
    rim = r.small(((r.part == b.names.index("shell")) & (r.b > 5.8)).astype(float)) > 0.5  # too narrow for the baked texels: by hand
    big = np.where(rim, 0.85 - 0.75 * sf.step(r.small(r.b), 6.1, 7.6), big)
    small = lambda im: r.small(r.grow(im))
    dip = np.clip((sf.blur(r.grow(w.height), max(2, SIZE // 512)) - r.grow(w.height)) * 0.9, 0, 0.5)
    path = os.path.join(OUT, "skate")
    return dict(
        color=sf.picture(path + "_color.png", small(np.clip(w.tone, 0.05, 1))),
        normal=sf.picture(path + "_normal.png", r.bumps(w.height)),
        orm=sf.picture(path + "_orm.png", np.stack([np.clip(big, 0, 1) * (1 - r.small(dip)), small(np.clip(w.rough, 0.08, 0.98)), small(w.metal)], -1)),
    )


def small_part(r, b, name):
    """Where a piece lies on the sheet at the size of the baked AO, its gutter with it."""
    k = r.n // (SIZE // 2)
    on = r.grow((r.part == b.names.index(name)).astype(float))
    return on[k // 2 :: k, k // 2 :: k] > 0.5


def shade(objects):
    """AO of each skate by itself, kept in the cache under the shape's own number."""
    keep = os.path.join(OUT, "cache")
    os.makedirs(keep, exist_ok=True)
    out = []
    for ob in objects:
        for o in objects:
            o.hide_render = o is not ob
        shape = np.array([v.co[:] for v in ob.data.vertices], np.float32).tobytes() + np.array([d.uv[:] for d in ob.data.uv_layers["UVMap"].data], np.float32).tobytes()
        path = os.path.join(keep, f"{ob.name}-{SIZE}-{hashlib.sha1(shape).hexdigest()[:12]}")
        if not os.path.exists(path + "_ao.png"):
            tools.bake(ob, [], path, size=SIZE // 2, samples=48, passes=("ao",))
        out.append(sf.read(path + "_ao.png"))
    for o in objects:
        o.hide_render = False
    for im in [i for i in bpy.data.images if i.name.startswith("bake")]:
        bpy.data.images.remove(im)
    return out


def main():
    os.makedirs(OUT, exist_ok=True)
    tools.fresh()
    b, boot = skate(False)
    mine = list(b.names)
    cowling(b, Boot(True))
    b.verts = [world(v) for v in b.verts]
    whole = b.object("whole")
    sf.unwrap(whole, b.density)
    g, _ = skate(True)
    g.verts = [world(v) for v in g.verts]
    goalie = g.object("leftGoalieSkate")
    # The goalie's skate has the same pieces, bent otherwise: they take the same places on the texture.
    layer = goalie.data.uv_layers.new(name="UVMap")
    span = lambda ob: np.repeat([k.value for k in ob.data.attributes["part"].data], [p.loop_total for p in ob.data.polygons])
    uv, to, new = np.array([d.uv[:] for d in whole.data.uv_layers[0].data]), span(goalie), np.zeros((len(goalie.data.loops), 2))
    for k, n in enumerate(g.names):
        new[to == k] = uv[span(whole) == b.names.index(n)]
    layer.data.foreach_set("uv", new.astype(np.float32).ravel())
    skater = sf.take(whole, b, "leftSkate", mine)
    whole.hide_render = True
    mat = tools.material("skate", **paint(whole, b, boot, shade([skater, goalie])))
    bpy.data.objects.remove(whole)
    for ob, names in ((skater, b.names), (goalie, g.names)):
        ob.data.materials.append(mat)
        sf.cut(ob)
        loose = [names.index(n) for n in ("tongue", "guard", "lace")]
        top = float(Tongue(ob is goalie).line[-1, 1])
        parts = [k.value for k in ob.data.attributes["part"].data]
        sf.finish(ob)
        for each in (ob, sf.denser(ob, ob.name + "HD")):
            src = parts if each is ob else np.repeat(parts, 4)
            free = np.zeros(len(each.data.vertices))
            for p, k in zip(each.data.polygons, src):
                if k in loose:
                    free[list(p.vertices)] = 1
            z = np.array([v.co.z for v in each.data.vertices]) * 1000
            leg = 0.35 * free * sf.step(z, top - 85, top - 10)
            tools.weigh(each, {"leftFoot": 1 - leg, "leftLowerLeg": leg})
            tools.tint(each)
    tools.save("skate")
    tools.counts()
    if "--look" in sys.argv:
        pictures()


def pictures():
    out = AXES[1]
    side, inner, three, behind = out + [0, 0, 0.12], [0, 0, 0.12] - out, ALONG * 0.8 + out * 0.7 + [0, 0, 0.45], -ALONG + out * 0.5 + [0, 0, 0.35]
    show = lambda n: [setattr(o, "hide_render", o.type == "MESH" and o.name != n) for o in bpy.data.objects]
    for n in ("leftSkate", "leftSkateHD", "leftGoalieSkateHD"):
        show(n)
        tools.look(LOOK + n + ".png", views=[tuple(v) for v in (side, inner, three, behind)], at=world([80, 0, 145]), size=0.34, each=(1000, 950))
    show("leftSkateHD")
    tools.look(LOOK + "near-side.png", views=[tuple(side)], at=world([80, 0, 135]), size=0.27, each=(1700, 1400))
    tools.look(LOOK + "near-laces.png", views=[tuple(ALONG + out * 0.35 + [0, 0, 0.75])], at=world([95, 0, 190]), size=0.2, each=(1400, 1400))
    tools.look(LOOK + "near-steel.png", views=[tuple(out + ALONG * 0.35 + [0, 0, 0.05])], at=world([150, 0, 45]), size=0.12, each=(1700, 1000))


main()
