"""Surfaces for the goalie's gear, drawn for each texel from its place on the object: heights in meters, greys, roughness, metal.

raster() finds which texel lies where; goalie_draw.py draws; write() turns heights into the normal map and saves the three textures.
"""
import bpy
import numpy as np

F = np.float32


def raster(ob, size, pad=5):
    """For every texel of the object's map: own and world place, q, normal, the map's two directions in the world, piece, island."""
    m = ob.data
    m.calc_loop_triangles()
    nt = len(m.loop_triangles)

    def read(items, key, width, kind=F):
        a = np.empty(len(items) * width, kind)
        items.foreach_get(key, a)
        return a.reshape(-1, width) if width > 1 else a

    tri = read(m.loop_triangles, "vertices", 3, np.int32)
    loops = read(m.loop_triangles, "loops", 3, np.int32)
    poly = read(m.loop_triangles, "polygon_index", 1, np.int32)
    uv = read(m.uv_layers["UVMap"].data, "uv", 2)[loops] * size
    co = read(m.vertices, "co", 3)[tri]
    own = read(m.attributes["own"].data, "vector", 3)[tri]
    q = read(m.attributes["q"].data, "vector", 3)[tri]
    nor = read(m.corner_normals, "vector", 3)[loops]
    piece = read(m.attributes["piece"].data, "value", 1, np.int32)[poly]
    island = read(m.attributes["island"].data, "value", 1, np.int32)[poly]
    best = np.full((size, size), -np.inf, F)
    which = np.full((size, size), -1, np.int32)
    share = np.zeros((size, size, 2), F)
    for i in range(nt):
        t = uv[i].astype(float)
        area = (t[1, 0] - t[0, 0]) * (t[2, 1] - t[0, 1]) - (t[1, 1] - t[0, 1]) * (t[2, 0] - t[0, 0])
        if abs(area) < 1e-9:
            continue
        x0, y0 = np.maximum(np.floor(t.min(0)).astype(int) - pad, 0)
        x1, y1 = np.minimum(np.ceil(t.max(0)).astype(int) + pad, size)
        x, y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
        b1 = ((x - t[0, 0]) * (t[2, 1] - t[0, 1]) - (y - t[0, 1]) * (t[2, 0] - t[0, 0])) / area
        b2 = ((t[1, 0] - t[0, 0]) * (y - t[0, 1]) - (t[1, 1] - t[0, 1]) * (x - t[0, 0])) / area
        b0 = 1 - b1 - b2
        # Distance in texels to the nearest side: outside texels up to `pad` away are the gutter.
        e = [abs(area) / max(np.hypot(*(t[(k + 1) % 3] - t[(k + 2) % 3])), 1e-9) for k in range(3)]
        d = np.minimum(np.minimum(b0 * e[0], b1 * e[1]), b2 * e[2])
        d = np.minimum(d, 0)
        old = best[y0:y1, x0:x1]
        win = (d > -pad) & (d > old)
        old[win] = d[win]
        which[y0:y1, x0:x1][win] = i
        share[y0:y1, x0:x1][win] = np.stack([b1[win], b2[win]], -1)
    at = np.nonzero(which.ravel() >= 0)[0]
    w = which.ravel()[at]
    s = share.reshape(-1, 2)[at]
    # In the gutter the drawing runs on from the edge, but not far.
    s = np.clip(s, -0.5, 1.5)

    def spread(a):
        return a[w, 0] + s[:, :1] * (a[w, 1] - a[w, 0]) + s[:, 1:] * (a[w, 2] - a[w, 0])

    # How the place moves with the map: meters for one texel to the right and one up.
    e1, e2 = co[:, 1] - co[:, 0], co[:, 2] - co[:, 0]
    u1, u2 = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    det = u1[:, 0] * u2[:, 1] - u1[:, 1] * u2[:, 0]
    det = np.where(np.abs(det) < 1e-9, 1e-9, det)[:, None]
    right = (e1 * u2[:, 1:] - e2 * u1[:, 1:]) / det
    up = (e2 * u1[:, :1] - e1 * u2[:, :1]) / det
    n = spread(nor)
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
    return {"at": at, "own": spread(own), "q": spread(q), "normal": n, "right": right[w], "up": up[w], "piece": piece[w], "island": island[w], "size": size, "name": ob.name}


def hashed(i, j, k, seed):
    h = (i.astype(np.uint32) * np.uint32(374761393)) ^ (j.astype(np.uint32) * np.uint32(668265263)) ^ (k.astype(np.uint32) * np.uint32(2147483647)) ^ np.uint32(seed * 7919 + 13)
    h = (h ^ (h >> np.uint32(13))) * np.uint32(1274126177)
    return ((h ^ (h >> np.uint32(16))) & np.uint32(0xFFFFFF)).astype(F) / F(0xFFFFFF)


def noise(p, cell, seed=0):
    """Smooth noise from 0 to 1 with spots of about `cell` meters."""
    x = p / F(cell) + F(1000)
    i = np.floor(x)
    f = (x - i).astype(F)
    f = f * f * (3 - 2 * f)
    i = i.astype(np.int32)
    out = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1):
                k = (f[:, 0] if a else 1 - f[:, 0]) * (f[:, 1] if b else 1 - f[:, 1]) * (f[:, 2] if c else 1 - f[:, 2])
                out = out + k * hashed(i[:, 0] + a, i[:, 1] + b, i[:, 2] + c, seed)
    return out


def normals(r, height, target=None):
    """The tangent-space normal (OpenGL) from heights in meters, and from a better normal of the plain form where there is one."""
    size, at = r["size"], r["at"]
    pic = np.zeros(size * size, F)
    isl = np.zeros(size * size, np.int32)
    pic[at], isl[at] = height, r["island"]

    def slope(step):
        a, b = np.minimum(at + step, size * size - 1), np.maximum(at - step, 0)
        ha, hb = np.where(isl[a] == r["island"], pic[a], height), np.where(isl[b] == r["island"], pic[b], height)
        n = (isl[a] == r["island"]).astype(F) + (isl[b] == r["island"])
        return (ha - hb) / np.maximum(n, 1)

    hu, hv = slope(1), slope(size)
    a, b = r["right"], r["up"]
    aa, bb, ab = (a * a).sum(1), (b * b).sum(1), (a * b).sum(1)
    det = np.maximum(aa * bb - ab * ab, 1e-18)
    lean = (a * ((bb * hu - ab * hv) / det)[:, None]) + (b * ((aa * hv - ab * hu) / det)[:, None])
    n = r["normal"]
    base = n if target is None else target
    lean -= n * (lean * n).sum(1, keepdims=True)
    new = base - lean
    t = a - n * (a * n).sum(1, keepdims=True)
    t /= np.maximum(np.linalg.norm(t, axis=1, keepdims=True), 1e-12)
    bi = np.cross(n, t)
    bi *= np.where((bi * b).sum(1, keepdims=True) < 0, -1, 1)
    out = np.stack([(new * t).sum(1), (new * bi).sum(1), np.maximum((new * n).sum(1), 0.05)], 1)
    return out / np.linalg.norm(out, axis=1, keepdims=True)


class Sheet:
    """The three textures while they fill up."""

    def __init__(self, size):
        self.size = size
        self.color = np.full((size * size, 3), 0.9, F)
        self.normal = np.tile(np.array([0, 0, 1], F), (size * size, 1))
        self.orm = np.tile(np.array([1, 0.5, 0], F), (size * size, 1))

    def fill(self, r, color, normal, ao, rough, metal):
        at = r["at"]
        self.color[at], self.normal[at] = color, normal
        self.orm[at] = np.stack([ao, rough, metal], 1)

    def save(self, base):
        for kind, a in (("color", self.color), ("normal", self.normal * 0.5 + 0.5), ("orm", self.orm)):
            im = bpy.data.images.new("out", self.size, self.size, alpha=False)
            im.colorspace_settings.name = "sRGB" if kind == "color" else "Non-Color"
            px = np.ones((self.size * self.size, 4), F)
            px[:, :3] = np.clip(a, 0, 1)
            im.pixels.foreach_set(px.ravel())
            im.filepath_raw, im.file_format = f"{base}_{kind}.png", "PNG"
            im.save()
            bpy.data.images.remove(im)


def load(path):
    im = bpy.data.images.load(path)
    im.colorspace_settings.name = "Non-Color"
    px = np.empty(len(im.pixels), F)
    im.pixels.foreach_get(px)
    px = px.reshape(im.size[1], im.size[0], 4)[..., 0]
    bpy.data.images.remove(im)
    return px


def sample(pic, r):
    """A smaller picture read at the texels, smoothly."""
    n, size = pic.shape[0], r["size"]
    y, x = np.divmod(r["at"], size)
    x, y = (x + 0.5) * n / size - 0.5, (y + 0.5) * n / size - 0.5
    i, j = np.clip(np.floor(x).astype(int), 0, n - 2), np.clip(np.floor(y).astype(int), 0, n - 2)
    fx, fy = np.clip(x - i, 0, 1).astype(F), np.clip(y - j, 0, 1).astype(F)
    return (pic[j, i] * (1 - fx) + pic[j, i + 1] * fx) * (1 - fy) + (pic[j + 1, i] * (1 - fx) + pic[j + 1, i + 1] * fx) * fy
