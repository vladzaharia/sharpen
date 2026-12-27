"""What is drawn on the goalie's gear: seams with their stitches, bindings, weave, foam, vents, wear. All sizes in meters."""
import numpy as np

import goalie_blocker as blocker
import goalie_catcher as catcher
import goalie_mask as mask
import goalie_pad as pad
from goalie_build import beyond, ease
from goalie_paint import F, noise


class Skin:
    """Height, grey, roughness, metal of the texels that belong to one piece."""

    def __init__(self, r, keep, seed=1):
        self.keep = keep
        self.own, self.q = r["own"][keep], r["q"][keep]
        n = len(self.own)
        self.h = np.zeros(n, F)
        self.c = np.full((n, 3), 0.955, F)
        self.rough = np.full(n, 0.5, F)
        self.metal = np.zeros(n, F)
        self.cavity = np.ones(n, F)

    # Materials.
    def leather(self, rough=0.42):
        """Smooth coated cloth: a very fine grain, a little uneven from the foam under it."""
        a, b, c = noise(self.own, 0.0011, 3), noise(self.own, 0.0045, 5), noise(self.own, 0.030, 7)
        self.h += 0.000028 * (a - 0.5) + 0.00010 * (b - 0.5) + 0.0011 * (c - 0.5)
        self.rough[:] = rough + 0.10 * (b - 0.5) + 0.08 * (a - 0.5)
        self.c *= (0.985 + 0.03 * (c - 0.5))[:, None]

    def nylon(self, x, y, rough=0.78, step=0.0016):
        k = 2 * np.pi / step
        self.h += 0.00012 * np.sin(k * x) * np.sin(k * y)
        self.rough[:] = rough + 0.08 * (noise(self.own, 0.004, 11) - 0.5)
        self.c *= (0.93 + 0.07 * np.sin(k * x) * np.sin(k * y))[:, None]

    def webbing(self, x, y, half):
        """A woven strap: ribs across, a thicker border, a row of stitches near both."""
        self.h += 0.00016 * np.sin(2 * np.pi * (y / 0.0018 + 0.5 * np.sign(np.sin(2 * np.pi * x / 0.0036))))
        self.h += 0.0004 * ease(half - 0.0035, half - 0.0022, np.abs(x))
        self.rough[:] = 0.82
        self.stitch(np.abs(x) - (half - 0.0048), y, light=0.8)

    # Lines. d: distance from the line, t: along it.
    def stitch(self, d, t, light=0.80, pitch=0.0046, when=1.0):
        s = np.abs((t / pitch) % 1 - 0.5) * pitch
        body = np.maximum(np.abs(d) / 0.00055, np.maximum(s - 0.0011, 0) / 0.00055)
        on = ease(1.15, 0.7, body) * when
        hole = np.exp(-((d / 0.0008) ** 2 + ((s - 0.0022) / 0.0007) ** 2)) * when
        self.h += 0.00042 * on - 0.00050 * hole
        self.c *= (1 - (1 - light) * on - 0.42 * hole)[:, None]

    def seam(self, d, t, deep=0.0014, soft=0.007, both=True, when=1.0, gap=0.0042):
        """Two panels sewn together: a narrow groove, foam falling to it from both sides, a row of stitches on each."""
        when = np.asarray(when, F)
        a = np.abs(d)
        self.h -= (deep * np.exp(-((d / 0.0010) ** 2)) + 0.9 * deep * np.exp(-a / soft)) * when
        dark = np.exp(-((d / 0.00085) ** 2)) * when
        self.c *= (1 - 0.50 * dark)[:, None]
        self.cavity *= 1 - 0.55 * dark - 0.12 * np.exp(-a / 0.004) * when
        self.stitch((a if both else d) - gap, t, when=when)

    def cord(self, d, radius=0.0019, when=1.0):
        """A round piping along a line."""
        k = np.clip(np.abs(d) / radius, 0, 1)
        self.h += radius * 0.9 * np.sqrt(1 - k * k) * when - 0.0005 * np.exp(-(((np.abs(d) - radius) / 0.0008) ** 2)) * when
        self.c *= (1 - 0.45 * np.exp(-(((np.abs(d) - radius - 0.0003) / 0.0006) ** 2)) * when)[:, None]
        self.cavity *= 1 - 0.4 * np.exp(-(((np.abs(d) - radius) / 0.0010) ** 2)) * when

    def groove(self, d, wide, deep, dark=0.35, when=1.0):
        k = np.exp(-((d / wide) ** 2)) * when
        self.h -= deep * k
        self.c *= (1 - dark * k)[:, None]
        self.cavity *= 1 - 0.5 * k

    # Wear.
    def marks(self, x, y, box, count, seed, long=(0.018, 0.065), wide=(0.0035, 0.0095), strong=(0.12, 0.50), when=1.0):
        """Rubber left by pucks and sticks: streaks, broken up by the grain."""
        rnd = np.random.default_rng(seed)
        break_up = 0.15 + 2.6 * noise(self.own, 0.0021, 21) * noise(self.own, 0.007, 22)
        rubber = np.zeros(len(x), F)
        for _ in range(count):
            cx, cy = rnd.uniform(box[0], box[1]), box[2] + (box[3] - box[2]) * rnd.beta(1.7, 1.3)
            turn, l, w, s = rnd.uniform(0, np.pi), rnd.uniform(*long) / 2, rnd.uniform(*wide) / 2, rnd.uniform(*strong) ** 1.4
            u, v = (x - cx) * np.cos(turn) + (y - cy) * np.sin(turn), -(x - cx) * np.sin(turn) + (y - cy) * np.cos(turn)
            v = v + 0.10 * u * u / l * rnd.uniform(-1, 1)
            near = (np.abs(u) < l * 1.3) & (np.abs(v) < w * 2.2)
            tail = np.clip(1 - np.abs(u[near] / l) ** 3, 0, 1)
            rubber[near] = np.maximum(rubber[near], s * tail * np.exp(-((v[near] / w) ** 2)))
        rubber = rubber * break_up * when
        self.c *= (1 - np.clip(rubber, 0, 0.75))[:, None] * np.array([1, 0.995, 0.985], F)
        self.rough += 0.18 * rubber

    def scratches(self, x, y, box, count, seed, when=1.0):
        rnd = np.random.default_rng(seed)
        total = np.zeros(len(x), F)
        for _ in range(count):
            cx, cy = rnd.uniform(box[0], box[1]), rnd.uniform(box[2], box[3])
            turn, l = rnd.uniform(0, np.pi), rnd.uniform(0.012, 0.075) / 2
            u, v = (x - cx) * np.cos(turn) + (y - cy) * np.sin(turn), -(x - cx) * np.sin(turn) + (y - cy) * np.cos(turn)
            near = (np.abs(u) < l) & (np.abs(v) < 0.0012)
            total[near] = np.maximum(total[near], rnd.uniform(0.2, 0.9) * (1 - np.abs(u[near]) / l) * np.exp(-((v[near] / 0.00035) ** 2)))
        total = total * when
        self.h -= 0.00010 * total
        self.c *= (1 - 0.16 * total)[:, None]
        self.rough += 0.12 * total

    def grime(self, amount):
        """Damp dirt: soft clouds, more where amount is."""
        k = np.clip(amount * (0.4 + 1.2 * noise(self.own, 0.022, 31) * noise(self.own, 0.006, 32) * 2), 0, 1)
        self.c *= 1 - k[:, None] * np.array([0.20, 0.21, 0.23], F)
        self.rough += 0.10 * k


def soft_wall(s, x, y, lo, hi, coated):
    """Channel wraps: quilted cloth (or the pad's coated skin) with a binding at both ends."""
    if coated:
        s.leather()
    else:
        s.nylon(x, y)
    for d in (y - lo - 0.010, hi - 0.010 - y):
        s.seam(d, x, deep=0.0009, both=False, gap=-0.0040)
    for k in range(1, 4):
        s.groove(y - lo - (hi - lo) * k / 4, 0.0035, 0.0016, dark=0.25)


def on_pad(name, s):
    x, y, h = s.q.T
    if name == "pad":
        half = np.interp(y, pad.STATIONS, [np.abs(pad.ring(t)[:, 0]).max() for t in pad.STATIONS]).astype(F)
        front, main = h > -0.0125, ease(half - 0.049, half - 0.053, x)
        back = h < np.interp(y, pad.STATIONS, [pad.ring(t)[:, 3].min() for t in pad.STATIONS]) + 0.010
        s.leather()
        on = front * main * ease(-half + 0.007, -half + 0.011, x)
        for line in [*pad.BAND, *pad.WEDGE, *pad.TOE]:
            run = x * line[1][1] - (y - line[0][1]) * line[1][0]
            s.seam(beyond(line, x, y), run, when=on)
        # The inner edge panel, the breaks, the roll's own seams.
        s.seam(x + half - 0.0135, y, when=front * 1.0, both=False)
        for at, run in ((pad.KNEE, 0.012), (pad.BOOT, 0.012)):
            s.groove(y - at, 0.0022, 0.0028, dark=0.5, when=front)
            for side in (-run, run):
                s.stitch(y - at - side, x, when=front * main)
        s.groove(x - half + 0.0515, 0.0016, 0.0022, dark=0.55, when=front)
        s.stitch(x - half + 0.0560, y, when=front)
        for t in (0.075, 0.150, 0.225, 0.360, 0.425, 0.555, 0.620, 0.685):
            s.groove(y - t, 0.0030, 0.0020, dark=0.22, when=front * (1 - main))
        # The side walls: a binding along the face's edge, and the cord where the dark back begins.
        wall = (~front) & (~back)
        s.stitch(h + 0.0165, y, when=wall)
        s.cord(h + 0.0300, when=wall)
        s.seam(h + 0.0400, y, when=wall, deep=0.0008, both=False)
        if back.any():
            b = Skin.__new__(Skin)
            b.__dict__ = {k: (v[back] if isinstance(v, np.ndarray) and len(v) == len(x) else v) for k, v in s.__dict__.items()}
            b.h[:] = 0
            b.nylon(b.q[:, 0], b.q[:, 1])
            for t in np.arange(0.07, 0.75, 0.085):
                b.seam(b.q[:, 1] - t, b.q[:, 0], deep=0.0011, soft=0.012, both=False)
            for k in ("h", "c", "rough", "cavity"):
                getattr(s, k)[back] = getattr(b, k)
        lower = ease(0.10, 0.75, y)
        s.marks(x, y, (-0.13, 0.13, 0.04, 0.75), 17, 5, when=front)
        s.marks(x, y, (-0.13, 0.13, 0.30, 0.76), 12, 6, long=(0.008, 0.024), wide=(0.006, 0.013), strong=(0.08, 0.40), when=front)
        s.scratches(x, y, (-0.13, 0.13, 0.02, 0.76), 130, 7, when=front)
        s.grime(0.18 * lower + 0.75 * ease(pad.LENGTH - 0.07, pad.LENGTH, y) + 0.45 * ease(-half + 0.03, -half, x) + 0.25 * (~front))
    elif name in ("wrap", "wing"):
        soft_wall(s, x, y, y.min(), y.max(), name == "wing")
    elif name == "stack":
        s.leather(0.5)
        for t in (-0.022 + 0.0275, -0.022 + 0.055):
            s.groove(h - t, 0.0016, 0.0012, dark=0.4)
        s.seam(np.hypot(np.maximum(np.abs(x + 0.108) - 0.012, 0), np.maximum(np.abs(y - 0.442) - 0.050, 0)) - 0.010, x + y, when=h < -0.018, deep=0.0009)
        s.grime(0.5 * ease(0.0, -0.022, h))


def slots(s, d, holes):
    """Openings with a raised lip, along directions d from the mask's middle."""
    for va, vw, long, wide, turn in holes:
        v = mask.way(np.radians(va), np.radians(vw))
        out = np.array([v[0], 0, v[2]]) / np.hypot(v[0], v[2])
        e1 = np.cross(v, np.cross(out, v))
        e1 /= np.linalg.norm(e1)
        e2 = np.cross(v, e1)
        if turn:
            e1, e2 = e2, e1
        u, w = (d @ e1) * 0.145, (d @ e2) * 0.145
        near = (d @ v) > 0.9
        dist = np.where(near, np.hypot(np.maximum(np.abs(u) - (long - wide), 0), w) - wide, 1)
        hole = ease(0.0004, -0.0006, dist)
        s.h += 0.0013 * np.exp(-(((dist - 0.0012) / 0.0013) ** 2)) - 0.0030 * hole
        s.c *= (1 - 0.975 * hole)[:, None]
        s.cavity *= 1 - 0.8 * hole
        s.rough += 0.6 * hole


def on_mask(name, s):
    """The shell's fine form comes from the sculpted surface itself; here vents, lips, paint."""
    s.rough[:] = 0.24 + 0.05 * noise(s.own, 0.006, 41)
    if name == "shell":
        d = s.own / np.linalg.norm(s.own, axis=1, keepdims=True)
        a = np.arccos(np.clip(d[:, 1], -1, 1))
        s.h += 0.00004 * (noise(s.own, 0.012, 42) - 0.5)
        slots(s, d, mask.VENTS)
        w = np.arctan2(d[:, 2], d[:, 0])
        past = (a - mask.opening(w)) / mask.D
        edge = (mask.rear(np.where(w < -np.pi / 2, w + 2 * np.pi, w)) - a) / mask.D
        s.groove(past - 8.4, 0.5, 0.0, dark=0.35)
        s.groove(edge - 3.0, 0.35, 0.0004, dark=0.4)
        x, y = s.own[:, 0], s.own[:, 2]
        s.scratches(x, y, (-0.11, 0.11, -0.14, 0.13), 70, 8, when=s.own[:, 1] > 0)
        s.marks(x, y, (-0.10, 0.10, -0.13, 0.12), 9, 9, long=(0.010, 0.035), wide=(0.002, 0.006), strong=(0.10, 0.35), when=s.own[:, 1] > 0)
    elif name == "plate":
        slots(s, s.own / np.linalg.norm(s.own, axis=1, keepdims=True), mask.PLATE_VENTS)
        x, y = s.own[:, 0], s.own[:, 2]
        for side in (-1, 1):
            s.groove(x - side * (0.030 + 0.9 * (y + 0.03) ** 2), 0.0022, 0.0018, dark=0.3)
        s.scratches(x, y, (-0.09, 0.09, -0.09, 0.09), 30, 10)


def on_catcher(name, s):
    a, b, c = s.q.T
    if name in ("pocket", "backhand", "slot"):
        s.leather(0.45 if name == "backhand" else 0.52)
        x, y = a - catcher.POCKET[0], b - catcher.POCKET[1]
        round_ = np.arctan2(y, x)
        run = round_ * 0.15
        far = (c - 1) * 0.15
        if name == "pocket":
            skin = ease(0.735, 0.745, c)
            s.seam((c - 0.74) * 0.15, run)
            s.cord((c - 0.985) * 0.15, 0.0022)
            # The lace that ties the pocket to the frame, in and out of its holes.
            wave = np.abs(((run / 0.021) % 1) - 0.5) * 0.021
            lace = ease(0.0026, 0.0019, np.maximum(np.abs((c - 0.855) * 0.15) - 0.0062, 0) + np.maximum(wave - 0.0004, 0)) * skin
            eye = np.exp(-((((np.abs((c - 0.855) * 0.15) - 0.0078) / 0.0022) ** 2 + (wave / 0.0024) ** 2))) * skin
            s.h += 0.0015 * lace - 0.0018 * eye * (1 - lace)
            s.c *= (1 - 0.80 * eye * (1 - lace) - 0.10 * lace)[:, None]
            # Down the pocket: the fold, and two darts beside it.
            fold = (x - y) / np.sqrt(2)
            along = (x + y) / np.sqrt(2)
            s.seam(fold - 0.004, along, when=(c < 0.735) * ease(0.10, 0.09, along), deep=0.0010)
            for d in (-0.050, 0.055):
                s.seam(fold - d - 3 * d * along, along, when=(c < 0.735) * 1.0, deep=0.0009, both=False)
            s.h += 0.0016 * (noise(s.own, 0.016, 51) - 0.5) * (c < 0.735)
            s.marks(a, b, (-0.02, 0.24, -0.10, 0.24), 14, 11, when=c > 0.745)
            s.grime(0.35 * skin)
        elif name == "backhand":
            for at in (1.15, 1.50):
                s.seam((c - at) * 0.15, run, when=1.0)
            s.cord((c - 1.115) * 0.15, 0.0022)
            stall = ease(0.080, 0.10, a) * ease(0.085, 0.066, b)
            s.groove(((b + 0.005 - 0.10 * (a - 0.15)) / 0.034 - 0.5 + 0.5) % 1 * 0.034 - 0.017, 0.0022, 0.0022, dark=0.3, when=stall * (c > 1.15))
            s.scratches(a, b, (-0.04, 0.25, -0.1, 0.24), 50, 12)
            s.grime(0.25 + 0 * a)
    elif name in ("stem", "bar"):
        s.leather(0.45)
        half = 0.026 if name == "stem" else 0.0105
        s.seam(np.abs(a) - half + 0.0085, b, deep=0.0008, both=False, gap=0.0)
        s.stitch(np.abs(a) - half + 0.0045, b)
        s.marks(a, b, (-0.03, 0.03, 0.0, 0.25), 3, 13, long=(0.008, 0.02), wide=(0.002, 0.005))
    elif name == "cuff":
        s.leather()
        for line in catcher.CUFF:
            s.seam(beyond(line, a, b), b)
        s.cord(a + 0.137 + 0.022 * np.clip((b - 0.03) / 0.105, 0, 1), 0.0022)
        s.stitch(a + 0.131 + 0.022 * np.clip((b - 0.03) / 0.105, 0, 1), b + c * 0.05)
        s.groove(a + 0.050, 0.0030, 0.0020, dark=0.4)
        s.marks(a, b, (-0.15, 0.0, -0.07, 0.13), 7, 14, when=c > 0)
        s.scratches(a, b, (-0.15, 0.0, -0.07, 0.13), 40, 15)
        s.grime(0.25 + 0 * a)


def on_blocker(name, s):
    x, y, h = s.q.T
    if name == "board":
        half = np.interp(y, blocker.STATIONS, [np.abs(blocker.ring(t)[:, 0]).max() for t in blocker.STATIONS]).astype(F)
        front, main = h > -0.0095, ease(half - 0.0295, half - 0.0335, x)
        s.leather()
        on = front * main * ease(-half + 0.006, -half + 0.010, x)
        for line in blocker.LINES:
            s.seam(beyond(line, x, y), x * line[1][1] - (y - line[0][1]) * line[1][0], when=on)
        s.seam(x + half - 0.0125, y, when=front * 1.0, both=False)
        s.groove(x - half + 0.0320, 0.0014, 0.0018, dark=0.5, when=front)
        s.stitch(x - half + 0.0362, y, when=front)
        for t in (0.075, 0.15, 0.225, 0.30):
            s.groove(y - t, 0.0028, 0.0018, dark=0.22, when=front * (1 - main))
        s.cord(h + 0.0125, when=(np.abs(x) > half - 0.004) * 1.0)
        s.marks(x, y, (-0.10, 0.10, 0.02, 0.37), 13, 16, when=front)
        s.marks(x, y, (-0.10, 0.10, 0.10, 0.37), 7, 19, long=(0.008, 0.022), wide=(0.006, 0.012), strong=(0.08, 0.35), when=front)
        s.scratches(x, y, (-0.10, 0.10, 0.01, 0.38), 80, 17, when=front)
        s.grime(0.12 + 0.6 * ease(0.34, 0.382, y))
        behind = h < -0.0185
        s.rough[behind] += 0.25
        s.groove(((y + 0.02) % 0.045) - 0.0225, 0.003, 0.0014, when=behind)
    elif name == "guard":
        s.leather()
        s.stitch(h + 0.034, y)
        s.seam(h + 0.060, y, deep=0.0007, both=False)
        s.marks(h, y, (-0.075, -0.03, 0.08, 0.24), 4, 18, long=(0.01, 0.03))
    elif name == "hand":
        s.leather(0.60)
        s.h += 0.0014 * (noise(s.own * np.array([1, 0.5, 0.5], F), 0.011, 61) - 0.5) * ease(-0.01, 0.02, s.own[:, 0])
        for at in (-0.0905, -0.034, 0.004):
            s.seam(x - at, y * 0.05, deep=0.0011, both=False)
    elif name == "finger":
        s.leather(0.60)
        t = np.abs(np.angle(np.exp(1j * (y - np.pi / 2))))
        s.seam(np.abs(t - 1.25) * 0.013, x, deep=0.0007, soft=0.002, both=False, gap=0.0024)
        s.h += 0.0009 * (noise(np.stack([x * 1.0, s.own[:, 1] * 0.35, s.own[:, 2] * 0.35], 1), 0.0042, 62) - 0.5)


def draw(r, pieces):
    """All pieces of one object: color, height, cavity, roughness, metal."""
    n = len(r["at"])
    out = {"color": np.full((n, 3), 0.95, F), "h": np.zeros(n, F), "cavity": np.ones(n, F), "rough": np.full(n, 0.5, F), "metal": np.zeros(n, F)}
    for k in np.unique(r["piece"]):
        name = pieces[k]
        keep = r["piece"] == k
        s = Skin(r, keep)
        x, y = s.q[:, 0], s.q[:, 1]
        if name == "strap":
            if r["name"] in ("leftPad", "mask"):
                s.webbing(y, x, 0.018 if r["name"] == "leftPad" else 0.010)
            else:
                s.nylon(x, s.own[:, 2] + s.own[:, 1])
        elif name in ("cage", "clip"):
            s.rough[:] = 0.26 + 0.10 * noise(s.own, 0.004, 71)
            s.metal[:] = 0.92
            s.c[:] = 0.93 - 0.10 * noise(s.own, 0.003, 72)[:, None]
            if name == "clip":
                s.groove(np.hypot(x - 0.0065, s.own[:, 0] * 0) - 0.0024, 0.0005, 0.0005, dark=0.6)
        elif name == "lace":
            s.h += 0.0003 * np.sin(2 * np.pi * (x / 0.0024 + y / (2 * np.pi)))
            s.c *= 0.90
            s.rough[:] = 0.85
        elif name == "lining":
            s.rough[:] = 0.92
            s.h += 0.0004 * (noise(s.own, 0.0026, 73) - 0.5)
        elif r["name"] == "leftPad":
            on_pad(name, s)
        elif r["name"] == "mask":
            on_mask(name, s)
        elif r["name"] == "leftCatcher":
            on_catcher(name, s)
        else:
            on_blocker(name, s)
        out["color"][keep], out["h"][keep], out["cavity"][keep], out["rough"][keep], out["metal"][keep] = s.c, s.h, s.cavity, s.rough, s.metal
    return out


def true_normal(r, pieces, axes):
    """The mask's shell and plate are known surfaces: their exact normals, in the world."""
    target = r["normal"].copy()
    if r["name"] != "mask":
        return target
    keep = r["piece"] == pieces.index("shell")
    p = r["own"][keep].astype(float)
    d = p / np.linalg.norm(p, axis=1, keepdims=True)
    a, w = np.arccos(np.clip(d[:, 1], -1, 1)), np.arctan2(d[:, 2], d[:, 0])
    w = np.where(w < -np.pi / 2, w + 2 * np.pi, w)
    e = 0.004
    n = np.empty_like(p)
    for i in range(0, len(p), 400000):
        j = slice(i, i + 400000)
        n[j] = np.cross(mask.shell(a[j] + e, w[j]) - mask.shell(a[j] - e, w[j]), mask.shell(a[j], w[j] + e) - mask.shell(a[j], w[j] - e))
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    n *= np.where((n * d).sum(1, keepdims=True) < 0, -1, 1)
    n = n @ np.asarray(axes)
    # At the two lips the edge is rounded: there the mesh leads.
    past = np.minimum((a - mask.opening(w)) / mask.D - 2.6, (mask.rear(w) - a) / mask.D - 1.6)
    k = ease(0.0, 1.2, past)[:, None]
    mix = n * k + r["normal"][keep] * (1 - k)
    target[keep] = (mix / np.linalg.norm(mix, axis=1, keepdims=True)).astype(F)
    return target
