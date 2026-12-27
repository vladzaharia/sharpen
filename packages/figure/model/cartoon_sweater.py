"""The cartoon sweaters, skater's and goalie's: one net of quads for both, laid on a soft body, with flat patterns a kit is painted on.

The net: a trunk of rows and columns with two openings, and a sleeve sewn into each. The form under it is the union of a drawn trunk and
two drawn arms, melted together. The net is drawn onto the form and evened out; bands of double height end it at hem, cuffs and neck.
"""
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

import tools as T
from cartoon_form import FRAME, J, Thing, band, bump, ease, loft, unit

TRUNK = FRAME["trunk"]
MID, UP, OUT = TRUNK["at"], TRUNK["along"], TRUNK["ahead"]
X = np.array([1.0, 0, 0])
COLS, ROWS = 40, 25
QUARTER = COLS // 4  # the column in the middle of the left side
HOLE = (12, 21, 4)  # first and last row of the armhole, columns to each side of the middle
SLEEVE = 19
BAND = 7  # rows of a band, turned in at its end
LOW = BAND + 4  # rows from the hem's inside up to where its stripes end
# From the hem to the neck: the front edge (ahead of the trunk's line, up along it), the back edge (behind, up), half the width, squareness.
SKATER = dict(
    trunk=[
        (0.292, 0.140, 0.182, -0.175, 0.258, 2.7), (0.284, 0.165, 0.206, -0.115, 0.252, 2.6), (0.255, 0.198, 0.202, -0.030, 0.234, 2.4), (0.216, 0.235, 0.172, 0.075, 0.206, 2.3),
        (0.205, 0.300, 0.164, 0.185, 0.216, 2.4), (0.212, 0.370, 0.178, 0.300, 0.250, 2.5), (0.198, 0.440, 0.180, 0.410, 0.262, 2.5), (0.158, 0.500, 0.156, 0.500, 0.222, 2.3),
        (0.114, 0.530, 0.118, 0.560, 0.142, 2.1), (0.098, 0.540, 0.104, 0.585, 0.108, 2.0),
    ],
    # Along the arm: how far out, back, up from the joint's line, then the radius.
    arm=[(-0.13, 0, -0.02, 0.105), (0.0, 0.005, 0.012, 0.138), (0.004, 0, 0.0, 0.120), (0.008, 0.012, 0.0, 0.106), (0.004, 0, -0.006, 0.112), (0, 0, 0, 0.090)],
)
GOALIE = dict(
    trunk=[(f + 0.02, tf, b + 0.018, tb, a + 0.032 * ease(9, 6, i), p + 0.15) for i, (f, tf, b, tb, a, p) in enumerate(SKATER["trunk"])],
    arm=[(x, y, z, r + d) for (x, y, z, r), d in zip(SKATER["arm"], (0.01, 0.018, 0.022, 0.024, 0.024, 0.016))],
)


def trunk_point(x, f, t):
    return MID + np.multiply.outer(x, X) + np.multiply.outer(f, OUT) + np.multiply.outer(t, UP)


def trunk_loft(spec, rows, cols):
    s = []
    for f, tf, b, tb, a, p in spec["trunk"]:
        front, back = trunk_point(0, f, tf), trunk_point(0, -b, tb)
        s.append(((front + back) / 2, front - back, X, np.linalg.norm(front - back) / 2, a, p))
    return loft(s, rows, cols)


def arm_loft(spec, rows, cols):
    """The left arm from inside the shoulder to the cuff. Column 0 is the outside."""
    s, e, w, f = J["leftUpperArm"], J["leftLowerArm"], J["leftHand"], FRAME["leftHand"]["along"]
    line = [s, s, (s + e) / 2, e, (e + w) / 2, w - f * 0.075]
    ways = [[1, -0.1, -0.35], e - s, e - s, unit(e - s) + unit(w - e), w - e, f]
    st = []
    for at, way, (x, y, z, r) in zip(line, ways, spec["arm"]):
        way = unit(way)
        out = unit(np.array([0.9, 0.35, 0.25]) - way * (np.array([0.9, 0.35, 0.25]) @ way))
        st.append((at + np.array([x, y, z]), out, np.cross(way, out), r, r, 2.15))
    return loft(st, rows, cols)


def soft_form(spec):
    """Trunk and arms as one melted body, and a finder of its nearest point."""
    t = Thing("form")
    n = len(spec["trunk"])
    body = trunk_loft(spec, np.linspace(0, n - 1, 60), 72)
    t.grid(body, "jersey", {"hips": 1})
    arm = arm_loft(spec, np.linspace(0, len(spec["arm"]) - 1, 50), 48)
    t.grid(arm, "jersey", {"hips": 1})
    t.grid(arm * [-1, 1, 1], "jersey", {"hips": 1})
    ob = t.build()
    T.modify(ob, "REMESH", mode="VOXEL", voxel_size=0.011)
    T.modify(ob, "SMOOTH", factor=0.6, iterations=14)
    tree = BVHTree.FromObject(ob, bpy.context.evaluated_depsgraph_get())
    bpy.data.objects.remove(ob)
    return tree


class Net:
    """Point numbers and faces, the same for every sweater. Rows of the trunk run from the hem to the neck."""

    def __init__(self):
        n = 0
        self.trunk = np.arange(ROWS * COLS).reshape(ROWS, COLS)
        n = ROWS * COLS
        r0, r1, c = HOLE
        loop = {}
        for side, mid in (("left", QUARTER), ("right", 3 * QUARTER)):
            cols = [mid + k for k in range(-c, c + 1)]
            # Around the opening, seen from outside, from the middle of its upper edge toward the back on the left side.
            way = 1 if side == "left" else -1
            top = [(r1, mid + way * k) for k in range(0, c + 1)]
            back = [(r, mid + way * c) for r in range(r1 - 1, r0 - 1, -1)]
            low = [(r0, mid + way * k) for k in range(c - 1, -c - 1, -1)]
            front = [(r, mid - way * c) for r in range(r0 + 1, r1 + 1)]
            rest = [(r1, mid - way * k) for k in range(c - 1, 0, -1)]
            loop[side] = [self.trunk[r, q] for r, q in top + back + low + front + rest]
            self.trunk[r0 + 1 : r1, cols[1] : cols[-1]] = -1
        self.around = len(loop["left"])
        self.sleeve = {}
        for side in loop:
            rows = np.arange(n, n + (SLEEVE + BAND) * self.around).reshape(-1, self.around)
            n += rows.size
            self.sleeve[side] = np.vstack([loop[side], rows])
        self.hem = np.arange(n, n + BAND * COLS).reshape(-1, COLS)
        n += BAND * COLS
        self.neck = np.arange(n, n + BAND * COLS).reshape(-1, COLS)
        n += BAND * COLS
        self.n = n
        self.body = np.vstack([self.hem[::-1], self.trunk, self.neck])  # one column, hem's inside to neck's inside
        self.faces, self.part, self.trim = [], [], []
        for i in range(len(self.body) - 1):
            for j in range(COLS):
                q = (j + 1) % COLS
                f = [self.body[i, j], self.body[i, q], self.body[i + 1, q], self.body[i + 1, j]]
                if min(f) < 0 or self._in_hole(i - BAND, j):
                    continue
                self.faces.append(f)
                self.part.append("front" if j < QUARTER or j >= 3 * QUARTER else "back")
                self.trim.append(i >= BAND + ROWS - 1)
        for side, g in self.sleeve.items():
            for i in range(len(g) - 1):
                for j in range(self.around):
                    q = (j + 1) % self.around
                    f = [g[i, j], g[i, q], g[i + 1, q], g[i + 1, j]]
                    self.faces.append(f if side == "right" else f[::-1])
                    self.part.append(side + "Sleeve")
                    self.trim.append(False)
        used = np.unique(np.concatenate(self.faces))
        self.used = used
        self.new = np.full(n, -1)
        self.new[used] = np.arange(len(used))
        # The other side's point for every point.
        self.twin = np.arange(n)
        flip = (-np.arange(COLS)) % COLS
        for g in (self.body,):
            ok = g >= 0
            self.twin[g[ok]] = g[:, flip][ok]
        self.twin[self.sleeve["left"]] = self.sleeve["right"]
        self.twin[self.sleeve["right"]] = self.sleeve["left"]

    @staticmethod
    def _in_hole(i, j):
        r0, r1, c = HOLE
        return r0 <= i < r1 and any(mid - c <= j < mid + c for mid in (QUARTER, 3 * QUARTER))

    def edges(self):
        e = np.concatenate([[(f[k], f[(k + 1) % 4]) for k in range(4)] for f in self.faces])
        return np.unique(np.sort(e, 1), axis=0)


NET = Net()


def shape(spec):
    """Places of all points of the net."""
    tree = soft_form(spec)
    p = np.zeros((NET.n, 3))
    top = len(spec["trunk"]) - 1
    p[np.maximum(NET.trunk, 0)] = trunk_loft(spec, np.linspace(0, top, ROWS), COLS)
    p[0] = trunk_loft(spec, [0, 1], COLS)[0, 0]
    far = len(spec["arm"]) - 1
    n = NET.around
    rows = arm_loft(spec, np.linspace(1.15, far, SLEEVE), 240)
    # Column 0 of the sleeve begins at the middle of the opening's upper edge: the outside of the arm.
    left = NET.sleeve["left"]
    # The way round of the loft is front first or back first; the opening's goes to the back.
    step = 240 / n
    pick = (np.arange(n) * step).astype(int)
    a, b = rows[:, pick], rows[:, -pick]
    here = p[left[0]]
    rows = min((a, b), key=lambda g: np.linalg.norm(g[0] - here, axis=1).sum())
    p[left[1 : SLEEVE + 1]] = rows
    p[NET.sleeve["right"][1 : SLEEVE + 1]] = rows * [-1, 1, 1]
    fixed = np.zeros(NET.n, bool)
    fixed[[*NET.trunk[0], *NET.trunk[-1], *left[SLEEVE], *NET.sleeve["right"][SLEEVE]]] = True
    core = np.zeros(NET.n, bool)
    core[NET.trunk[NET.trunk >= 0]] = core[left[: SLEEVE + 1]] = core[NET.sleeve["right"][: SLEEVE + 1]] = True
    e = NET.edges()
    e = e[core[e].all(1)]
    count = np.bincount(e.ravel(), minlength=NET.n)
    move = core & ~fixed
    for turn in range(96):
        mean = np.zeros_like(p)
        np.add.at(mean, e[:, 0], p[e[:, 1]])
        np.add.at(mean, e[:, 1], p[e[:, 0]])
        q = p.copy()
        q[move] = p[move] + 0.55 * (mean[move] / count[move][:, None] - p[move])
        for i in np.nonzero(move)[0] if turn < 90 else ():  # the last turns only take the grain off
            q[i] = tree.find_nearest(Vector(q[i]))[0]
        p = (q + q[NET.twin] * [-1, 1, 1]) / 2
    return p


def fields(p):
    """What folds and weights are drawn from: the arm's share (0 to 1) and place along it for every point; the trunk's height and angle."""
    t = (p - MID) @ UP
    s, e, w = J["leftUpperArm"], J["leftLowerArm"], J["leftHand"]
    q = p * np.where(p[:, :1] < 0, [-1, 1, 1], [1, 1, 1])
    upper = np.clip((q - s) @ unit(e - s), -1, 0.30)
    lower = (q - e) @ unit(w - e)
    bend = unit(unit(e - s) + unit(w - e))
    past = (q - e) @ bend
    run = np.where(past < 0, upper, 0.30 + np.maximum(lower, 0))
    return t, run, past


def folds(p, arm):
    """A few large folds: at the elbow's inside, from the armpits, over the hem."""
    ob = bpy.data.meshes.new("n")
    ob.from_pydata([tuple(v) for v in p[NET.used]], [], [[int(NET.new[i]) for i in f] for f in NET.faces])
    ob.update()
    n = np.zeros_like(p)
    n[NET.used] = [v.normal[:] for v in ob.vertices]
    bpy.data.meshes.remove(ob)
    t, run, past = fields(p)
    s, e, w = J["leftUpperArm"], J["leftLowerArm"], J["leftHand"]
    side = np.sign(p[:, 0])
    into = unit(unit(s - e) + unit(w - e))
    into = np.where(side[:, None] < 0, into * [-1, 1, 1], into)
    inner = np.clip((n * into).sum(1) + 0.35, 0, 1) * arm
    wave = 0.011 * bump(past, -0.062, 0.030) + 0.012 * bump(past, 0.060, 0.030) - 0.018 * bump(past, 0.0, 0.032) - 0.008 * bump(past, 0.120, 0.030)
    h = inner * wave
    # The cloth sags a little above the cuff.
    h += arm * 0.007 * bump(run, 0.455, 0.03)
    ahead, x = (p - MID) @ OUT, np.abs(p[:, 0])
    front = ease(-0.02, 0.10, ahead) * (1 - arm)
    back = 1 - ease(-0.10, 0.02, ahead)
    # Where the trunk bends, the front is pressed together: two folds sag from side to side.
    for at, high in ((0.300, 0.007), (0.205, 0.008)):
        d = t - at - 0.05 * ease(0.0, 0.22, x)
        h += front * high * (bump(d, 0, 0.032) - 0.8 * bump(d, -0.048, 0.032)) * (0.35 + 0.65 * ease(0.02, 0.12, x))
    # From the armpit down the side of the chest and of the back.
    for share, lean, high in ((front, 0.62, 0.009), (back * (1 - arm), 0.55, 0.009)):
        d = (x - 0.225) + lean * (0.33 - t)
        h += share * high * (bump(d, 0, 0.028) - bump(d, -0.046, 0.030)) * ease(0.14, 0.22, t) * ease(0.42, 0.34, t)
    return p + 1.35 * n * h[:, None]


def bones(p, arm):
    """Weights: hem bones below the waist, the spine, collarbone and arm. Evened over the net, so that nothing breaks."""
    t, run, past = fields(p)
    left = p[:, 0] >= 0
    ahead, x = (p - MID) @ OUT, p[:, 0]
    low = ease(0.18, 0.05, t + 0.10 * ease(0, 0.2, ahead) * -1) * (1 - arm)
    chain = {"spine": 1 - ease(0.13, 0.25, t), "chest": ease(0.13, 0.25, t) * (1 - ease(0.27, 0.40, t)), "upperChest": ease(0.27, 0.40, t)}
    w = {k: v * (1 - low) * (1 - arm) for k, v in chain.items()}
    turn = (np.arctan2(x / 0.20, (ahead) / 0.15) / (np.pi / 4)) % 8
    for i, n in enumerate(["hemFront", "hemFrontLeft", "hemLeft", "hemBackLeft", "hemBack", "hemBackRight", "hemRight", "hemFrontRight"]):
        d = np.abs((turn - i + 4) % 8 - 4)
        w[n] = low * np.clip(1 - d, 0, 1)
    fore = ease(-0.055, 0.055, past)
    hand = 0.35 * ease(0.50, 0.545, run)
    clavicle = ease(0.42, 0.50, t) * ease(0.06, 0.15, np.abs(x)) * (1 - arm) * 0.6
    for k in chain:
        w[k] = w[k] * (1 - clavicle)
    for side, on in (("left", left), ("right", ~left)):
        w[side + "Shoulder"] = clavicle * on
        w[side + "UpperArm"] = arm * (1 - fore) * on
        w[side + "LowerArm"] = arm * fore * (1 - hand) * on
        w[side + "Hand"] = arm * fore * hand * on
    names = list(w)
    a = np.stack([w[k] for k in names], 1)
    e = NET.edges()
    count = np.maximum(np.bincount(e.ravel(), minlength=NET.n), 1)[:, None]
    for _ in range(6):
        mean = np.zeros_like(a)
        np.add.at(mean, e[:, 0], a[e[:, 1]])
        np.add.at(mean, e[:, 1], a[e[:, 0]])
        a = 0.5 * a + 0.5 * mean / count
    return {k: a[NET.used, i] for i, k in enumerate(names)}


def flat(co, tris, start, level, turns=40):
    """As rigid as possible: a flat pattern on which lengths and angles are those of the cloth. level: {row of points: its height}."""
    a, b, c = co[tris[:, 0]], co[tris[:, 1]], co[tris[:, 2]]
    ex = unit(b - a)
    n = unit(np.cross(b - a, c - a))
    ey = np.cross(n, ex)
    loc = np.stack([np.stack([((q - a) * ex).sum(1), ((q - a) * ey).sum(1)], 1) for q in (a, b, c)], 1)
    size = len(co)
    L = np.zeros((size, size))
    cots = np.zeros((len(tris), 3))
    for k in range(3):
        i, j, o = tris[:, k], tris[:, (k + 1) % 3], tris[:, (k + 2) % 3]
        u, v = co[i] - co[o], co[j] - co[o]
        cot = np.clip((u * v).sum(1) / np.maximum(np.linalg.norm(np.cross(u, v), axis=1), 1e-9), 0.05, 20) / 2
        cots[:, k] = cot
        for x, y, s in ((i, i, 1), (j, j, 1), (i, j, -1), (j, i, -1)):
            np.add.at(L, (x, y), s * cot)
    hold = np.zeros(size)
    want = np.zeros(size)
    for row, high in level:
        hold[row], want[row] = 30.0, high
    invU = np.linalg.inv(L + np.eye(size) * 1e-7)
    invV = np.linalg.inv(L + np.diag(hold) + np.eye(size) * 1e-7)
    uv = start.copy()
    for _ in range(turns):
        S = np.zeros((len(tris), 2, 2))
        for k in range(3):
            d3 = loc[:, (k + 1) % 3] - loc[:, k]
            d2 = uv[tris[:, (k + 1) % 3]] - uv[tris[:, k]]
            S += cots[:, k][:, None, None] * d2[:, :, None] * d3[:, None, :]
        U, _, Vt = np.linalg.svd(S)
        flip = np.linalg.det(U @ Vt) < 0
        U[flip, :, 1] *= -1
        turn = U @ Vt
        rhs = np.zeros((size, 2))
        for k in range(3):
            i, j = tris[:, k], tris[:, (k + 1) % 3]
            d = cots[:, k][:, None] * np.einsum("tab,tb->ta", turn, loc[:, (k + 1) % 3] - loc[:, k])
            np.add.at(rhs, j, d)
            np.add.at(rhs, i, -d)
        uv = np.stack([invU @ (rhs[:, 0] + 1e-7 * uv[:, 0]), invV @ (rhs[:, 1] + hold * want + 1e-7 * uv[:, 1])], 1)
    return uv


def patterns(p):
    """The four flat patterns, in meters: for each face its corners. u to the right as seen from outside, v from the edge upward."""
    out = [None] * len(NET.faces)
    lines = {}
    part = np.array(NET.part)
    for name in ("back", "front", "rightSleeve", "leftSleeve"):
        ids = np.nonzero(part == name)[0]
        start = {}
        if name in ("back", "front"):
            cols = np.arange(QUARTER, 3 * QUARTER + 1) if name == "back" else np.arange(-QUARTER, QUARTER + 1)
            g = NET.body[:, cols % COLS]
            way = -1 if name == "back" else 1  # columns go to the figure's left; from behind that is the viewer's left
            ref = NET.body[:, 2 * QUARTER if name == "back" else 0]
            rise = np.linalg.norm(np.diff(p[ref], axis=0), axis=1)
            # Near the hem the heights are those of the side seam, so that stripes meet there.
            seam = p[NET.body[: LOW + 1, QUARTER]]
            rise[:LOW] = np.linalg.norm(np.diff(seam, axis=0), axis=1)
            v = np.r_[0, np.cumsum(rise)]
            v -= v[3]  # 0 at the band's lower edge
            for i in range(len(g)):
                ok = g[i] >= 0
                u = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p[np.maximum(g[i], 0)], axis=0), axis=1) * (ok[1:] & ok[:-1]) + 0.03 * ~(ok[1:] & ok[:-1]))]
                u = u - u[len(u) // 2]
                for q, a in zip(g[i][ok], u[ok]):
                    start[q] = (way * a, v[i])
        else:
            g = NET.sleeve[name[:-6]]
            n = NET.around
            order = np.r_[np.arange(n // 2, n), np.arange(0, n // 2 + 1)]
            v = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p[g], axis=0), axis=2).mean(1))]
            v = v[-4] - v
        if name in ("back", "front"):
            pts = sorted(start)
            num = {q: i for i, q in enumerate(pts)}
            quads = np.array([[num[q] for q in NET.faces[f]] for f in ids])
            uv0 = np.array([start[q] for q in pts])
            lev = [([num[q] for q in g[i] if q >= 0], v[i]) for i in (*range(0, LOW + 1), len(g) - 3, len(g) - 2, len(g) - 1)]
            co = p[pts]
        else:
            # Cut along the inside: the points there are there twice.
            m = n + 1
            co = p[g[:, order]].reshape(-1, 3)
            quads = []
            where = {}
            for i in range(len(g)):
                for k in range(m - 1):
                    where[g[i, order[k]]] = (i, k)
            for f in ids:
                rc = [where[q] for q in NET.faces[f]]
                ks = [k for _, k in rc]
                if max(ks) - min(ks) > 2:
                    rc = [(i, k if k > 2 else m - 1) for i, k in rc]
                quads.append([i * m + k for i, k in rc])
            quads = np.array(quads)
            girth = np.linalg.norm(np.diff(p[g[:, order]], axis=1), axis=2)
            u = np.concatenate([np.zeros((len(g), 1)), np.cumsum(girth, 1)], 1)
            u -= u[:, n // 2][:, None]
            uv0 = np.stack([u, np.broadcast_to(v[:, None], u.shape)], -1).reshape(-1, 2)
            lev = [(np.arange(m) + i * m, v[i]) for i in range(len(g) - 14, len(g))]
        tris = np.concatenate([quads[:, [0, 1, 2]], quads[:, [0, 2, 3]]])
        # Seen from outside, faces must turn left on the pattern.
        area = lambda q: ((q[tris[:, 1], 0] - q[tris[:, 0], 0]) * (q[tris[:, 2], 1] - q[tris[:, 0], 1]) - (q[tris[:, 1], 1] - q[tris[:, 0], 1]) * (q[tris[:, 2], 0] - q[tris[:, 0], 0])).sum()
        if area(uv0) < 0:
            uv0[:, 0] *= -1
        uv = flat(co, tris, uv0, lev)
        for f, q in zip(ids, quads):
            out[f] = uv[q]
        lines[name] = dict(uv=uv, quads=quads, co=co)
    return out, lines


def place_on_sheet(corners_, lines, p, size=1024, gap=8):
    """The four patterns on the square, at one scale, and the numbers a painter needs."""
    part = np.array(NET.part)
    box = {}
    for name in lines:
        c = np.concatenate([corners_[f] for f in np.nonzero(part == name)[0]])
        box[name] = (c.min(0), c.max(0))
    wide = lambda n: box[n][1][0] - box[n][0][0]
    high = lambda n: box[n][1][1] - box[n][0][1]
    g = gap / size
    rows = [("back", "front"), ("rightSleeve", "leftSleeve")]
    scale = min([(1 - 3 * g) / (wide(a) + wide(b)) for a, b in rows] + [(1 - 3 * g) / (max(map(high, rows[0])) + max(map(high, rows[1])))])
    info = {}
    y = 1 - g
    t, run, past = fields(p)
    for row in rows:
        tall = max(high(n) for n in row) * scale
        for x0, n in zip((0.0, 0.5), row):
            lo, hi = box[n]
            at = np.array([x0 + (0.5 - wide(n) * scale) / 2, y - high(n) * scale])
            for f in np.nonzero(part == n)[0]:
                corners_[f] = (corners_[f] - lo) * scale + at
            v = lambda m: round(float((m - lo[1]) * scale + at[1]), 5)
            u = lambda m: round(float((m - lo[0]) * scale + at[0]), 5)
            uv, co = lines[n]["uv"], lines[n]["co"]
            here = {"rect": [round(float(k), 5) for k in (x0, y - tall - g / 2, x0 + 0.5, y + g / 2)], "texels_per_meter": round(float(scale * size), 2)}
            if n in ("back", "front"):
                here["center"] = u(np.median(uv[np.abs(co[:, 0]) < 1e-4, 0]))
                line = np.abs(co[:, 0]) < 1e-4
                tt = (co[line] - MID) @ UP
                order = np.argsort(uv[line, 1])
                vv, tt = uv[line, 1][order], tt[order]
                here["hem"] = v(0.0)
                here["collar"] = v(vv[np.argmax(tt)])
                here["yoke"] = v(np.interp(0.415, tt[: np.argmax(tt)], vv[: np.argmax(tt)]))
                here["number"] = v(np.interp(0.40 if n == "back" else 0.42, tt[: np.argmax(tt)], vv[: np.argmax(tt)]))
                here["number_high"] = 0.31 if n == "back" else 0.16
            else:
                _, r, _ = fields(co)
                outside = np.abs(uv[:, 0] - np.median(uv[:, 0])) < 0.06
                at_run = lambda d: float(np.median(uv[outside & (np.abs(r - d) < 0.03), 1]))
                n_ = NET.around
                here["center"] = u(np.median(uv.reshape(-1, n_ + 1, 2)[:12, n_ // 2, 0]))
                here["cuff"], here["elbow"], here["shoulder"], here["number"] = v(0.0), v(at_run(0.30)), v(float(uv.reshape(-1, n_ + 1, 2)[0, n_ // 2, 1])), v(at_run(0.09))
                here["number_high"] = 0.12
            info[n] = here
        y -= tall + g
    return info


def ribs():
    """For the painter: how far a point is into a ribbed band: 0 outside, 1 on it."""
    r = np.zeros(NET.n)
    for g in NET.sleeve.values():
        r[g[SLEEVE + 1 :]] = 1
    r[NET.hem] = r[NET.neck] = 1
    return r


def make(name, spec, laid=None):
    """laid: the corners of the patterns of another sweater of the same net, to share one sheet and its numbers."""
    p = shape(spec)
    arm = np.zeros(NET.n)
    for side in ("left", "right"):
        g = NET.sleeve[side]
        for i, row in enumerate(g):
            arm[row] = ease(-2.0, 5.0, i)
    e = NET.edges()
    count = np.maximum(np.bincount(e.ravel(), minlength=NET.n), 1)
    for _ in range(4):
        mean = np.zeros(NET.n)
        np.add.at(mean, e[:, 0], arm[e[:, 1]])
        np.add.at(mean, e[:, 1], arm[e[:, 0]])
        arm = np.maximum(arm, mean / count * 0.96)
    p = folds(p, arm)
    p = (p + p[NET.twin] * [-1, 1, 1]) / 2
    hem = p[NET.trunk[0]]
    p[NET.hem] = band(hem, unit(np.array([0, 0.25, -0.97])), 0.012, 0.050)
    neck = p[NET.trunk[-1]]
    p[NET.neck] = band(neck, unit(UP + [0, 0, 0.2]), 0.010, 0.034, 0.06)
    for side in ("left", "right"):
        g = NET.sleeve[side]
        p[g[SLEEVE + 1 :]] = band(p[g[SLEEVE]], FRAME[side + "Hand"]["along"], 0.012, 0.050)
        arm[g[SLEEVE + 1 :]] = 1
    info = None
    if laid is None:
        laid, lines = patterns(p)
        info = place_on_sheet(laid, lines, p)
    t = Thing(name)
    faces = [[int(NET.new[i]) for i in f] for f in NET.faces]
    t.add(p[NET.used], faces, laid, ["jerseyTrim" if x else "jersey" for x in NET.trim], bones(p, arm), "sweater")
    return t, laid, info, {"arm": arm[NET.used], "rib": ribs()[NET.used]}

