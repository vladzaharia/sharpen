"""How the clothes are cut: flat panels as regular grids, sewn where a tailor sews them. Numbers only, no Blender.

A panel has i to the right and j up, seen from outside. `fine` divides every cell of the nearest mesh, so the nearest mesh is every
fine-th point of the one that is simulated, and both share one flat pattern (meters), which is also the UV map.
"""
import numpy as np

from soft_body import J, pose_matrices, standing


def ease(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


class Net:
    """Panels and seams, then one welded mesh."""

    def __init__(self, fine):
        self.fine, self.panels, self.seams = fine, {}, []

    def panel(self, name, ni, nj, flat, place):
        """flat(i, j) and place(i, j): arrays in cells of the nearest mesh to meters on the pattern, and to a first place in space."""
        f = self.fine
        i, j = np.meshgrid(np.arange(ni * f + 1) / f, np.arange(nj * f + 1) / f, indexing="ij")
        self.panels[name] = {"n": (ni * f, nj * f), "flat": np.stack(flat(i, j), -1), "at": np.stack(place(i, j), -1)}

    def sew(self, a, ia, ja, b, ib, jb):
        """Two edges point by point; given as numbers or [first, last] in cells of the nearest mesh."""
        f = self.fine
        spans = [np.ptp(np.array(s)) for s in (ia, ja) if not np.isscalar(s)]
        n = int(round(max(spans) * f)) + 1
        line = lambda s: np.round(np.linspace(*(s if not np.isscalar(s) else (s, s)), n) * f).astype(int)
        self.seams.append((a, line(ia), line(ja), b, line(ib), line(jb)))

    def close(self):
        """Welds the seams. Afterwards: at (points), quads, corners' panel and flat place, cell numbers of the nearest mesh."""
        base, total = {}, 0
        for k, p in self.panels.items():
            base[k] = total
            total += (p["n"][0] + 1) * (p["n"][1] + 1)
        num = lambda k, i, j: base[k] + i * (self.panels[k]["n"][1] + 1) + j
        up = np.arange(total)

        def root(i):
            while up[i] != i:
                up[i] = up[up[i]]
                i = up[i]
            return i

        for a, ia, ja, b, ib, jb in self.seams:
            for p, q in zip(num(a, ia, ja), num(b, ib, jb)):
                p, q = root(p), root(q)
                up[max(p, q)] = min(p, q)
        roots = np.array([root(i) for i in range(total)])
        flat = np.concatenate([p["flat"].reshape(-1, 2) for p in self.panels.values()])
        at = np.concatenate([p["at"].reshape(-1, 3) for p in self.panels.values()])
        quads, panel, names = [], [], list(self.panels)
        for k, p in self.panels.items():
            i, j = [g.ravel() for g in np.meshgrid(np.arange(p["n"][0]), np.arange(p["n"][1]), indexing="ij")]
            quads.append(np.stack([num(k, i, j), num(k, i + 1, j), num(k, i + 1, j + 1), num(k, i, j + 1)], 1))
            panel.append(np.full(len(i), names.index(k)))
        quads, self.panel = np.concatenate(quads), np.concatenate(panel)
        used, inverse = np.unique(roots, return_inverse=True)
        self.names, self.base = names, base
        self.of = inverse  # raw point of a panel to welded point
        self.raw = quads
        self.corner = flat[quads]  # (quads, 4, 2)
        self.quads = inverse[quads]
        count = np.bincount(inverse)
        self.at = np.stack([np.bincount(inverse, at[:, c]) / count for c in range(3)], 1)
        self.light = np.ones(len(self.at))
        return self

    def lay(self, flats):
        """Other flat places for the panels, for the UV map only: {panel: array}."""
        for k, f in flats.items():
            self.panels[k]["flat"] = f
        self.corner = np.concatenate([p["flat"].reshape(-1, 2) for p in self.panels.values()])[self.raw]

    def points(self, name, i, j):
        """Welded numbers of points of a panel, by cells of the nearest mesh."""
        f = self.fine
        i, j = np.broadcast_arrays(np.round(np.asarray(i) * f).astype(int), np.round(np.asarray(j) * f).astype(int))
        return self.of[self.base[name] + i * (self.panels[name]["n"][1] + 1) + j]

    def springs(self):
        """Edges, diagonals and bridges over each edge (against bending): ends, length on the pattern, softness, share kept when pressed."""
        q, c = self.quads, self.corner
        a = np.concatenate([q[:, k] for k in range(4)])
        b = np.concatenate([q[:, (k + 1) % 4] for k in range(4)])
        l = np.concatenate([np.linalg.norm(c[:, k] - c[:, (k + 1) % 4], axis=1) for k in range(4)])
        away = np.concatenate([q[:, (k + 3) % 4] for k in range(4)]), np.concatenate([q[:, (k + 2) % 4] for k in range(4)])
        la = np.concatenate([np.linalg.norm(c[:, k] - c[:, (k + 3) % 4], axis=1) for k in range(4)])
        lb = np.concatenate([np.linalg.norm(c[:, (k + 1) % 4] - c[:, (k + 2) % 4], axis=1) for k in range(4)])
        turn_ = a > b
        lo, hi = np.where(turn_, b, a), np.where(turn_, a, b)
        out_lo, out_hi = np.where(turn_, away[1], away[0]), np.where(turn_, away[0], away[1])
        l_lo, l_hi = np.where(turn_, lb, la), np.where(turn_, la, lb)
        order = np.lexsort((hi, lo))
        lo, hi, l, out_lo, out_hi, l_lo, l_hi = [v[order] for v in (lo, hi, l, out_lo, out_hi, l_lo, l_hi)]
        new = np.ones(len(lo), bool)
        new[1:] = (lo[1:] != lo[:-1]) | (hi[1:] != hi[:-1])
        first = np.nonzero(new)[0]
        size = np.diff(np.append(first, len(lo)))
        length = np.add.reduceat(l, first) / size
        rows = [(lo[first], hi[first], length, self.cut["stretch"], 1.0)]
        for s, e in ((0, 2), (1, 3)):
            rows.append((q[:, s], q[:, e], np.linalg.norm(c[:, s] - c[:, e], axis=1), self.cut["shear"], 0.5))
        two = first[size == 2]
        rows.append((out_lo[two], out_lo[two + 1], l_lo[two] + l_lo[two + 1], self.cut["bend"], 1.0))
        rows.append((out_hi[two], out_hi[two + 1], l_hi[two] + l_hi[two + 1], self.cut["bend"], 1.0))
        a, b, l = [np.concatenate([r[k] for r in rows]) for k in range(3)]
        soft = np.concatenate([np.full(len(r[0]), r[3]) for r in rows])
        push = np.concatenate([np.full(len(r[0]), r[4]) for r in rows])
        good = a != b
        # Mixed, so that no direction of the cloth is always solved first.
        mix = np.random.default_rng(7).permutation(np.nonzero(good)[0])
        return a[mix].astype(np.int64), b[mix].astype(np.int64), l[mix], soft[mix], push[mix]


STAND = pose_matrices(standing())


def there(bone, p):
    m = STAND[bone]
    return m[:3, :3] @ np.asarray(p) + m[:3, 3]


class Sweater:
    """Cut like a real one: straight body, dropped shoulders, straight sleeves. Meters for the player; the goalie's is the same cut, larger."""

    NU, NV, NA, NS, SH, NC = 32, 32, 20, 21, 11, 1  # columns of a panel, rows, row of the armpit, rows of a sleeve, columns of a shoulder, collar
    half, long, slope, armhole, neck, drop, back = 0.365, 0.76, 0.036, 0.305, 0.090, 0.078, 0.020
    flare = 0.035  # wider at the hem, on each side of a panel
    ahead = 0.055  # the front hangs lower than the back, or it would curl in under the belly of a bent player
    sleeve, cuff, collar = 0.450, 0.235, 0.034

    def __init__(self, size=1.0):
        self.size = size

    @property
    def wide(self):
        return self.half + self.flare

    def fuller(self, j):
        """How much wider than at the armpit a panel is in a row."""
        return 1 + self.flare / self.half * (1 - np.clip(j / self.NA, 0, 1))

    def across(self, i):
        """Column to x on the pattern, middle 0."""
        s, n = self.SH, self.NU
        return np.interp(i, [0, s, n - s, n], [-self.half, -self.neck, self.neck, self.half]) * self.size

    def top(self, x, front):
        """The upper edge of a panel: the shoulder's slope and the neck."""
        z = self.size
        a = np.abs(x) / z
        t = np.clip(a / self.neck, 0, 1)
        dip = (self.drop if front else self.back) * (1 - t ** (2.2 if front else 3.0)) ** (0.75 if front else 0.6)
        return z * np.where(a < self.neck, self.long - dip, self.long - self.slope * (a - self.neck) / (self.half - self.neck))

    def body(self, front):
        pit = (self.long - self.slope - self.armhole) * self.size

        def flat(i, j):
            x = self.across(i) * self.fuller(j)
            low = pit - (pit + self.ahead * self.size * front) * (1 - j / self.NA)
            t = (j - self.NA) / (self.NV - self.NA)
            return x, np.where(j <= self.NA, low, pit + (self.top(x, front) - pit) * t)

        return flat

    def sleeve_flat(self, c, r):
        m = self.NV - self.NA
        wide = self.armhole + (self.cuff - self.armhole) * ease(r / self.NS) ** 0.8
        return (c - m) / m * wide * self.size, -self.sleeve * r / self.NS * self.size

    def net(self, fine):
        z, n = self.size, Net(fine)
        NU, NV, NA, NS, SH, NC = self.NU, self.NV, self.NA, self.NS, self.SH, self.NC
        m, NN = NV - NA, NU - 2 * SH
        mid = there("hips", J["hips"])
        top = mid[2] + 0.60 * 1.0 + 0.02 * (z - 1)
        yc = mid[1]
        arm_z = top - (self.slope + self.armhole / 2) * z

        def place(front):
            flat, sign = self.body(front), -1 if front else 1

            def at(i, j):
                x, y = flat(i, j)
                w = self.half * z * self.fuller(j)
                a = x / w * np.pi / 2
                rise = np.clip((y - (self.long - 0.41) * z) / (0.42 * z), 0, 1)
                deep = 0.215 * z * np.sqrt(1 - rise**2) + 0.015
                hole = 0.075 * z * np.sqrt(np.clip(1 - ((top - self.long * z + y - arm_z) / (self.armhole / 2 * z)) ** 2, 0, 1))
                out = deep * np.cos(a) + hole * np.abs(np.sin(a)) ** 6
                return (x if front else -x) * 0 + np.sin(a) * w * (1 if front else -1), yc + sign * out, top - self.long * z + y

            return at

        n.panel("front", NU, NV, self.body(True), place(True))
        n.panel("back", NU, NV, self.body(False), place(False))
        n.sew("front", NU, [0, NA], "back", 0, [0, NA])
        n.sew("front", 0, [0, NA], "back", NU, [0, NA])
        n.sew("front", [0, SH], NV, "back", [NU, NU - SH], NV)
        n.sew("front", [NU - SH, NU], NV, "back", [SH, 0], NV)
        for s, k in (("left", 1), ("right", -1)):
            sh, wr = there(s + "UpperArm", J[s + "UpperArm"]), there(s + "LowerArm", J[s + "Hand"])

            def at(c, r, k=k, sh=sh, wr=wr):
                x, y = self.sleeve_flat(c, r)
                wide = np.abs(self.sleeve_flat(np.zeros_like(r), r)[0])
                a = x / wide * np.pi  # 0 on top of the arm
                round_ = ease(r / 3)
                rad = wide / np.pi
                X = self.half * z - y
                t = (X - sh[0] * k) / (wr[0] * k - sh[0] * k)
                cy, cz = yc + (sh[1] - yc + (wr[1] - sh[1]) * t) * round_, arm_z + (sh[2] + (wr[2] - sh[2]) * t - arm_z) * round_
                h = (self.armhole / 2 * z) * (1 - round_) + rad * round_
                d = 0.075 * z * (1 - round_) + rad * round_
                return X * k, cy + d * np.sin(a) * k, cz + h * np.cos(a)

            n.panel(s, 2 * m, NS, lambda c, j: self.sleeve_flat(c, NS - j), lambda c, j, at=at: at(c, NS - j))
            n.sew(s, 0, [0, NS], s, 2 * m, [0, NS])
            first, second = (("front", NU), ("back", 0)) if s == "left" else (("back", NU), ("front", 0))
            n.sew(s, [0, m], NS, first[0], first[1], [NA, NV])
            n.sew(s, [m, 2 * m], NS, second[0], second[1], [NV, NA])
        for name, front in (("collarFront", True), ("collarBack", False)):
            fx = np.linspace(-self.neck, self.neck, 400) * z
            fy = self.top(fx * 0.9999, front)
            run = np.concatenate([[0], np.cumsum(np.hypot(np.diff(fx), np.diff(fy)))])
            body = place(front)

            def flat(i, j, fx=fx, run=run):
                return np.interp(self.across(SH + i), fx, run) - run[-1] / 2, self.collar * j / NC * z

            def at(i, j, body=body):
                X, Y, Z = body(SH + i, np.full_like(i, NV))
                shrink = 1 - 0.14 * j / NC
                return X * shrink, yc + (Y - yc) * shrink, Z + self.collar * j / NC * z

            n.panel(name, NN, NC, flat, at)
            n.sew(name, [0, NN], 0, "front" if front else "back", [SH, NU - SH], NV)
        n.sew("collarFront", NN, [0, NC], "collarBack", 0, [0, NC])
        n.sew("collarFront", 0, [0, NC], "collarBack", NN, [0, NC])
        n.cut = {"stretch": 2e-7, "shear": 2e-4, "bend": 1.5e-3}
        n.close()
        return n


class Pants:
    """A shell of two halves: seam in the middle in front and behind, one tube for each leg, a longer rise behind for the bent stance."""

    NP, NJ, JC = 26, 22, 12  # around half the body, rows, row of the crotch
    leg, hem, hip, waist = 0.735, 0.715, 0.585, 0.50
    inseam, front, behind = 0.380, 0.185, 0.245

    def __init__(self, size=1.0):
        self.size = size

    def flat(self, c, j, left):
        """c: 0 in front, NP behind, for both legs."""
        z, t = self.size, np.asarray(c) / self.NP
        low = np.clip(j / self.JC, 0, 1)
        up = np.clip((j - self.JC) / (self.NJ - self.JC), 0, 1)
        wide = self.hem + (self.leg - self.hem) * low
        # Above the crotch the edges run in quickly (the crotch's curve), then lean to the waist.
        curve = 1 - (1 - np.clip(up / 0.42, 0, 1)) ** 2.2
        a = -wide / 2 + (self.leg - self.hip) * 0.40 * curve + (self.hip - self.waist) * 0.35 * ease((up - 0.35) / 0.65)
        b = wide / 2 - (self.leg - self.hip) * 0.60 * curve - (self.hip - self.waist) * 0.65 * ease((up - 0.35) / 0.65)
        rise = self.front + (self.behind - self.front) * ease(t)
        # Each leg is longer over the knee than behind it.
        y = self.inseam * low + rise * up + 0.02 * np.sin(np.pi * t) * low - 0.045 * np.sin(2 * np.pi * t) * (1 - low)
        x = a + (b - a) * t
        return (x if left else -x) * z, y * z

    def net(self, fine):
        z, n = self.size, Net(fine)
        NP, NJ, JC = self.NP, self.NJ, self.JC
        mid = there("hips", J["hips"])

        def place(left):
            k = 1 if left else -1
            s = "left" if left else "right"
            hip, knee = there(s + "UpperLeg", J[s + "UpperLeg"]), there(s + "UpperLeg", J[s + "LowerLeg"])

            def at(c, j):
                t = c / NP
                up = np.clip((j - JC) / (NJ - JC), 0, 1)
                Z = mid[2] - 0.075 + up * 0.25 - (1 - np.clip(j / JC, 0, 1)) * self.inseam * z
                rad = (self.hem + (self.leg - self.hem) * np.clip(j / JC, 0, 1)) / 2 / np.pi * z
                f = np.clip((hip[2] - Z) / (hip[2] - knee[2]), 0, 1)
                cx = np.maximum(hip[0] * k + (knee[0] - hip[0]) * k * f, rad + 0.001)
                cy = hip[1] + (knee[1] - hip[1]) * f
                a = t * 2 * np.pi  # from the inside, over the front and the outside, to the inside again
                tube = np.stack([cx - rad * np.cos(a), cy - rad * np.sin(a)], -1)
                b = t * np.pi
                ring = np.stack([(0.205 - 0.055 * up) * z * np.sin(b), mid[1] - (0.165 - 0.060 * up) * z * np.cos(b)], -1)
                m = ease(up * 1.6)[..., None]
                p = tube * (1 - m) + ring * m
                return p[..., 0] * k, p[..., 1], Z

            return at

        for s, left in (("left", True), ("right", False)):
            at = place(left)
            back = lambda c, left=left: c if left else NP - c  # the right leg's columns run the other way, seen from outside
            n.panel(s, NP, NJ, lambda i, j, b=back, l=left: self.flat(b(i), j, l), lambda i, j, b=back, at=at: at(b(i), j))
            n.sew(s, 0, [0, JC], s, NP, [0, JC])
        n.sew("left", 0, [JC, NJ], "right", NP, [JC, NJ])
        n.sew("left", NP, [JC, NJ], "right", 0, [JC, NJ])
        n.cut = {"stretch": 1e-7, "shear": 3e-6, "bend": 4e-6}
        return n.close()


class Sock:
    """One tube, seam behind, from inside the skate to under the pants, knitted to the shape of the pad."""

    NR, NL = 20, 34
    low, high = 0.115, 0.19  # above the ankle joint, above the knee joint
    BANDS = ((8, 10), (11, 13), (14, 16))  # rows of the three stripes around the calf

    def radius(self, s):
        """By the length from the lower end: ankle, calf and pad, knee, thigh."""
        return np.interp(s, [0, 0.03, 0.09, 0.17, 0.24, 0.32, 0.38, 0.46], [0.0455, 0.047, 0.055, 0.0625, 0.066, 0.075, 0.076, 0.070])

    def flat(self, c, j):
        long = 0.44 - self.low + self.high
        s = long * j / self.NL
        t = c / self.NR - 0.5
        # Longer over the knee than behind it.
        knee = ease((s - 0.22) / 0.2)
        return t * 2 * np.pi * self.radius(s), s * 1.03 + 0.055 * np.cos(2 * np.pi * t) * knee

    def along(self, row):
        """Height on the pattern of a row below the knee."""
        return (0.44 - self.low + self.high) * row / self.NL * 1.03

    def net(self, fine):
        n = Net(fine)
        knee, ankle, hip = there("leftUpperLeg", J["leftLowerLeg"]), there("leftLowerLeg", J["leftFoot"]), there("leftUpperLeg", J["leftUpperLeg"])

        def at(c, j):
            s = self.low + (0.44 - self.low + self.high) * j / self.NL
            below = np.clip(s / 0.44, 0, 1)[..., None]
            above = np.clip((s - 0.44) / 0.45, 0, 1)[..., None]
            p = ankle + (knee - ankle) * below + (hip - knee) * above
            a = (c / self.NR - 0.5) * 2 * np.pi  # 0 in front; to the right, seen from the front, is the figure's left
            r = self.radius(s - self.low) + 0.022 * np.sin(np.pi * j / self.NL) - 0.008 * ease(j / self.NL)
            return p[..., 0] + r * np.sin(a), p[..., 1] - r * np.cos(a), p[..., 2]

        n.panel("sock", self.NR, self.NL, self.flat, at)
        n.sew("sock", 0, [0, self.NL], "sock", self.NR, [0, self.NL])
        n.cut = {"stretch": 2e-6, "shear": 1e-5, "bend": 3e-5}
        return n.close()


GARMENTS = {
    "sweater": lambda: Sweater(),
    "goalieSweater": lambda: Sweater(1.08),
    "pants": lambda: Pants(),
    "sock": lambda: Sock(),
}
