"""Form for the cartoon style: lofts between a few drawn sections, pieces put together to objects, one sheet of UVs for all gear.

Everything is made of closed pieces with welded points, so the ink line (the shape a little larger, seen from inside) never tears.
A piece keeps for every corner where it lies on its own flat pattern, in meters; pack() lays the patterns out on the sheet.
"""
import bpy
import numpy as np

import tools as T
from rig import rig

R = rig()
J = {k: np.array(v) for k, v in R["joints"].items()}
FRAME = {k: {n: np.array(v) for n, v in f.items()} for k, f in R["frames"].items()}


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def ease(a, b, x):
    """0 at a, 1 at b, smooth between. Also downhill."""
    k = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return k * k * (3 - 2 * k)


def bump(x, at, width):
    return np.exp(-(((np.asarray(x, float) - at) / width) ** 2))


def spline(points, t):
    """A smooth curve through the points (rows), at places t from 0 to n-1. Monotone enough not to swing over."""
    p = np.asarray(points, float)
    flat = p.ndim == 1
    p = p[:, None] if flat else p
    d = np.diff(p, axis=0)
    m = np.empty_like(p)
    m[0], m[-1] = d[0], d[-1]
    m[1:-1] = (d[:-1] + d[1:]) / 2
    t = np.clip(np.asarray(t, float), 0, len(p) - 1)
    i = np.minimum(t.astype(int), len(p) - 2)
    x = (t - i)[:, None]
    out = (2 * x**3 - 3 * x**2 + 1) * p[i] + (x**3 - 2 * x**2 + x) * m[i] + (3 * x**2 - 2 * x**3) * p[i + 1] + (x**3 - x**2) * m[i + 1]
    return out[:, 0] if flat else out


def oval(n, a, b, p=2.0, start=0.0):
    """n points around, evenly spaced: |x/a|^p + |y/b|^p = 1. The first is at the angle start (turns) from +x toward +y."""
    w = np.linspace(0, 2 * np.pi, 361)
    c, s = np.cos(w), np.sin(w)
    x, y = a * np.sign(c) * np.abs(c) ** (2 / p), b * np.sign(s) * np.abs(s) ** (2 / p)
    run = np.r_[0, np.cumsum(np.hypot(np.diff(x), np.diff(y)))]
    at = ((np.arange(n) / n + start) % 1) * run[-1]
    return np.stack([np.interp(at, run, x), np.interp(at, run, y)], 1)


def loft(stations, rows, cols, start=0.0):
    """stations: (middle, x axis, y axis, half width, half height, squareness). rows: a number, or places between 0 and the last station.
    Returns points (rows, cols, 3)."""
    n = len(stations)
    t = np.linspace(0, n - 1, rows) if np.isscalar(rows) else np.asarray(rows, float)
    get = lambda k: spline(np.array([np.atleast_1d(np.asarray(s[k], float)) for s in stations]), t)
    at, x, y = get(0), unit(get(1)), get(2)
    y = unit(y - (y * x).sum(1, keepdims=True) * x)
    a, b, p = get(3)[:, 0], get(4)[:, 0], get(5)[:, 0]
    out = []
    for i in range(len(t)):
        o = oval(cols, a[i], b[i], p[i], start)
        out.append(at[i] + o[:, :1] * x[i] + o[:, 1:] * y[i])
    return np.array(out)


def dome(ring, way, deep, n=3):
    """Rows that close a ring like a soft end, without the ring itself; the last is almost a point."""
    ring = np.asarray(ring)
    mid = ring.mean(0)
    w = np.linspace(0, np.pi / 2, n + 1)[1:]
    return np.array([mid + (ring - mid) * max(np.cos(k), 0.03) + np.asarray(way) * deep * np.sin(k) for k in w])


def tube(stations, rows, cols, ends=(0.0, 0.0), start=0.0, caps=3):
    """A loft closed at both ends with domes of the given depth; None leaves the end open."""
    g = loft(stations, rows, cols, start)
    parts = [g]
    if ends[0] is not None:
        parts.insert(0, dome(g[0], unit(g[0].mean(0) - g[1].mean(0)), ends[0], caps)[::-1])
    if ends[1] is not None:
        parts.append(dome(g[-1], unit(g[-1].mean(0) - g[-2].mean(0)), ends[1], caps))
    return np.concatenate(parts)


def along(path, a, b, p=2.0, up=(0, 0, 1), turn=0.0):
    """Stations along a path, sections square to it. a, b, p: one number or one for each point."""
    path = np.asarray(path, float)
    n = len(path)
    d = unit(np.gradient(path, axis=0))
    up = np.broadcast_to(np.asarray(up, float), (n, 3))
    x = unit(np.cross(up, d))
    y = np.cross(d, x)
    c, s = np.cos(turn), np.sin(turn)
    a, b, p = [np.broadcast_to(np.asarray(v, float), (n,)) for v in (a, b, p)]
    return [(path[i], c * x[i] + s * y[i], c * y[i] - s * x[i], a[i], b[i], p[i]) for i in range(n)]


def wheel(path, r, sides):
    """A closed ring of a round bar (a frame)."""
    path = np.asarray(path, float)
    d = unit(np.roll(path, -1, 0) - np.roll(path, 1, 0))
    mid = path.mean(0)
    x = unit(path - mid)
    x = unit(x - (x * d).sum(1, keepdims=True) * d)
    y = np.cross(d, x)
    w = np.arange(sides) / sides * 2 * np.pi
    return path[:, None] + r * (np.cos(w)[None, :, None] * x[:, None] + np.sin(w)[None, :, None] * y[:, None])


def band(ring, way, out, high, turn=0.05):
    """A ribbed edge as a full roll: rows out from the ring, down over the band and in behind it."""
    mid = ring.mean(0)
    o = ring - mid
    o = unit(o - np.multiply.outer(o @ way, way))
    steps = [(0.55, 0.03), (1.0, 0.22), (1.0, 0.78), (0.6, 0.97), (-0.4, 1.0), (-1.6, 0.7), (-1.9, -turn / high)]
    return np.array([ring + o * out * a + way * high * b for a, b in steps])


def place(frame, x, y, z):
    """From numbers in a frame (at, and three axes) to the room."""
    at, X, Y, Z = frame
    x, y, z = np.broadcast_arrays(*[np.asarray(v, float) for v in (x, y, z)])
    return at + x[..., None] * X + y[..., None] * Y + z[..., None] * Z


class Thing:
    """One object while it is made."""

    pieces = ["none"]

    def __init__(self, name):
        self.name, self.co, self.faces, self.uv, self.zones, self.piece, self.island, self.weights = name, [], [], [], [], [], [], []
        self.count, self.islands, self.density = 0, 0, {}

    def add(self, co, faces, uv, zones, weights, piece="plain", density=1.0, outward=True):
        """co (n, 3); faces: lists of 3 or 4; uv: for each face its corners on the pattern, meters; zones: one or one a face;
        weights: {bone: number or one for each point}. The face's way round is put right so that closed pieces look out."""
        co = np.asarray(co, float)
        faces, uv = [list(map(int, f)) for f in faces], [np.asarray(u, float) for u in uv]
        if outward:
            mid = co.mean(0)
            volume = sum(np.dot(co[f[0]] - mid, np.cross(co[f[i]] - mid, co[f[i + 1]] - mid)) for f in faces for i in range(1, len(f) - 1))
            if volume < 0:
                faces, uv = [f[::-1] for f in faces], [u[::-1] for u in uv]
        if piece not in Thing.pieces:
            Thing.pieces.append(piece)
        zones = [zones] * len(faces) if isinstance(zones, str) else list(zones)
        self.co.append(co)
        self.faces += [[i + self.count for i in f] for f in faces]
        self.uv += uv
        self.zones += zones
        self.piece += [Thing.pieces.index(piece)] * len(faces)
        self.island += [self.islands] * len(faces)
        self.density[self.islands] = density
        self.islands += 1
        full = {k: np.broadcast_to(np.asarray(w, float), (len(co),)) for k, w in weights.items()}
        self.weights.append(full)
        self.count += len(co)
        return self

    def grid(self, g, zones, weights, piece="plain", density=1.0, closed=True, poles=(True, True), cut=None, wide=None, outward=True, disc=False):
        """Rows and columns of points. zones: a name, or a function (row, column) to a name. poles: whether the first and last rows shrink to
        a point. disc: the pattern is a round one about the first row, without a seam. cut: rows where the pattern is cut, so that long things fit on the sheet. weights may be a function of the points."""
        g = np.asarray(g, float)
        rows, cols = g.shape[:2]
        co = g.reshape(-1, 3)
        extra = []
        for on, row in zip(poles, (0, rows - 1)):
            extra.append(len(co) + len([e for e in extra if e is not None]) if on else None)
        co = np.vstack([co] + [g[row].mean(0)[None] for on, row in zip(poles, (0, rows - 1)) if on])
        girth = np.linalg.norm((np.roll(g, -1, 1) if closed else g[:, 1:]) - (g if closed else g[:, :-1]), axis=2)
        wide = wide or float(np.quantile(girth.sum(1), 0.8))
        share = girth.mean(0) / girth.mean(0).sum()
        u = np.r_[0, np.cumsum(share)] * wide
        v = np.r_[0, np.cumsum(np.linalg.norm(np.diff(g, axis=0), axis=2).mean(1))]
        cuts = [0, *(cut or []), rows - 1]
        w = weights(co) if callable(weights) else weights
        name = zones if callable(zones) else (lambda i, j: zones)
        faces, uv, zs, isl = [], [], [], []
        for k, (r0, r1) in enumerate(zip(cuts[:-1], cuts[1:])):
            for i in range(r0, r1):
                for j in range(cols if closed else cols - 1):
                    q = (j + 1) % cols
                    faces.append([i * cols + j, i * cols + q, (i + 1) * cols + q, (i + 1) * cols + j])
                    uv.append([[u[j], v[i]], [u[j + 1], v[i]], [u[j + 1], v[i + 1]], [u[j], v[i + 1]]])
                    zs.append(name(i, j))
                    isl.append(k)
            for e, row, step, at in ((extra[0], 0, -1, 0), (extra[1], rows - 1, 1, len(cuts) - 2)):
                if e is None or at != k:
                    continue
                reach = np.linalg.norm(g[row] - g[row].mean(0), axis=1).mean()
                for j in range(cols):
                    q = (j + 1) % cols
                    f = [row * cols + j, row * cols + q, e]
                    t = [[u[j], v[row]], [u[j + 1], v[row]], [(u[j] + u[j + 1]) / 2, v[row] + step * reach]]
                    faces.append(f if step > 0 else f[::-1])
                    uv.append(t if step > 0 else t[::-1])
                    zs.append(name(max(row - (step > 0), 0), j))
                    isl.append(k)
        if disc:
            way = np.arange(cols + 1) / cols * 2 * np.pi
            spot = lambda f, i: [0, 0] if i >= rows * cols else [(v[i // cols] + reach0) * np.cos(way[i % cols]), (v[i // cols] + reach0) * np.sin(way[i % cols])]
            reach0 = np.linalg.norm(g[0] - g[0].mean(0), axis=1).mean()
            uv = [[spot(f, i) for i in f] for f in faces]
        first = self.islands
        self.add(co, faces, uv, zs, w, piece, density, outward)
        n = len(faces)
        self.island[-n:] = [first + k for k in isl]
        for k in range(len(cuts) - 1):
            self.density[first + k] = density
        self.islands = first + len(cuts) - 1
        return self

    def scaled(self, at, k):
        """Larger or smaller around a point."""
        self.co = [at + (c - at) * k for c in self.co]
        return self

    def mirrored(self, name, axis=0, at=0.0):
        """The same thing the other way round, on the same place of the sheet. Across the body it takes the other side's bones."""
        o = Thing(name)
        turn, shift = np.ones(3), np.zeros(3)
        turn[axis], shift[axis] = -1, 2 * at
        o.co = [c * turn + shift for c in self.co]
        o.faces, o.uv = [f[::-1] for f in self.faces], [u[::-1] for u in self.uv]
        o.zones, o.piece, o.island, o.count, o.islands = list(self.zones), list(self.piece), list(self.island), self.count, self.islands
        o.weights = [{(other(k) if axis == 0 else k): w for k, w in d.items()} for d in self.weights]
        return o

    def build(self):
        co = np.vstack(self.co)
        ob = T.mesh(self.name, co, self.faces, np.concatenate(self.uv))
        m = ob.data
        m.attributes.new("zone", "INT", "FACE").data.foreach_set("value", [T.ZONE[z] for z in self.zones])
        m.attributes.new("piece", "INT", "FACE").data.foreach_set("value", self.piece)
        names = sorted({k for w in self.weights for k in w})
        T.weigh(ob, {k: np.concatenate([w.get(k, np.zeros(len(c))) for w, c in zip(self.weights, self.co)]) for k in names})
        T.smooth(ob)
        return ob


def other(bone):
    if bone.startswith("hem"):
        return bone.replace("Left", "*").replace("Right", "Left").replace("*", "Right")
    return "right" + bone[4:] if bone.startswith("left") else "left" + bone[5:] if bone.startswith("right") else bone


def pack(things, gutter=6, size=1024):
    """Lays all islands of all things on one square, all at the same scale times their density. Fills in uv from 0 to 1. Returns texels a meter."""
    boxes = []
    for t in things:
        uv, isl = t.uv, np.array(t.island)
        for k in range(t.islands):
            faces = np.nonzero(isl == k)[0]
            if not len(faces):
                continue
            c = np.concatenate([uv[f] for f in faces])
            lo, hi = c.min(0), c.max(0)
            boxes.append([t, faces, lo, hi - lo, t.density[k]])
        t.flat = [np.array(u) for u in uv]
    pad = gutter / size

    def lay(scale):
        order = sorted(range(len(boxes)), key=lambda i: -max(boxes[i][3]) * boxes[i][4])
        n = 512  # the skyline, in steps
        sky = np.zeros(n)
        out = {}
        for i in order:
            w, h = boxes[i][3] * boxes[i][4] * scale + pad
            best = None
            for turned, (a, b) in enumerate(((w, h), (h, w))):
                k = int(np.ceil(a * n))
                if k > n:
                    continue
                tops = np.lib.stride_tricks.sliding_window_view(sky, k).max(1)
                x = int(np.argmin(tops))
                top = tops[x] + b
                if top <= 1 and (best is None or top < best[0]):
                    best = (top, x, k, turned, b)
            if best is None:
                return None
            top, x, k, turned, b = best
            sky[x : x + k] = top
            out[i] = (x / n + pad / 2, top - b + pad / 2, turned)
        return out

    lo, hi = 0.05, 4.0
    for _ in range(18):
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if lay(mid) else (lo, mid)
    for i, (x, y, turned) in lay(lo).items():
        t, faces, at, wh, dens = boxes[i]
        for f in faces:
            q = (t.uv[f] - at) * dens * lo
            if turned:
                q = np.stack([wh[1] * dens * lo - q[:, 1], q[:, 0]], 1)
            t.uv[f] = q + [x, y]
    return lo * size


def raster(ob, size, values):
    """For every texel of the object's UVs: which face, and the corner values mixed. values: {name: (corners, k)}. Returns face (-1: none), {name: map}."""
    m = ob.data
    m.calc_loop_triangles()
    n = len(m.loop_triangles)
    loops, poly = np.empty(n * 3, int), np.empty(n, int)
    m.loop_triangles.foreach_get("loops", loops)
    m.loop_triangles.foreach_get("polygon_index", poly)
    uv = np.empty(len(m.loops) * 2)
    m.uv_layers[0].data.foreach_get("uv", uv)
    uv, loops = uv.reshape(-1, 2) * size - 0.5, loops.reshape(-1, 3)
    face = np.full((size, size), -1)
    out = {k: np.zeros((size, size, v.shape[1])) for k, v in values.items()}
    for grow in (2.5, 0.0):  # first a little over the edge, so that gutters are filled, then exactly
        for t, p in zip(loops, poly):
            a, b, c = uv[t]
            area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
            if abs(area) < 1e-9:
                continue
            lo = np.maximum(np.floor(np.min([a, b, c], 0) - grow).astype(int), 0)
            hi = np.minimum(np.ceil(np.max([a, b, c], 0) + grow).astype(int) + 1, size)
            if (hi <= lo).any():
                continue
            x, y = np.meshgrid(np.arange(lo[0], hi[0]), np.arange(lo[1], hi[1]))
            wb = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / area
            wc = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area
            wa = 1 - wb - wc
            longest = max(np.hypot(*(b - a)), np.hypot(*(c - b)), np.hypot(*(a - c)))
            slack = grow * longest / abs(area) + 1e-6
            on = (wa >= -slack) & (wb >= -slack) & (wc >= -slack)
            if grow:
                on &= face[y, x] < 0
            if not on.any():
                continue
            yy, xx = y[on], x[on]
            face[yy, xx] = p
            for k, v in values.items():
                out[k][yy, xx] = wa[on][:, None] * v[t[0]] + wb[on][:, None] * v[t[1]] + wc[on][:, None] * v[t[2]]
    return face, out


def corners(ob):
    """Place and normal of every corner."""
    m = ob.data
    v = np.array([x.co[:] for x in m.vertices])
    n = np.array([x.normal[:] for x in m.vertices])
    i = np.empty(len(m.loops), int)
    m.loops.foreach_get("vertex_index", i)
    return v[i], n[i], i


def write(path, a):
    """An array (rows from the bottom, 0 to 1) as a picture."""
    h, w = a.shape[:2]
    px = np.ones((h, w, 4), np.float32)
    px[..., : 3] = a if a.ndim == 3 else a[..., None]
    im = bpy.data.images.new("out", w, h)
    im.colorspace_settings.name = "Non-Color"
    im.pixels.foreach_set(np.clip(px, 0, 1).ravel())
    im.filepath_raw, im.file_format = path, "PNG"
    im.save()
    bpy.data.images.remove(im)


def read(path):
    im = bpy.data.images.load(path, check_existing=False)
    im.colorspace_settings.name = "Non-Color"
    w, h = im.size
    px = np.empty(w * h * 4, np.float32)
    im.pixels.foreach_get(px)
    bpy.data.images.remove(im)
    return px.reshape(h, w, 4)[..., :3].astype(float)


def normals(height, texel):
    """Heights in meters to a normal map, green up. texel: meters a texel, a number or a map."""
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / (2 * texel)
    dy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) / (2 * texel)
    n = unit(np.stack([-dx, -dy, np.ones_like(dx)], -1))
    return n * 0.5 + 0.5
