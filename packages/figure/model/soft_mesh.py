"""From the cloth at rest to meshes in Blender: the nearest one and the fine one for the maps, all on one flat pattern."""
import numpy as np
from mathutils.bvhtree import BVHTree

import tools
from soft_body import AHEAD, J, SIDES, UP, pose_matrices, poses, trunk, unit
from soft_pattern import ease

FINE = 2  # the simulated grid has this many cells for one of the nearest mesh


def soften(net, x, times, share=0.5):
    """Evens the cloth out; open edges only along themselves."""
    q = net.quads
    e = np.concatenate([q[:, [k, (k + 1) % 4]] for k in range(4)])
    e = np.unique(np.sort(e[e[:, 0] != e[:, 1]], 1), axis=0, return_counts=True)
    rim = np.zeros(len(x), bool)
    rim[e[0][e[1] == 1].ravel()] = True
    use = (rim[e[0][:, 0]] == rim[e[0][:, 1]]) & (~rim[e[0][:, 0]] | (e[1] == 1))
    inner = ~rim[e[0][:, 0]] | ~rim[e[0][:, 1]]
    pairs = e[0][use | inner]
    a, b = np.concatenate([pairs[:, 0], pairs[:, 1]]), np.concatenate([pairs[:, 1], pairs[:, 0]])
    keep = ~(rim[a] & ~rim[b])
    a, b = a[keep], b[keep]
    n = np.maximum(np.bincount(a, minlength=len(x)), 1)[:, None]
    for _ in range(times):
        m = np.stack([np.bincount(a, x[b, c], len(x)) for c in range(3)], 1) / n
        x = x + (m - x) * share
    return x


def normals(net, x):
    q = net.quads
    f = np.cross(x[q[:, 2]] - x[q[:, 0]], x[q[:, 3]] - x[q[:, 1]])
    n = np.stack([sum(np.bincount(q[:, k], f[:, c], len(x)) for k in range(4)) for c in range(3)], 1)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def calm(net, x, times):
    """Takes the small folds out and keeps the large ones, without shrinking the garment."""
    for _ in range(times):
        x = soften(net, soften(net, x, 1, 0.5), 1, -0.51)
    return x


def round_collar(net, g, x):
    """The collar's edges as clean rings: only the lowest waves of each."""
    x = x.copy()
    n = (g.NU - 2 * g.SH) * net.fine
    for row in range(g.NC * net.fine + 1):
        ring = np.concatenate([net.points(k, np.arange(n) / net.fine, row / net.fine) for k in ("collarFront", "collarBack")])
        w = np.fft.rfft(x[ring], axis=0)
        w[3:] = 0
        x[ring] = np.fft.irfft(w, len(ring), axis=0)
    return x


def straighten(cloth):
    """Where numbers and letters are printed the UV map follows straight cuts through the body, not the threads: a straight painted line is
    straight on the player. Toward the seams it goes over into the pattern's own."""
    g, net, x = cloth.garment, cloth.nets[FINE], cloth.x
    z = g.size
    flats = {}
    side = np.array([1.0, 0, 0])
    # The front is longer than the back; on the map its length more is added above the hem's stripes, so that they meet at the side seams.
    front = net.panels["front"]["flat"].copy()
    j = np.linspace(0, g.NV, front.shape[1]) / g.NA
    pit = front[0, g.NA * FINE, 1]
    front[..., 1] = np.where(j < 1, pit * j - g.ahead * z * (1 - ease((j - 0.35) / 0.65)), front[..., 1])
    net.panels["front"]["flat"] = front
    arm = {s: unit(J[s + "LowerArm"] - J[s + "UpperArm"]) for s in SIDES}
    low = g.long - g.back - 0.195 - 0.28
    boxes = {"back": (0.19, low - 0.02, g.long - g.back - 0.07, 0.08, 0.055), "front": (0.15, 0.36, g.long - g.drop - 0.09, 0.08, 0.05)}
    boxes |= {s: (0.066, -0.140, -0.034, 0.075, 0.033) for s in SIDES}
    for name, (half, y0, y1, soft_x, soft_y) in boxes.items():
        flat = net.panels[name]["flat"].copy()
        p = x[net.of[net.base[name] : net.base[name] + flat.shape[0] * flat.shape[1]]].reshape(*flat.shape[:2], 3)
        X, Y = flat[..., 0] / z, flat[..., 1] / z
        inside = (np.abs(X) < half) & (Y > y0) & (Y < y1)
        if name in arm:
            m = normals(net, x)[net.of[net.base[name] : net.base[name] + X.size]].reshape(*X.shape, 3)[inside].mean(0)
            down = arm[name]
            across = unit(np.cross(m, down))
        else:
            down, across = -UP, side
        a, b = p @ across, p @ down
        a0, b0 = a[inside].mean(), b[inside].mean()
        a, b = a - a0, b - b0
        # A sleeve may lie turned on the arm: then the lines are straight, but lean a little.
        lean = float(name in arm)
        U = np.stack([np.ones_like(a), a, a**3, lean * b], -1)
        V = np.stack([np.ones_like(b), b, b**2, b**3 * (1 - lean), lean * a], -1)
        u = U @ np.linalg.lstsq(U[inside], flat[inside][:, 0], rcond=None)[0]
        v = V @ np.linalg.lstsq(V[inside], flat[inside][:, 1], rcond=None)[0]
        w = (1 - step(np.abs(X), half, half + soft_x)) * step(Y, y0 - soft_y, y0) * (1 - step(Y, y1, y1 + soft_y))
        # Where that would fold the map over, in cloth that lies in folds itself, it goes back to the pattern step by step.
        for _ in range(200):
            new = flat + w[..., None] * (np.stack([u, v], -1) - flat)
            d1, d2 = np.diff(new, axis=0)[:, :-1], np.diff(new, axis=1)[:-1]
            cell = d1[..., 0] * d2[..., 1] - d1[..., 1] * d2[..., 0]
            tight = np.pad((cell < 0.3 * np.median(cell)).astype(float), 5)
            if not tight.any():
                break
            for axis in (0, 1):
                tight = sum(np.roll(tight, k, axis) for k in range(-3, 4))
            w = w * (1 - 0.15 * np.clip(tight, 0, 1)[4:-5, 4:-5])
        turn_ = cell.min()
        print(f"print area {name}: moved by up to {np.linalg.norm(new - flat, axis=-1).max() * 1000:.0f} mm, smallest cell {turn_ * 1e6:.0f} mm2")
        flats[name] = new
    for k, n in cloth.nets.items():
        n.lay({name: f[:: FINE // k, :: FINE // k] for name, f in flats.items()})


def lips(name, garment):
    """Where the cloth is turned in at an open edge: panel, columns, row of the edge, row it reaches inside, and its strip on the pattern."""
    if name == "sweater":
        m = garment.NV - garment.NA
        rows = [("front", garment.NU, 0, 1, -0.012), ("back", garment.NU, 0, 1, -0.012), ("left", 2 * m, 0, 1, -0.012), ("right", 2 * m, 0, 1, -0.012)]
        return rows + [(k, garment.NU - 2 * garment.SH, garment.NC, 0, 0.008) for k in ("collarFront", "collarBack")]
    if name == "pants":
        return [(s, garment.NP, 0, 1, -0.012) for s in SIDES]
    return []


class Cloth:
    """A garment at rest, ready to be made into meshes of any grid."""

    def __init__(self, kind, garment, x, layout):
        self.kind, self.garment, self.layout = kind, garment, layout
        self.nets = {k: garment.net(k) for k in (1, FINE)}
        self.x = x
        self.unseen = None  # points of the simulated grid that no quad needs, when they lie deep under other cloth
        self.used, self.kept = {}, {}
        self.posed = {}  # the same cloth simulated on into other poses

    def coarse(self, k):
        """For each point of the grid k: its number on the simulated grid."""
        near, fine = self.nets[k], self.nets[FINE]
        out = np.zeros(len(near.at), int)
        for name, p in near.panels.items():
            i, j = np.meshgrid(np.arange(p["n"][0] + 1), np.arange(p["n"][1] + 1), indexing="ij")
            step = FINE // k
            out[near.of[near.base[name] + (i * (p["n"][1] + 1) + j).ravel()]] = fine.of[
                fine.base[name] + (i * step * (fine.panels[name]["n"][1] + 1) + j * step).ravel()
            ]
        return out

    def uv(self, panel, flat):
        scale, at = self.layout[panel]
        return np.asarray(flat) * scale + np.asarray(at)

    def arrays(self, k, smoothing):
        """Points, quads, UVs of the corners, each quad's panel and cell; turned-in edges included."""
        net, fine = self.nets[k], self.nets[FINE]
        x = soften(fine, self.x, smoothing)
        n = normals(fine, soften(fine, self.x, 6))
        pick = self.coarse(k)
        points, quads = [x[pick]], [net.quads]
        uvs = [np.stack([self.uv(net.names[p], c) for p, c in zip(net.panel, net.corner)])]
        panels, count, more, inner = [np.array(net.names, object)[net.panel]], len(pick), {}, []
        for panel, wide, edge, inside, strip in lips(self.kind, self.garment):
            i = np.arange(wide * k + 1) / k
            rim, deep = net.points(panel, i, edge), fine.points(panel, i, inside)
            new = []
            for r, d in zip(rim, deep):
                if r not in more:
                    more[r] = count
                    points.append((x[d] - n[d] * 0.007)[None])
                    inner.append(d)
                    count += 1
                new.append(more[r])
            new = np.array(new)
            flat = net.panels[panel]["flat"][:, edge * k]
            off = flat + [0, strip]
            order = lambda a, b, c, d: np.stack([a, b, c, d], 1)
            if strip < 0:
                quads.append(order(new[:-1], new[1:], rim[1:], rim[:-1]))
                corner = np.stack([off[:-1], off[1:], flat[1:], flat[:-1]], 1)
            else:
                quads.append(order(rim[:-1], rim[1:], new[1:], new[:-1]))
                corner = np.stack([flat[:-1], flat[1:], off[1:], off[:-1]], 1)
            uvs.append(self.uv(panel, corner))
            panels.append(np.full(wide * k, panel + ":lip", object))
        self.source = np.concatenate([pick, np.array(inner, int)])
        points, quads, uvs, panels = np.concatenate(points), np.concatenate(quads), np.concatenate(uvs), np.concatenate(panels)
        keep = np.ones(len(quads), bool)
        if self.unseen is not None:
            gone = np.concatenate([self.unseen[pick], np.zeros(len(points) - len(pick), bool)])
            keep = ~gone[quads].all(1)
        used, quads = np.unique(quads[keep], return_inverse=True)
        self.used[k], self.kept[k] = used, keep
        return points[used], quads.reshape(-1, 4), uvs[keep], panels[keep]

    def cells(self, k):
        """Column and row of every quad of the panels, in cells of the nearest mesh."""
        net = self.nets[k]
        every = np.concatenate([np.stack(np.meshgrid(np.arange(p["n"][0]), np.arange(p["n"][1]), indexing="ij"), -1).reshape(-1, 2) for p in net.panels.values()]) / k
        return every[self.kept[k][: len(every)]]

    def mesh(self, name, k, smoothing):
        points, quads, uvs, panels = self.arrays(k, smoothing)
        ob = tools.mesh(name, points, quads, uvs.reshape(-1, 2))
        ob.data.validate()
        tools.smooth(ob)
        return ob, panels

    def shares(self, k):
        """Every bone's weights for the points of a mesh, four bones for each point. The fifth's share is taken off all of them, so that
        a bone comes in and goes out softly from point to point."""
        names = list(self.weights)
        W = self.spread(k, np.stack([self.weights[b] for b in names], 1))
        if W.shape[1] > 4:
            W = np.maximum(W - np.sort(W, 1)[:, -5][:, None], 0)
        return dict(zip(names, (W / W.sum(1, keepdims=True)).T))

    def spread(self, k, values):
        """Values of the simulated grid's points for the points of a mesh; a turned-in point takes those of the cloth it lies under."""
        self.arrays(k, 0)
        return values[self.source[self.used[k]]]


def tuck(cloth, over, weights):
    """What lies under the sweater stays under it: pulled in, moved by the sweater's own weights, and left out where nobody can see it."""
    net, x = cloth.nets[FINE], cloth.x.copy()
    o, top = over.nets[FINE], over.x
    tree = BVHTree.FromPolygons([tuple(p) for p in top], [tuple(map(int, q)) for q in o.quads])
    height = np.full(len(top), 1.0)
    for name in ("front", "back"):
        flat = o.panels[name]["flat"].reshape(-1, 2)
        height[o.of[o.base[name] : o.base[name] + len(flat)]] = flat[:, 1] - flat[:, 1].min()
    n = normals(o, top)
    near, cover, out = np.zeros(len(x), int), np.zeros(len(x)), np.zeros(len(x))
    for turn_ in range(5):
        move = np.zeros_like(x)
        for i, p in enumerate(x):
            at, _, face, far = tree.find_nearest(p)
            q = o.quads[face]
            near[i] = q[np.argmin(np.linalg.norm(top[q] - p, axis=1))]
            m = n[q].mean(0)
            m /= np.linalg.norm(m)
            d = (p - np.array(at)) @ m
            cover[i], out[i] = (height[near[i]], d) if far < 0.13 else (0.0, -1.0)
            gap = 0.008 + 0.010 * step(cover[i], 0.0, 0.07)
            if cover[i] > 0 and d > -gap:
                move[i] = -m * (d + gap)
        x = x + move + soften(net, move, 4) * 0.3
    cloth.x = x
    # In a deep fold there may be no room for it: there it is left out too, with its neighbours.
    stuck = (out > -0.004) & (cover > 0.03)
    for _ in range(3):
        stuck[net.quads[stuck[net.quads].any(1)]] = True
    cover = soften(net, np.repeat(cover[:, None], 3, 1), 6)[:, 0]
    cloth.unseen = (cover > 0.075) | (stuck & (cover > 0.02))
    share = step(cover, 0.0, 0.07)
    own = pants_weights(cloth)
    names = set(own) | set(weights)
    none = np.zeros(1)
    cloth.weights = {b: own.get(b, none) * (1 - share) + weights.get(b, none.repeat(len(top)))[near] * share for b in names}


# Weights. Values for the points of the simulated grid.


def step(t, a, b):
    return ease((np.asarray(t) - a) / (b - a))


def hem_bones(p):
    """The two hem bones next to each point around the waist."""
    base = trunk(0, 0.13, 0)
    a = np.arctan2((p[:, 0] - base[0]) / 0.20, ((p - base) @ AHEAD) / 0.15) / (np.pi / 4)
    names = ["hemFront", "hemFrontLeft", "hemLeft", "hemBackLeft", "hemBack", "hemBackRight", "hemRight", "hemFrontRight"]
    out = {}
    for i, n in enumerate(names):
        d = np.abs((a - i + 4) % 8 - 4)
        out[n] = np.clip(1 - d, 0, 1)
    return out


def sweater_weights(cloth):
    g, net, x = cloth.garment, cloth.nets[FINE], cloth.x
    z = g.size
    count = len(x)
    # Along the arm, from the shoulder joint outward, and how much a point belongs to an arm at all; side: -1 to 1.
    reach, belong, side, height = np.full(count, -1.0), np.zeros(count), np.zeros(count), np.full(count, g.long * z)
    pit = (g.long - g.slope - g.armhole) * z
    for name in ("front", "back"):
        p = net.panels[name]
        flat = p["flat"].reshape(-1, 2)
        ids = net.of[net.base[name] : net.base[name] + len(flat)]
        k = 1 if name == "front" else -1
        out = np.abs(flat[:, 0]) - J["leftUpperArm"][0]
        reach[ids], side[ids], height[ids] = out, np.sign(flat[:, 0]) * k, flat[:, 1]
        belong[ids] = step(flat[:, 1], pit - 0.13 * z, pit + 0.06 * z)
    for s, k in (("left", 1), ("right", -1)):
        p = net.panels[s]
        flat = p["flat"]
        ids = net.of[net.base[s] : net.base[s] + flat.shape[0] * flat.shape[1]].reshape(flat.shape[:2])
        rows = x[ids].mean(0)
        a, b, c = J[s + "UpperArm"], J[s + "LowerArm"], J[s + "Hand"]
        up, low = np.linalg.norm(b - a), np.linalg.norm(c - b)
        # Which part of the arm each ring lies on.
        t1, t2 = np.clip((rows - a) @ unit(b - a), 0, up), np.clip((rows - b) @ unit(c - b), 0, low * 1.1)
        d1, d2 = np.linalg.norm(rows - a - t1[:, None] * unit(b - a), axis=1), np.linalg.norm(rows - b - t2[:, None] * unit(c - b), axis=1)
        along = np.where(d1 < d2, t1, up + t2)
        along = np.maximum.accumulate(along[::-1])[::-1]  # rows run from the cuff to the seam
        along = np.convolve(np.pad(along, 3, "edge"), np.ones(7) / 7, "valid")
        seam = g.half * z - J["leftUpperArm"][0]
        blend = step(np.linspace(1, 0, len(along)), 0.0, 0.35)
        ring = seam + (along - along[-1])
        ring = ring * (1 - blend) + along * blend
        inner = ids[:, :-1]
        reach[inner], side[inner] = np.broadcast_to(ring[:-1], inner.shape), k
        # Under the arm the cloth is shared with the trunk a little way down the sleeve.
        around = np.abs(flat[:, :-1, 0]) / np.abs(flat[:, :-1, 0]).max(0)
        down = np.broadcast_to(np.linspace(1, 0, flat.shape[1])[:-1], inner.shape) * g.sleeve * z
        belong[inner] = 1 - (1 - step(0.0, -0.13 * z, 0.06 * z)) * step(around, 0.45, 1.0) * (1 - step(down, 0.0, 0.14 * z))
    arm = step(reach, -0.075, 0.135) * belong
    shoulder = step(reach, -0.17, -0.02) * step(height, pit - 0.05 * z, pit + 0.14 * z) * 0.75
    lower = step(reach, 0.30 - 0.055, 0.30 + 0.055)
    t = (x - J["hips"]) @ UP
    w = {}
    levels = [("hips", 0.06), ("spine", 0.215), ("chest", 0.345), ("upperChest", 9.0)]
    left = np.ones(count)
    for b, end in levels:
        go = step(t, end - 0.075, end + 0.075) if end < 9 else np.zeros(count)
        w[b] = left * (1 - go)
        left = left * go
    hem = 0.7 * (1 - step(height, 0.0, 0.32 * z))
    body = (1 - arm) * (1 - np.where(arm < 1, shoulder, 0))
    out = {b: v * body * (1 - hem) for b, v in w.items()}
    for b, v in hem_bones(x).items():
        out[b] = v * hem * body
    for s, k in (("left", 1), ("right", -1)):
        on = side == k
        out[s + "Shoulder"] = on * (1 - arm) * shoulder
        out[s + "UpperArm"] = on * arm * (1 - lower)
        out[s + "LowerArm"] = on * arm * lower
    names = list(out)
    W = even(net, np.stack([out[b] for b in names], 1), 8)
    held = np.array([b.startswith("hem") for b in names])
    if cloth.posed:
        W = fit(cloth, names, W, held)
    # The collar goes with the neck, as the skin inside it does.
    away = np.full(count, 1.0)
    for name in ("front", "back"):
        flat = net.panels[name]["flat"].reshape(-1, 2)
        ids = net.of[net.base[name] : net.base[name] + len(flat)]
        rim = np.stack([np.linspace(-g.neck, g.neck, 60) * z, g.top(np.linspace(-g.neck, g.neck, 60) * 0.999 * z, name == "front")], 1)
        away[ids] = np.minimum(away[ids], np.linalg.norm(flat[:, None] - rim[None], axis=2).min(1))
    for name in ("collarFront", "collarBack"):
        away[net.of[net.base[name] : net.base[name] + net.panels[name]["flat"].shape[0] * net.panels[name]["flat"].shape[1]]] = 0
    neck = neck_share(x) * (1 - step(away, 0.0, 0.05 * z))
    collar = 1 - step(away, 0.0, 0.05 * z)
    W *= 1 - collar[:, None]
    W[:, names.index("upperChest")] += collar - neck
    return dict(zip(names, W.T)) | {"neck": neck}


def neck_share(p):
    """How far the neck's skin goes with the neck bone at the height of a point."""
    return step((p - J["hips"]) @ UP, 0.455, 0.565)


def even(net, W, times):
    """Weights run on smoothly; their sum stays 1."""
    W = np.concatenate([soften(net, W[:, i : i + 3] if i + 3 <= W.shape[1] else np.pad(W[:, i:], ((0, 0), (0, i + 3 - W.shape[1]))), times) for i in range(0, W.shape[1], 3)], 1)[:, : W.shape[1]]
    W = np.clip(W, 0, None)
    return W / W.sum(1, keepdims=True)


def fit(cloth, names, W, held, rounds=5):
    """Weights with which the bones alone bring the cloth nearest to where the simulation puts it in every pose.

    held: bones whose weights stay (the hem's, which the runtime swings). Each round solves for every point by itself, then evens them out."""
    net, x = cloth.nets[FINE], cloth.x
    n, b = W.shape
    D = []
    for pose, y in cloth.posed.items():
        M = pose_matrices(poses()[pose])
        D.append(np.stack([x @ M[k][:3, :3].T + M[k][:3, 3] - y for k in names], 1))
    D = np.stack(D)  # poses, points, bones, 3
    A = np.einsum("pvid,pvjd->vij", D, D)
    fixed = W[:, held].sum(1)
    free = ~held
    print("weights: off the simulation by", round(float(np.sqrt(np.einsum("vij,vi,vj->v", A, W, W).mean() / len(D))) * 100, 2), "cm")
    for r in range(rounds):
        start = W.copy()
        hold = 0.012 * (1 + 25 * fixed)[:, None]
        rate = 1 / (np.einsum("vii->v", A)[:, None] + hold)
        for _ in range(250):
            W = W - rate * (np.einsum("vij,vj->vi", A, W) + hold * (W - start)) * free
            # Back onto weights that are not negative and sum to what the held ones leave.
            s = np.sort(np.where(free, W, -1e9), 1)[:, ::-1]
            c = np.cumsum(s, 1) - (1 - fixed)[:, None]
            k = np.arange(1, b + 1)
            count = np.maximum((s - c / k > 0).sum(1), 1)
            t = c[np.arange(n), count - 1] / count
            W = np.where(free, np.maximum(W - t[:, None], 0), W)
        W = even(net, W, 10 if r < rounds - 1 else 5)
        fixed = W[:, held].sum(1)
    print("  after the fit by", round(float(np.sqrt(np.einsum("vij,vi,vj->v", A, W, W).mean() / len(D))) * 100, 2), "cm")
    return W


def pants_weights(cloth):
    net, x = cloth.nets[FINE], cloth.x
    t = (x - J["hips"]) @ UP
    out = {"spine": step(t, 0.10, 0.22) * 0.6}
    legs = 0
    for s, k in (("left", 1), ("right", -1)):
        hip, d = J[s + "UpperLeg"], unit(J[s + "LowerLeg"] - J[s + "UpperLeg"])
        side = step(x[:, 0] * k, -0.035, 0.05)
        along = (x - hip) @ d
        out[s + "UpperLeg"] = step(along, -0.07, 0.13) * side * (1 - out["spine"])
        legs = legs + out[s + "UpperLeg"]
    out["hips"] = np.clip(1 - legs - out["spine"], 0, 1)
    return {b: np.clip(soften(net, np.repeat(v[:, None], 3, 1), 8)[:, 0], 0, 1) for b, v in out.items()}


def sock_weights(cloth):
    x = cloth.x
    knee, d, u = J["leftLowerLeg"], unit(J["leftFoot"] - J["leftLowerLeg"]), unit(J["leftUpperLeg"] - J["leftLowerLeg"])
    # Across the plane that halves the knee's angle. The cap goes with the shank, as the pad does.
    t = (x - knee) @ unit(u - d)
    up = step(t, -0.02, 0.085)
    return {"leftUpperLeg": up, "leftLowerLeg": 1 - up}


def slim_top(cloth):
    """The sock's end under the pants closes in on the leg, to stay inside them when the thigh moves."""
    knee, hip = J["leftLowerLeg"], J["leftUpperLeg"]
    d = unit(hip - knee)
    along = (cloth.x - knee) @ d
    axis = knee + along[:, None] * d
    cloth.x = axis + (cloth.x - axis) * (1 - 0.45 * step(along, 0.06, 0.14))[:, None]
