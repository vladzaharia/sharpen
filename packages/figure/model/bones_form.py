"""The skeleton's forms as signed distances, cut out by marching cubes. Numbers only, no Blender; bones.py runs it.

  uv run --no-project --with numpy --with scikit-image python -I bones_form.py <out.npz> <rig.json> [grain in mm]

Each bone is thought in its own frame, in millimeters: x to the figure's left, y to the front, z up along the bone, the origin
at the joint. Own sculpt from general knowledge of anatomy, a little simplified; joints exactly where the rig has them.
"""
import json, os, sys

for _k in ("OPENBLAS_NUM_THREADS", "VECLIB_MAXIMUM_THREADS"):
    os.environ[_k] = "4"
import numpy as np
from skimage.measure import marching_cubes

OUT, RIG = sys.argv[1], json.load(open(sys.argv[2]))
GRAIN = float(sys.argv[3]) if len(sys.argv) > 3 else 1.2
J = {k: np.array(v, float) * 1000 for k, v in RIG["joints"].items()}
FR = {k: {n: np.array(v, float) for n, v in f.items()} for k, f in RIG["frames"].items()}
UP, AHEAD = FR["trunk"]["along"], FR["trunk"]["ahead"]
BALLS = {"leftUpperLeg": 22, "leftLowerLeg": 20, "leftFoot": 17, "leftUpperArm": 22, "leftLowerArm": 16, "leftHand": 13}
pieces = []


def unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


def ease(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def spline(points, n):
    """Catmull-Rom through the points (any columns), n steps each."""
    p = np.asarray(points, float)
    p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    t = np.linspace(0, 1, n, endpoint=False)[:, None]
    out = [0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t**2 + (3 * b - a - 3 * c + d) * t**3) for a, b, c, d in zip(p, p[1:], p[2:], p[3:])]
    return np.vstack([*out, p[-2:-1]])


class Form:
    """A distance field over a box; parts melt into it by k millimeters."""

    def __init__(self, lo, hi, both=False, grain=None):
        self.h = grain or GRAIN
        # Off the round numbers: a surface exactly on a grid point gives triangles without an area.
        self.axes = [np.arange(a + 0.137, b + self.h, self.h, dtype=np.float32) for a, b in zip(lo, hi)]
        if both:  # the left half, cut open at x = 0; Blender adds the other
            self.axes[0] = np.arange(0, hi[0] + self.h, self.h, dtype=np.float32)
        self.shape = tuple(len(a) for a in self.axes)
        self.p = np.stack(np.meshgrid(*self.axes, indexing="ij"), -1).reshape(-1, 3)
        self.d = np.full(len(self.p), 1e3, np.float32)

    def add(self, d, k=4.0):
        h = np.clip(0.5 + 0.5 * (self.d - d) / k, 0, 1)
        self.d = (self.d + (d - self.d) * h - k * h * (1 - h)).astype(np.float32)
        return self

    def cut(self, d, k=3.0):
        h = np.clip(0.5 - 0.5 * (self.d + d) / k, 0, 1)
        self.d = (self.d + (-d - self.d) * h + k * h * (1 - h)).astype(np.float32)
        return self

    def around(self, points, r):
        """The numbers of the grid's points in the box around these, wide enough for the softest joint."""
        lo, hi = np.min(points, 0) - r - 28, np.max(points, 0) + r + 28
        n = [np.nonzero((a >= lo[i]) & (a <= hi[i]))[0] for i, a in enumerate(self.axes)]
        return np.ravel_multi_index(np.meshgrid(*n, indexing="ij"), self.shape).ravel()

    def all_over(self, near, d):
        out = np.full(len(self.p), 1e3, np.float32)
        out[near] = d
        return out

    def ball(self, c, r, axes=None):
        """An ellipsoid; axes: its own directions as rows."""
        near = self.around([c], np.max(r))
        q = self.p[near] - np.float32(c)
        if axes is not None:
            q = q @ np.float32(axes).T
        r = np.broadcast_to(np.float32(r), 3)
        a, b = np.linalg.norm(q / r, axis=1), np.linalg.norm(q / r**2, axis=1)
        return self.all_over(near, a * (a - 1) / np.maximum(b, 1e-6))

    def tube(self, points, radii, flat=None, n=6):
        """Along a smooth line, the radius changing. flat: (direction, how much wide the section is along it)."""
        radii = np.broadcast_to(np.asarray(radii, float), len(points))
        s = np.float32(spline(np.column_stack([points, radii]), n if len(points) > 2 else 1))
        near = self.around(s[:, :3], s[:, 3].max() * max(1, flat[1] if flat else 1))
        p = self.p[near]
        best = np.full(len(p), 1e3, np.float32)
        for a, b in zip(s, s[1:]):
            ab = b[:3] - a[:3]
            t = np.clip((p - a[:3]) @ ab / max(ab @ ab, 1e-9), 0, 1)
            q = p - a[:3] - t[:, None] * ab
            if flat:
                w = np.float32(unit(flat[0]))
                q = q + (q @ w)[:, None] * w * (1 / flat[1] - 1)
            best = np.minimum(best, np.linalg.norm(q, axis=1) - a[3] - (b[3] - a[3]) * t)
        return self.all_over(near, best)

    def plate(self, corners, r):
        """A fan of triangles, r thick to each side."""
        c = np.float32(corners)
        near = self.around(c, r)
        p = self.p[near]
        best = np.full(len(p), 1e3, np.float32)
        for i in range(1, len(c) - 1):
            a, b, e = c[0], c[i], c[i + 1]
            n = np.cross(b - a, e - a)
            n = n / np.linalg.norm(n)
            inside = np.ones(len(p), bool)
            edge = np.full(len(p), 1e6, np.float32)
            for u, v in ((a, b), (b, e), (e, a)):
                w = v - u
                q = p - u
                inside &= q @ np.cross(n, w) >= 0
                t = np.clip(q @ w / (w @ w), 0, 1)
                edge = np.minimum(edge, np.linalg.norm(q - t[:, None] * w, axis=1))
            best = np.minimum(best, np.where(inside, np.abs((p - a) @ n), edge) - r)
        return self.all_over(near, best)

    def mesh(self):
        v, f, _, _ = marching_cubes(self.d.reshape(self.shape) - 0.0071, 0.0, spacing=(self.h,) * 3)
        return v + [a[0] for a in self.axes], f[:, ::-1]


def frame(at, x, y, z):
    return np.array(at, float), np.array([unit(x), unit(y), unit(z)])


def keep(name, form, where, weights, low, both=False):
    """The form's surface, set in place. low: triangles in the near level."""
    v, f = form if isinstance(form, tuple) else form.mesh()
    at, axes = where
    if np.linalg.det(axes) < 0:
        f = f[:, ::-1]
    pieces.append({"object": name, "v": (at + v @ axes) / 1000, "f": f, "weights": weights, "low": low, "half": bool(both)})
    print(f"{name:16} {len(f):8}", flush=True)


def sphere(name, bone, at, r, axes=np.eye(3), n=12):
    """A cap for a joint: a round ball, its poles along the last axis."""
    for level, k in (("low", n), ("high", 2 * n)):
        a, b = np.arange(k) * 2 * np.pi / k, np.arange(1, k // 2) * np.pi / (k // 2)
        v = [[0, 0, 1]] + [[np.sin(t) * np.cos(s), np.sin(t) * np.sin(s), np.cos(t)] for t in b for s in a] + [[0, 0, -1]]
        m = len(b)
        f = [[0, 1 + i, 1 + (i + 1) % k] for i in range(k)] + [[len(v) - 1, 1 + (m - 1) * k + (i + 1) % k, 1 + (m - 1) * k + i] for i in range(k)]
        for j in range(m - 1):
            for i in range(k):
                p, q = 1 + j * k + i, 1 + j * k + (i + 1) % k
                f.append([p, p + k, q + k, q])
        done(name, level, at + np.array(v) * np.broadcast_to(r, 3) @ axes, f, {bone: 1.0})


def done(name, level, v, f, weights):
    """A mesh that is made as it stays, one for each level. World millimeters."""
    pieces.append({"object": name, "v": np.asarray(v) / 1000, "f": f, "weights": weights, "level": level})


TRUNK = frame(J["hips"], [1, 0, 0], AHEAD, UP)
HEAD = frame(FR["head"]["crown"] * 1000 - FR["head"]["along"] * 120 - FR["head"]["ahead"] * 5, [1, 0, 0], FR["head"]["ahead"], FR["head"]["along"])  # as in head.py, the bone a little farther back


def skull():
    f = Form((-80, -100, -124), (80, 108, 106), both=True)
    B, T = f.ball, f.tube
    # The vault, its base, the brow.
    f.add(B((0, -21, 30), (68.5, 67, 67)), 1).add(B((0, 24, 35), (57, 67, 63)), 26).add(B((0, -30, -14), (52, 46, 25)), 22)
    f.add(B((50, -8, -22), (14, 20, 20)), 12).add(T([(53, -10, -34), (50, -5, -55)], (10, 6)), 9)  # behind the ear
    f.add(T([(0, 88, 6), (18, 88, 9), (36, 82, 8), (49, 70, -1)], (4.5, 5.5, 5, 5)), 12)
    f.add(B((0, -10, -34), (17, 15, 10)), 9)  # what sits on the neck
    # The face: the orbit's walls, upper jaw, cheekbone, its arch, the orbit's outer rim, the nose.
    f.add(B((32, 62, -12), (23, 23, 21)), 8)
    f.add(B((0, 63, -36), (34, 30, 25)), 10).add(B((0, 66, -53), (28, 24, 13)), 8).add(T([(9, 86, -4), (15, 84, -36)], (6, 8)), 9)
    f.add(B((45, 65, -34), (15, 12, 10)), 9).add(T([(50, 72, 0), (52, 68, -16), (50, 66, -30)], (5, 4.5, 6)), 6)
    f.add(T([(54, 60, -34), (64, 40, -32), (67, 20, -29), (61, 0, -28)], (6, 4.5, 4.2, 5), flat=((0, 0, 1), 1.35)), 7)
    f.add(T([(0, 86, 0), (0, 92, -14), (0, 98, -25)], (8, 7, 5.5)), 9)
    a = unit([0.36, 1, -0.05])
    x = unit(np.cross(a, [0, 0, 1]))
    f.cut(B((31.5, 80, -13), (17.5, 33, 15.5), [x, a, np.cross(x, a)]), 5)  # the orbit
    f.cut(np.minimum(B((6, 98, -39), (7, 24, 10)), B((0, 100, -32), (6.5, 22, 13))), 3)  # the nose's opening
    f.cut(B((66, 44, -4), (13, 19, 24)), 9)  # the temple
    # Teeth: two calm rows with a thin closing line.
    q = f.p
    arch = lambda grow: (np.sqrt((q[:, 0] / 28) ** 2 + ((q[:, 1] - 50) / 40) ** 2) - 1) * 30 - grow
    along = np.arctan2(q[:, 0] / 28, (q[:, 1] - 50) / 40)
    groove = 1.5 * np.abs(np.cos(along * 8.2)) ** 8
    for z, h, g in ((-61, 6.6, 1.0), (-76.5, 6.6, 0.2)):
        side = arch(g) + groove
        ring = np.maximum(np.maximum(side, -(side + 9)), np.maximum(np.abs(q[:, 2] - z) - h, 46 - q[:, 1]))
        f.add(ring.astype(np.float32), 2.0)
    f.add(B((0, 60, -58), (25, 22, 8)), 4)
    # The lower jaw.
    jaw = Form((-80, -100, -124), (80, 108, 106), both=True)
    B, T, P = jaw.ball, jaw.tube, jaw.plate
    jaw.add(T([(0, 78, -100), (16, 75, -102), (33, 54, -100), (46, 22, -90)], (9.5, 9.5, 7.5, 6.5), flat=((0, 0, 1), 1.15)), 1)
    jaw.add(T([(0, 80, -87), (15, 76, -87), (26, 58, -86), (40, 32, -80)], (6.5, 6.5, 6.5, 5.5), flat=((0, 0, 1), 1.3)), 9)
    jaw.add(B((0, 83, -103), (15, 8.5, 8)), 9)
    jaw.add(P([(48, 14, -86), (46, 36, -84), (47, 38, -52), (53, 6, -44)], 4.2), 9)
    jaw.add(T([(48, 12, -86), (53, 5, -50), (54, 5, -36)], (6, 5, 6.5)), 7).add(T([(46, 36, -66), (47, 37, -42)], (4.5, 3.2)), 6)
    f.add(jaw.d, 1.5)
    line = np.maximum(np.abs(q[:, 2] + 68.6) - 1.0, np.maximum(-(arch(0) + 5), 50 - q[:, 1]))
    f.cut(line.astype(np.float32), 1.0)
    keep("skull", f, HEAD, {"head": 1.0}, 1900, both=True)


# The column's line in the trunk's frame (front, up) from sacrum to skull, millimeters.
CONDYLES = (HEAD[0] + np.array([0, -10, -44]) @ HEAD[1] - J["hips"]) @ np.array([AHEAD, UP]).T
LINE = spline([(-44, 62), (-27, 110), (-24, 160), (-35, 215), (-50, 285), (-59, 370), (-50, 450), (-26, 522), (-3, 590), tuple(CONDYLES)], 40)
FAR = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(LINE, axis=0), axis=1))])
PITCH = np.array([34.5, 35, 35, 34, 33] + list(np.linspace(28, 21, 12)) + [23, 23.5, 24, 24, 24, 24, 22])
PITCH = PITCH * FAR[-1] / PITCH.sum()
ORDER = ["hips", "spine", "chest", "upperChest", "neck", "head"]
WHERE = [FAR[np.argmin(np.linalg.norm(LINE - (np.array([AHEAD, UP]) @ (J[b] - J["hips"])), axis=1))] for b in ORDER]


def on_line(s):
    """Middle and direction (front, up) at the distance s from the sacrum."""
    at = np.array([np.interp(s, FAR, LINE[:, i]) for i in (0, 1)])
    d = np.array([np.interp(s + 12, FAR, LINE[:, i]) - np.interp(s - 12, FAR, LINE[:, i]) for i in (0, 1)])
    return at, unit(d)


def share(s):
    """The trunk's bones at the distance s: one bone, two beside a joint."""
    w = np.zeros(len(ORDER))
    w[0] = 1
    for i in range(1, len(ORDER)):
        k = ease(WHERE[i] - 26, WHERE[i] + 26, s)
        w *= 1 - k
        w[i] += k
    return {b: float(x) for b, x in zip(ORDER, w) if x > 0.01}


LEVEL = {}  # thoracic, 1 at the top to 12: front, up, the bones it follows


def spine():
    s = 0.0
    for i, pitch in enumerate(PITCH):
        mid = s + pitch / 2
        s += pitch
        (a, u), d = on_line(mid)
        lumbar, chest, neck = i < 5, 5 <= i < 17, i >= 17
        k = i / 23
        wide = np.interp(i, [0, 4, 10, 15, 17, 22, 23], [25, 22.5, 16.5, 15.5, 14, 12.5, 12])
        deep = np.interp(i, [0, 4, 10, 15, 17, 22, 23], [17.5, 17, 15.5, 12, 10.5, 9.5, 8])
        tall = pitch / 2 - np.interp(i, [0, 5, 17, 23], [4.6, 3.2, 2.8, 2.8])
        f = Form((-56, -78, -40), (56, 30, 26), both=True, grain=0.8 * GRAIN)
        q = f.p
        ring = (np.sqrt((q[:, 0] / wide) ** 2 + (q[:, 1] / deep) ** 2) - 1) * min(wide, deep) + 1.6 * (1 - (q[:, 2] / tall) ** 2).clip(0, 1)
        h = np.clip(0.5 - 0.5 * (np.abs(q[:, 2]) - tall - ring) / 8, 0, 1)
        f.add((np.abs(q[:, 2]) - tall) * (1 - h) + ring * h + 8 * h * (1 - h) - 0.6, 1)  # the body, its rims round
        b = -deep
        T, B = f.tube, f.ball
        f.add(T([(9, b + 2, 3), (12, b - 12, 2)], 5.0 if lumbar else 4.0, flat=((0, 0, 1), 1.3)), 5)
        f.add(T([(12, b - 12, 2), (0, b - 20, -1)], 4.6, flat=((0, 0, 1), 1.5)), 5)
        f.add(T([(13, b - 14, tall * 0.9), (13, b - 15, -tall * 1.0)], 4.6 if lumbar else 3.7), 5)
        if lumbar:
            f.add(T([(12, b - 9, 3), (28, b - 13, 4), (41, b - 17, 5)], (4.6, 3.8, 4)), 5)
            f.add(f.plate([(0, b - 18, 7), (0, b - 46, 3), (0, b - 46, -10), (0, b - 18, -7)], 3.6), 6)
        elif chest:
            out = np.interp(i, [5, 8, 16], [22, 30, 37])
            f.add(T([(12, b - 11, 3), (out, b - 23, 6)], (4.4, 4.8)), 5)
            low = np.interp(i, [5, 7, 11, 15, 16], [-9, -18, -26, -14, -6])
            f.add(T([(0, b - 18, 0), (0, b - 32, low * 0.55), (0, b - 46, low)], (5, 3.8, 3.6), flat=((0, 0, 1), 1.35)), 6)
        else:
            f.add(T([(10, b + 4, 0), (23, b - 3, -1)], (4.6, 4.2)), 5)
            tip = {17: -38, 22: -32, 23: -23}.get(i, -30)
            f.add(T([(0, b - 17, 0), (0, b + tip, -6)], (4.6, 4)), 6)
            if i == 23:  # the atlas: a wide ring
                f.add(T([(12, b + 2, 0), (32, b - 2, 0)], (6, 5)), 5)
        w = share(mid)
        axes = np.array([[1, 0, 0], AHEAD * d[1] - UP * d[0], AHEAD * d[0] + UP * d[1]])
        at = J["hips"] + AHEAD * a + UP * u
        keep("spine", f, (at, axes), w, 136 if lumbar else 100, both=True)
        LEVEL[17 - i] = (a, u, w)
    # The sacrum: a wedge that leans back, the tailbone at its end.
    f = Form((-62, -100, -62), (62, 10, 72), both=True)
    T = f.tube
    f.add(T([(0, -46, 50), (0, -62, 28), (0, -77, 0), (0, -80, -25)], (15, 13, 10, 7), flat=((1, 0, 0), 1.6)), 1)
    f.add(f.plate([(0, -56, 44), (45, -62, 44), (42, -70, 22), (22, -79, -8), (0, -80, -20)], 8), 12)
    f.add(T([(0, -80, -24), (0, -76, -42), (0, -66, -54)], (7, 5, 3.5), flat=((1, 0, 0), 1.3)), 6)
    f.add(T([(0, -66, 46), (0, -80, 24), (0, -88, 2)], (4, 4, 3)), 7)
    for z, y, x in ((36, -47, 17), (20, -58, 16), (5, -67, 14)):
        f.cut(f.ball((x, y + 6, z), (4.2, 12, 4.2)), 4)
    keep("spine", f, TRUNK, {"hips": 1.0}, 200, both=True)
    # The column's joints: discs a little proud of the bodies.
    edges = np.concatenate([[0], np.cumsum(PITCH)])
    for bone, at in list(zip(ORDER, WHERE))[1:]:
        i = int(np.argmin(np.abs(edges - at)))
        (a, u), d = on_line(edges[i])
        r = np.interp(i, [0, 5, 10, 17, 23], [26, 24, 20, 17, 16])
        axes = np.array([[1, 0, 0], AHEAD * d[1] - UP * d[0], AHEAD * d[0] + UP * d[1]])
        sphere("midJoints", bone, J["hips"] + AHEAD * a + UP * u, (r, r * 0.86, 8.5), axes, n=10)


def ribs():
    # widest, front of there, the bony front's x and front, drop to the side, drop to the front, where the cartilage goes (x, front, up)
    rows = [
        (58, -22, 40, 20, 18, 46, (15, 33, 440)), (87, -26, 54, 37, 28, 70, (12, 43, 416)), (107, -26, 60, 53, 36, 86, (11, 51, 393)),
        (121, -24, 65, 66, 42, 97, (11, 59, 371)), (131, -22, 71, 75, 46, 105, (11, 66, 350)), (137, -20, 77, 81, 50, 111, (10, 71, 332)),
        (140, -18, 83, 83, 52, 115, (9, 74, 319)), (139, -18, 94, 77, 52, 102, (52, 83, 281)), (133, -20, 105, 64, 46, 84, (77, 82, 252)), (123, -24, 109, 46, 38, 66, (98, 68, 230)),
    ]
    breast = {"upperChest": 0.75, "chest": 0.25}
    for i, (w, side, x, front, drop, fall, goal) in enumerate(rows, 1):
        a, u, own = LEVEL[i]
        u += 5
        back = -92 + 14 * ease(4, 1, i)
        line = [(12, a - 7, u), (32, a - 24, u - 1), (0.58 * w, back, u - 0.18 * drop), (0.9 * w, 0.5 * (back + side) - 6, u - 0.55 * drop), (w, side, u - drop), (0.93 * w, 0.45 * side + 0.55 * front - 6, u - 0.5 * (drop + fall)), (x, front, u - fall)]
        gx, ga, gu = goal
        low = min(u - fall, gu) - (6 if 4 < i < 8 else 0)
        line += [(0.45 * x + 0.55 * gx, 0.4 * front + 0.6 * ga + 3, 0.6 * low + 0.4 * gu), goal]
        for level, rings, sides in (("low", 15, 5), ("high", 30, 10)):
            c = spline(line, 24)
            far = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(c, axis=0), axis=1))])
            t = np.linspace(0, 1, rings)
            t = t + 0.09 * np.sin(np.pi * t)  # closer together in front, where they turn
            c = np.column_stack([np.interp(t * far[-1], far, c[:, j]) for j in range(3)])
            d = np.gradient(c, axis=0)
            d /= np.linalg.norm(d, axis=1)[:, None]
            tall = np.array([0, 0, 1.0]) - d * d[:, 2:]
            tall /= np.linalg.norm(tall, axis=1)[:, None]
            thin = np.cross(d, tall)
            size = np.interp(t, [0, 0.06, 0.2, 0.7, 1], [0.8, 0.85, 1, 1, 0.9]) * (0.92 if i in (1, 10) else 1)
            ang = np.arange(sides) * 2 * np.pi / sides
            v = (c[:, None] + (np.cos(ang)[None, :, None] * tall[:, None] * 6.6 + np.sin(ang)[None, :, None] * thin[:, None] * 3.7) * size[:, None, None]).reshape(-1, 3)
            f = [[r * sides + k, r * sides + (k + 1) % sides, (r + 1) * sides + (k + 1) % sides, (r + 1) * sides + k] for r in range(rings - 1) for k in range(sides)]
            f += [list(range(sides))[::-1], [(rings - 1) * sides + k for k in range(sides)]]
            # From the vertebra's bones at the back to the breastbone's in front.
            to = np.repeat(ease(0.25, 0.95, t), sides)
            weights = {b: own.get(b, 0) * (1 - to) + breast.get(b, 0) * to for b in {*own, *breast}}
            for s in (1, -1):
                q = v * [s, 1, 1]
                # Mirrored once by the frame (x, front, up is left-handed), once more on the right.
                done("ribs", level, TRUNK[0] + q @ TRUNK[1], [g if s < 0 else g[::-1] for g in f], weights)
    f = Form((-34, 10, 260), (34, 96, 466), both=True)
    T = f.tube
    f.add(T([(0, 27, 447), (0, 35, 425), (0, 42, 408)], (9, 8, 6), flat=((1, 0, 0), 2.6)), 1)
    f.add(T([(0, 43, 404), (0, 56, 370), (0, 68, 335), (0, 73, 316)], (6, 6, 6.4, 5), flat=((1, 0, 0), 2.6)), 6)
    f.add(T([(0, 73, 314), (0, 76, 296), (0, 75, 280)], (4.5, 3.6, 3), flat=((1, 0, 0), 1.7)), 6)
    f.cut(f.ball((0, 27, 464), (11, 20, 9)), 5)
    keep("ribs", f, TRUNK, breast, 110, both=True)


def pelvis():
    f = Form((-160, -110, -95), (160, 76, 112), both=True)
    T, B, P = f.tube, f.ball, f.plate
    crest = [(121, 48, 68), (135, 28, 88), (138, -2, 100), (124, -36, 104), (94, -66, 94), (60, -86, 72), (50, -88, 52)]
    f.add(T(crest, (6.5, 6, 6.5, 6.5, 6.5, 7, 7)), 1)
    # The wing: a bowl between the crest and the socket's roof.
    root = [(108, 14, 28), (100, -6, 30), (84, -34, 28), (60, -64, 22), (52, -80, 26)]
    even = lambda line: np.column_stack([np.interp(np.linspace(0, 1, 19), np.linspace(0, 1, len(line)), line[:, i]) for i in range(3)])
    rim, root = even(spline(crest, 8)), even(spline(root, 8))
    for i in range(18):
        f.add(P([root[i], rim[i], rim[i + 1], root[i + 1]], 3.8), 3)
    f.add(T([(121, 46, 66), (117, 38, 44), (112, 30, 26)], (6.5, 6, 9)), 9)  # its front edge
    f.add(T([(58, -80, 50), (72, -56, 28), (92, -28, 10)], (9, 11, 15)), 12)  # to the sacrum
    f.add(B((100, 0, 0), (30, 31, 31)), 12)
    f.add(T([(92, 18, 2), (62, 42, 4), (32, 54, -8), (14, 56, -16)], (12, 8.5, 8, 9)), 9)
    f.add(B((14, 54, -26), (11, 9, 19)), 8)
    f.add(T([(14, 52, -40), (32, 36, -58), (50, 10, -78), (62, -18, -76)], (8, 6.5, 7, 10)), 7)
    f.add(T([(92, -20, -14), (80, -36, -40), (66, -30, -66)], (14, 11.5, 12.5)), 10)
    f.add(T([(84, -34, -18), (72, -50, -22)], (8, 3.5)), 7)
    out = unit([0.86, 0.36, -0.36])
    f.cut(B((110, 0, 0), 25.5), 3)
    f.cut(T([(110, 0, 0), tuple(np.array([110, 0, 0]) + out * 60)], (24, 40)), 4)
    keep("pelvis", f, TRUNK, {"hips": 1.0}, 850, both=True)
    f = Form((-14, 36, -52), (14, 74, 0), both=True)  # the cartilage in front
    f.add(f.ball((0, 54, -26), (6, 7.5, 16)), 1)
    keep("pelvis", f, TRUNK, {"hips": 1.0}, 30, both=True)


def shoulder():
    f = Form((10, -122, 325), (226, 62, 505))
    T, B, P = f.tube, f.ball, f.plate
    f.add(T([(20, 33, 449), (40, 42, 453), (75, 47, 462), (115, 34, 474), (152, 14, 484), (186, 4, 488)], (9.5, 7, 6, 6, 6.5, 7), flat=((0, 0, 1), 0.85)), 1)
    blade = Form((10, -122, 325), (226, 62, 505))
    T, B, P = blade.tube, blade.ball, blade.plate
    top, low, neck = (82, -80, 482), (104, -101, 344), (166, -26, 448)
    blade.add(P([(128, -84, 430), top, (76, -96, 452), (82, -106, 400), low, (132, -78, 392), neck, (150, -40, 476), top], 2.6), 1)
    blade.add(T([top, (76, -97, 452), (83, -106, 400), low], 4.2), 5).add(T([low, (132, -79, 392), neck], (5, 4.5, 7)), 5)
    blade.add(B((174, -14, 450), (9, 15, 20)), 9)  # the socket
    blade.add(T([(80, -100, 453), (120, -96, 463), (160, -74, 475), (194, -42, 486), (211, -14, 486), (204, 6, 486)], (3.5, 5, 6.5, 8, 8.5, 6)), 6)
    blade.add(P([(80, -100, 453), (120, -93, 463), (158, -70, 474), (155, -46, 456)], 2.6), 5)
    blade.add(T([(164, -18, 466), (164, 4, 476), (172, 22, 464)], (7.5, 6.5, 6)), 7)  # the crow's beak
    f.add(blade.d, 2)
    f.cut(B((200, 0, 450), 24), 2)
    keep("leftClavicle", f, TRUNK, {"leftShoulder": 1.0}, 550)


ARM = unit(J["leftUpperArm"] - J["leftLowerArm"])
FORE = unit(J["leftHand"] - J["leftLowerArm"])
ARM_X = unit(np.cross(ARM, FORE))
ARM_X = ARM_X * np.sign(ARM_X[0])
HAND = frame(J["leftHand"], FR["leftHand"]["thumb"], FR["leftHand"]["palm"], FR["leftHand"]["along"])


def arm():
    front = unit(FORE - ARM * (FORE @ ARM))
    f = Form((-42, -34, -22), (48, 34, 332))
    T, B, P = f.tube, f.ball, f.plate
    f.add(B((0, 0, 300), 15), 1)
    f.add(B((23, 1, 294), (9, 13, 18)), 6).add(B((9, 21, 287), (6, 6, 13)), 6)
    f.add(T([(3, 0, 292), (10, 0, 262), (9, 1, 200), (4, 1, 130), (1, 1, 70), (0, 0, 36)], (14, 13.8, 11.2, 10.4, 10.2, 10)), 9)
    f.add(P([(0, 0, 52), (-27, -1, 14), (0, -1, 6), (25, 0, 14)], 5), 12)
    f.add(B((-30, -3, 11), (9, 7.5, 9)), 8).add(B((26, 0, 11), (7, 7, 9)), 8)
    f.add(T([(-20, 1, 0), (-6, 1, 1), (4, 1, 1), (19, 2, 0)], (12, 9.5, 9.5, 11.5)), 5)
    keep("leftHumerus", f, frame(J["leftLowerArm"], ARM_X, front, ARM), {"leftUpperArm": 1.0}, 380)
    # Forearm: x to the outside, y to where the arm bends to, z to the wrist. The hand stands thumb up.
    toward = unit(ARM - FORE * (ARM @ FORE))
    at, axes = frame(J["leftLowerArm"], ARM_X, toward, FORE)
    th = axes @ FR["leftHand"]["thumb"]
    pa = axes @ FR["leftHand"]["palm"]
    spot = lambda t, p, z: tuple(th * t + pa * p + np.array([0, 0, z]))
    f = Form((-46, -46, -36), (46, 46, 284))
    T, B = f.tube, f.ball
    f.add(T([(-6, -6, -23), (-6, -21, -12), (-6, -22, 10), (-6, -14, 40), (-8, -10, 90), spot(-15, -4, 170), spot(-17, -3, 240), spot(-18, -3, 256)], (6.5, 11, 11, 9.5, 7.6, 6.4, 6, 8.5)), 1)
    f.add(T([(-6, -14, 22), (-6, -2, 19)], (9, 6)), 7)  # the notch's lower lip
    f.add(T([spot(-20, -5, 256), spot(-20, -6, 267)], (4, 2.8)), 4)
    radius = Form((-46, -46, -36), (46, 46, 284))
    T, B = radius.tube, radius.ball
    radius.add(T([(19, 2, 17), (19, 2, 25)], 9.5), 1)
    radius.add(T([(18, 1, 26), (15, 1, 42), (15, -2, 90), spot(15, 1, 165), spot(11, 0, 220), spot(8, 0, 248)], (7, 6.8, 7.2, 7.8, 9, 12.5), flat=(th, 1.15)), 4)
    radius.add(B(spot(6, 0, 257), (18, 13, 10), [th, pa, [0, 0, 1]]), 7).add(T([spot(17, 0, 256), spot(18, 1, 268)], (6, 4)), 7)
    f.add(radius.d, 1)
    f.cut(B((0, 0, 0), 15.2), 2).cut(B((0, 0, 270), 13), 2)
    keep("leftForearm", f, (at, axes), {"leftLowerArm": 1.0}, 460)


def hand():
    """x to the thumb, y out of the palm, z to the knuckles; the fingers closed around the stick."""
    f = Form((-46, -32, 2), (52, 26, 118), grain=0.8 * GRAIN)
    T, B = f.tube, f.ball
    for c, r in (((14, -2, 15), 9), ((2, -2, 16), 9), ((-10, 0, 16), 8.8), ((17, 1, 30), 8), ((6, -3, 31), 8), ((-5, -3, 31), 7.6), ((-15, -1, 30), 7.4)):
        f.add(B(c, r), 2.5)
    rows = [(26, 102, 17, 1.0), (9, 105, 6, 1.04), (-8, 101, -5, 0.98), (-24, 94, -15, 0.86)]  # x of the knuckle, z, x of the root, size
    for x, z, root, k in rows:
        f.add(T([(root, -3, 38), ((root + x) / 2, -8, 66), (x, -12, z - 8), (x, -12, z)], (6 * k, 4.4 * k, 5 * k, 7.2 * k)), 2)
    f.add(T([(21, 6, 28), (30, 10, 38), (35, 12, 45)], (6.5, 5.2, 7)), 2)
    f.cut(B((0, 0, 0), 13.5), 2)
    keep("leftHandBones", f, HAND, {"leftHand": 1.0}, 380)
    for bone, a, b, c, low in (("leftFingers1", (-9, 109), (8, 122), (20, 129), 36), ("leftFingers2", (25, 128), (40, 117), (45, 98), 60)):
        for x, z, root, k in rows:
            g = Form((x - 12, -24, 60), (x + 12, 56, 142), grain=0.8 * GRAIN)
            slip = z - 104
            at = lambda p: (x * (1 if bone == "leftFingers1" else 0.97), p[0] * (0.5 + 0.5 * k) + (0 if k > 0.9 else 1), p[1] + slip)
            g.add(g.tube([at(a), at(b), at(c)], (6 * k, 4.3 * k, 5.2 * k)), 1)
            if bone == "leftFingers2":
                g.add(g.tube([at((44, 92)), at((40, 82)), at((34, 75))], (4.6 * k, 3.6 * k, 3.6 * k)), 0.6)
            keep("leftHandBones", g, HAND, {bone: 1.0}, low)
    g = Form((24, 0, 34), (62, 48, 122), grain=0.8 * GRAIN)
    g.add(g.tube([(37, 15, 53), (41, 21, 66), (44, 25, 76)], (6.2, 4.6, 5.8)), 1).add(g.tube([(45, 28, 84), (47, 32, 95), (47, 35, 103)], (5.4, 4, 4)), 0.6)
    keep("leftHandBones", g, HAND, {"leftThumb": 1.0}, 80)


THIGH = unit(J["leftUpperLeg"] - J["leftLowerLeg"])
SHANK = unit(J["leftLowerLeg"] - J["leftFoot"])
HINGE = unit(np.cross(THIGH, SHANK))
HINGE = HINGE * np.sign(HINGE[0])


def ahead(z):
    y = np.cross(HINGE, z)
    return unit(y if y[1] < 0 else -y)


def leg():
    f = Form((-48, -44, -30), (86, 48, 482))
    T, B, P = f.tube, f.ball, f.plate
    f.add(B((0, 0, 450), 15), 1)
    f.add(T([(3, 0, 447), (24, 1, 430), (46, 0, 410)], (11.5, 12.5, 18), flat=((0, 0, 1), 1.12)), 4)
    f.add(T([(56, -8, 432), (60, -7, 414), (54, -3, 388)], (11, 15, 13)), 12).add(B((30, -17, 376), (9, 9, 14)), 10)
    f.add(T([(50, -2, 396), (45, 5, 340), (35, 12, 250), (21, 11, 150), (9, 5, 80), (3, 2, 48)], (17, 14.6, 13.6, 13.8, 17, 19)), 12)
    f.add(T([(38, -4, 320), (30, -3, 240), (19, -3, 150)], 6.5), 10)  # the ridge behind
    f.add(P([(4, 3, 72), (-26, 0, 20), (28, 0, 20)], 13), 16)
    f.add(B((24, -4, 0), (14.5, 25, 24)), 8).add(B((-24, -4, 0), (14.5, 25, 24)), 8)
    f.add(B((34, 0, 8), (10, 12, 13)), 8).add(B((-35, 0, 9), (10, 12, 13)), 8)
    f.add(T([(-14, 15, 14), (14, 16, 16)], 11), 9)  # where the kneecap glides
    f.cut(B((0, -26, -8), (10.5, 26, 20)), 6).cut(T([(0, 34, 34), (0, 38, 4), (0, 22, -24)], 9), 8)
    keep("leftFemur", f, frame(J["leftLowerLeg"], HINGE, ahead(THIGH), THIGH), {"leftUpperLeg": 1.0}, 480)

    shank = frame(J["leftLowerLeg"], HINGE, ahead(SHANK), SHANK)
    f = Form((-28, 16, -26), (28, 62, 40))
    f.add(f.ball((0, 35, 8), (20, 10, 20)), 1).add(f.ball((0, 35, -8), (9, 7, 14)), 9)
    keep("leftKneecap", f, shank, {"leftLowerLeg": 1.0}, 90)

    f = Form((-50, -42, -470), (52, 42, -12))
    T, B, P = f.tube, f.ball, f.plate
    f.add(B((-20, -3, -36), (21, 24, 11)), 1).add(B((20, -3, -36), (20, 22, 11)), 10)
    f.add(T([(0, -2, -42), (0, 0, -66), (-1, 2, -110), (-3, 2, -200), (-5, 2, -300), (-4, 1, -370), (-3, 0, -406)], (24, 18, 14, 11.8, 10.6, 12, 17)), 12)
    f.add(T([(0, 21, -62), (-1, 17, -100), (-3, 13, -180), (-5, 11, -270), (-6, 7, -350)], (7, 5, 4, 3.6, 3)), 11)  # the shin's edge
    f.add(T([(-14, 0, -404), (-24, 1, -424), (-26, 2, -446)], (13, 9, 6.5)), 8)
    f.cut(B((0, 0, -440), 20.5), 3)
    bone = Form((-50, -42, -470), (52, 42, -12))
    T = bone.tube
    bone.add(T([(33, -17, -44), (33, -15, -56), (31, -12, -90), (29, -10, -200), (27, -9, -310), (26, -6, -390), (28, -4, -425), (28, -4, -452)], (8.5, 9, 5.8, 5.6, 5.4, 6.2, 9.5, 6.5)), 1)
    f.add(bone.d, 1.5)
    f.cut(B((0, 0, 0), 24.5), 2)
    keep("leftShin", f, shank, {"leftLowerLeg": 1.0}, 500)

    # The foot: y to the toes, z up, the sole 66 under the ankle, in the skate.
    toe = FR["leftFoot"]["along"]
    where = frame(J["leftFoot"], np.cross(toe, [0, 0, 1]), toe, [0, 0, 1])
    where[1][0] *= np.sign(where[1][0][0])
    f = Form((-46, -64, -72), (48, 146, 24))
    T, B = f.tube, f.ball
    f.add(B((0, 0, -4), (17, 21, 17)), 1).add(T([(-1, 12, -8), (-6, 32, -15)], (13, 12)), 8)
    f.add(T([(3, -46, -42), (4, -26, -34), (9, 6, -31), (14, 26, -33)], (15.5, 12.5, 12.5, 10.5), flat=((0, 0, 1), 1.25)), 3)
    f.add(B((-9, 46, -20), (15, 8, 11)), 1.5)
    for x, y, z, r in ((-20, 61, -28, 9), (-7, 61, -23, 8), (4, 60, -25, 8), (17, 48, -34, 11)):
        f.add(B((x, y, z), (r * 0.95, r * 1.25, r)), 1.5)
    rays = [(-21, -29, 134, 183, 1.45), (-8, -11, 139, 184, 1.0), (4, 5, 135, 177, 0.97), (14, 19, 127, 166, 0.94), (23, 31, 116, 152, 0.92)]
    for a, b, y, tip, k in rays:
        z = -30 + 0.05 * a
        f.add(T([(a, 70 - 0.35 * abs(a + 8), z), ((a + b) / 2, 100, -39), (b, y - 7, -52), (b, y, -54)], (6.4 * k ** 0.6, 4.4 * k, 5 * k, 6.6 * k)), 1.5)
    f.cut(B((0, 0, 0), 16), 2)
    keep("leftFootBones", f, where, {"leftFoot": 1.0}, 600)
    for a, b, y, tip, k in rays:
        g = Form((b - 14, y - 2, -70), (b + 16, tip + 10, -38), grain=0.9)
        r = 5.2 * (k if k > 1 else k * 0.94)
        half = y + 14 + (tip - y - 14) * (0.52 if k < 1.2 else 0.5)
        lean = 0.03 * (b + 12)
        g.add(g.tube([(b, y + 13, -55), (b + lean, half - 9, -53)], (r, r * 0.78)), 1).add(g.tube([(b + lean, half + 2, -55), (b + 2 * lean, tip, -60)], (r * 0.92, r * 0.72)), 1)
        keep("leftFootBones", g, where, {"leftFoot": 1.0}, 46 if k < 1.2 else 70)

    # Knee: a ball in the middle and a cap at each end of the hinge.
    for s in (1, -1):
        sphere("leftJoints", "leftLowerLeg", J["leftLowerLeg"] + HINGE * s * 38, (16, 16, 10), np.array([ahead(SHANK), SHANK, HINGE]), n=10)


skull(), spine(), ribs(), pelvis(), shoulder(), arm(), hand(), leg()
for bone, r in BALLS.items():
    sphere("leftJoints", bone, J[bone], r, n=12)
arrays = {}
for i, piece in enumerate(pieces):
    sides = [len(f) for f in piece["f"]]
    arrays[f"v{i}"], arrays[f"n{i}"] = piece.pop("v").astype(np.float32), np.array(sides, np.int32)
    arrays[f"f{i}"] = np.concatenate([np.asarray(f, np.int32) for f in piece.pop("f")])
    piece["weights"] = {b: np.round(w, 4).tolist() for b, w in piece["weights"].items()}
np.savez_compressed(OUT, pieces=json.dumps(pieces), **arrays)
