"""Surfaces for the hard gear (skate, stick, puck): splines, sheets, one body of many pieces, its UVs, and textures painted by place.

A texture here is a function of where a texel lies on the gear: `Body.raster` gives for every texel the piece, the piece's own
coordinates (a, b), the point in the part's frame, and how many meters one texel is. Heights in meters become the normal map.
"""
import os

import bmesh
import bpy
import numpy as np

import tools

FINE = 1  # Texels are painted this many times finer and then averaged: 2 for small textures with hard lines.


# ---- curves -------------------------------------------------------------------------------------------------------------------
def basis(n, t, closed=False):
    """Weights (len(t), n) of a cubic spline through n evenly numbered points, at the places t (0 to n-1, or 0 to n around)."""
    t = np.atleast_1d(np.asarray(t, float))
    eye = np.eye(n)
    if closed:
        A = 4 * eye + np.roll(eye, 1, 0) + np.roll(eye, -1, 0)
        R = 6 * (np.roll(eye, 1, 0) - 2 * eye + np.roll(eye, -1, 0))
        t = t % n
        i = np.minimum(np.floor(t).astype(int), n - 1)
        j = (i + 1) % n
    else:
        A, R = eye.copy(), np.zeros((n, n))
        for k in range(1, n - 1):
            A[k, k - 1 : k + 2] = 1, 4, 1
            R[k, k - 1 : k + 2] = 6, -12, 6
        i = np.clip(np.floor(t).astype(int), 0, n - 2)
        j = i + 1
    M = np.linalg.solve(A, R)
    x = (t - i)[:, None]
    y = 1 - x
    return y * eye[i] + x * eye[j] + ((y**3 - y) * M[i] + (x**3 - x) * M[j]) / 6


def curve(points, t, closed=False):
    points = np.asarray(points, float)
    return basis(len(points), t, closed) @ points


def even(points, n, closed=False, dense=600):
    """n places on the spline at even distances."""
    p = np.asarray(points, float)
    t = np.linspace(0, len(p) if closed else len(p) - 1, dense)
    q = curve(p, t, closed)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))]
    return np.interp(np.linspace(0, s[-1], n), s, t)


def step(x, lo, hi):
    x = np.clip((np.asarray(x, float) - lo) / (hi - lo), 0, 1)
    return x * x * (3 - 2 * x)


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def near(points, x, y):
    """Distance to a polyline in the plane, and how far along it, for arrays x and y."""
    p = np.asarray(points, float)
    best, along, run = np.full(np.shape(x), 1e9), np.zeros(np.shape(x)), 0.0
    for a, b in zip(p[:-1], p[1:]):
        d = b - a
        n = np.hypot(*d)
        t = np.clip(((x - a[0]) * d[0] + (y - a[1]) * d[1]) / n**2, 0, 1)
        e = np.hypot(x - a[0] - t * d[0], y - a[1] - t * d[1])
        hit = e < best
        best, along = np.where(hit, e, best), np.where(hit, run + t * n, along)
        run += n
    return best, along


def near3(points, at):
    """The same in space: distance to a polyline and how far along it."""
    best, along, run = np.full(len(at), 1e9), np.zeros(len(at)), 0.0
    for a, b in zip(points[:-1], points[1:]):
        d = b - a
        n = np.linalg.norm(d)
        t = np.clip((at - a) @ d / n**2, 0, 1)
        e = np.linalg.norm(at - a - t[:, None] * d, axis=1)
        hit = e < best
        best, along = np.where(hit, e, best), np.where(hit, run + t * n, along)
        run += n
    return best, along


# ---- a body of pieces ---------------------------------------------------------------------------------------------------------
def sheet(at, a, b, around=False, flip=False):
    """Quads over a grid of points [len(a), len(b), 3]. around: a's end joins its start, so a has one value more than the grid has rows."""
    na, nb = at.shape[:2]
    faces, corners = [], []
    for i in range(na if around else na - 1):
        for j in range(nb - 1):
            q = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]
            q = q[::-1] if flip else q
            faces.append([(m % na) * nb + k for m, k in q])
            corners += [(a[m], b[k]) for m, k in q]
    return at.reshape(-1, 3), faces, corners


class Body:
    """Pieces gathered into one mesh. Every corner knows its piece's (a, b); every face its piece and zone."""

    def __init__(self):
        self.names, self.density, self.verts, self.faces, self.corners, self.part, self.zones, self.count = [], [], [], [], [], [], [], 0

    def add(self, name, verts, faces, corners=None, zone="own", density=1.0):
        if name not in self.names:
            self.names.append(name)
            self.density.append(density)
        self.verts.append(np.asarray(verts, float))
        self.faces += [[i + self.count for i in f] for f in faces]
        self.corners += list(corners) if corners is not None else [(0.0, 0.0)] * sum(map(len, faces))
        self.part += [self.names.index(name)] * len(faces)
        self.zones += [zone] * len(faces) if isinstance(zone, str) else list(zone)
        self.count += len(verts)

    def add_object(self, name, ob, zone, density=1.0):
        """Takes a finished object apart into this body and removes it. Its a: which way a face looks (+y, -y, else), so the seams lie between them."""
        m = ob.data
        way = [0 if p.normal.y > 0.35 else 1 if p.normal.y < -0.35 else 2 for p in m.polygons]
        self.add(name, [v.co[:] for v in m.vertices], [list(p.vertices) for p in m.polygons], [(k, 0) for k, p in zip(way, m.polygons) for _ in p.vertices], zone, density)
        bpy.data.objects.remove(ob)

    def object(self, name, angle=40):
        ob = tools.mesh(name, np.concatenate(self.verts), self.faces)
        m = ob.data
        for k, c in enumerate("ab"):  # Two single numbers: a pair on the corners would count as a UV map.
            m.attributes.new(c, "FLOAT", "CORNER").data.foreach_set("value", np.asarray(self.corners, np.float32)[:, k].copy())
        m.attributes.new("part", "INT", "FACE").data.foreach_set("value", np.asarray(self.part, np.int32))
        m.attributes.new("zone", "INT", "FACE").data.foreach_set("value", np.asarray([tools.ZONE[z] for z in self.zones], np.int32))
        tools.smooth(ob, angle)
        return ob


def take(ob, b, name, pieces, move=None):
    """The named pieces as an object of their own. move changes the points (an array in, an array out); a mirroring one turns the faces."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    part = bm.faces.layers.int["part"]
    keep = {b.names.index(n) for n in pieces}
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f[part] not in keep], context="FACES")
    if move:
        at = np.array([v.co[:] for v in bm.verts])
        for v, c in zip(bm.verts, move(at)):
            v.co = c
        a = move(np.vstack([np.zeros(3), np.eye(3)]))
        if np.linalg.det(a[1:] - a[0]) < 0:
            bmesh.ops.reverse_faces(bm, faces=bm.faces)
    m = bpy.data.meshes.new(name)
    bm.to_mesh(m)
    bm.free()
    for k in ob.data.materials:
        m.materials.append(k)
    new = bpy.data.objects.new(name, m)
    bpy.context.scene.collection.objects.link(new)
    return new


def corners(m):
    """The (a, b) of every corner."""
    ab = np.empty((2, len(m.loops)), np.float32)
    for k, c in enumerate("ab"):
        m.attributes[c].data.foreach_get("value", ab[k])
    return ab.T


def denser(ob, name):
    """A twin with four faces for each one (triangles and quads only), on a smooth surface through the same points: same UVs, zones, material and creases.

    New points on smooth edges bow out by the normals at both ends, those on creases and borders by the crease's own direction.
    """
    m = ob.data
    co, nr = np.array([v.co[:] for v in m.vertices]), np.array([c.vector[:] for c in m.corner_normals])
    uv = np.array([d.uv[:] for d in m.uv_layers["UVMap"].data])
    uses = np.zeros(len(m.edges), int)
    end = np.zeros((len(m.edges), 2, 3))
    for p in m.polygons:
        li = list(p.loop_indices)
        for k, l in enumerate(li):
            e = m.edges[m.loops[l].edge_index]
            uses[e.index] += 1
            for c in (l, li[(k + 1) % len(li)]):
                end[e.index, list(e.vertices).index(m.loops[c].vertex_index)] += nr[c]
    end = unit(end)
    hard = np.array([e.use_edge_sharp for e in m.edges]) | (uses == 1)
    mates = {}
    for e in m.edges:
        if hard[e.index]:
            for a, b in (e.vertices, e.vertices[::-1]):
                mates.setdefault(a, []).append(b)
    mids = np.zeros((len(m.edges), 3))
    for e in m.edges:
        a, b = e.vertices
        way = co[b] - co[a]
        if hard[e.index]:
            t = []
            for v in (a, b):  # A crease that simply goes on through the point bends; a corner stays a corner.
                d = unit(co[mates[v][1]] - co[mates[v][0]]) if len(mates[v]) == 2 else unit(way)
                d = d if d @ way > 0 else -d
                t.append(d if d @ unit(way) > 0.7 else unit(way))
            off = np.linalg.norm(way) / 8 * (t[0] - t[1])
        else:
            na, nb = end[e.index]
            off = ((way @ nb) * nb - (way @ na) * na) / 8
        mids[e.index] = (co[a] + co[b]) / 2 + off
    verts, faces, uvs, src = [*co, *mids], [], [], []
    for p in m.polygons:
        li = list(p.loop_indices)
        n, v = len(li), [m.loops[l].vertex_index for l in li]
        e = [len(co) + m.loops[l].edge_index for l in li]
        t = uv[li]
        h = (t + np.roll(t, -1, 0)) / 2
        if n == 4:
            c = len(verts)
            verts.append(mids[[x - len(co) for x in e]].sum(0) / 2 - co[v].sum(0) / 4)
            for k in range(4):
                faces.append([v[k], e[k], c, e[k - 1]])
                uvs += [t[k], h[k], t.mean(0), h[k - 1]]
        else:
            for k in range(3):
                faces.append([v[k], e[k], e[k - 1]])
                uvs += [t[k], h[k], h[k - 1]]
            faces.append(e)
            uvs += [*h]
        src += [p.index] * 4
    new = tools.mesh(name, verts, faces, uvs)
    zones = [a.value for a in m.attributes["zone"].data]
    new.data.attributes.new("zone", "INT", "FACE").data.foreach_set("value", [zones[i] for i in src])
    creases = {tuple(sorted((v, len(co) + e.index))) for e in m.edges if e.use_edge_sharp for v in e.vertices}
    for e in new.data.edges:
        e.use_edge_sharp = tuple(sorted(e.vertices)) in creases
    new.data.shade_smooth()
    new.data.materials.append(m.materials[0])
    return new


def cut(ob):
    """Faces with more than four corners (caps) into triangles: tangents need it."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.to_mesh(ob.data)
    bm.free()


def finish(ob):
    """Takes away what only the making needed."""
    for k in ("a", "b", "part"):
        ob.data.attributes.remove(ob.data.attributes[k])


def unwrap(ob, density, margin=0.006):
    """Seams where a piece's coordinates jump, one density, packed into 0 to 1."""
    m = ob.data
    if not m.uv_layers:
        m.uv_layers.new(name="UVMap")
    ab = corners(m)
    seen = {}
    for p in m.polygons:
        li = list(p.loop_indices)
        for k, l in enumerate(li):
            n = li[(k + 1) % len(li)]
            va, vb = m.loops[l].vertex_index, m.loops[n].vertex_index
            key, val = (min(va, vb), max(va, vb)), (ab[l], ab[n]) if va < vb else (ab[n], ab[l])
            seen.setdefault(key, []).append(val)
    for e in m.edges:
        s = seen[tuple(sorted(e.vertices))]
        if len(s) == 2:
            e.use_seam = bool(max(np.abs(s[0][0] - s[1][0]).max(), np.abs(s[0][1] - s[1][1]).max()) > 1e-4)
        else:
            e.use_seam = True
    tools.only(ob)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=0.0)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode="OBJECT")
    uv = np.empty(len(m.loops) * 2, np.float32)
    m.uv_layers[0].data.foreach_get("uv", uv)
    part = np.repeat([a.value for a in m.attributes["part"].data], [p.loop_total for p in m.polygons])
    m.uv_layers[0].data.foreach_set("uv", (uv.reshape(-1, 2) * np.asarray(density, np.float32)[part][:, None]).ravel())
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, rotate_method="AXIS_ALIGNED", scale=True, margin_method="FRACTION", margin=margin, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")


# ---- textures -----------------------------------------------------------------------------------------------------------------
class Raster:
    """What lies under every texel. Rows run upward like Blender's pixels."""

    def __init__(self, ob, size, to_local=None):
        m, n = ob.data, size * FINE
        m.calc_loop_triangles()
        loops = np.array([t.loops[:] for t in m.loop_triangles])
        poly = np.array([t.polygon_index for t in m.loop_triangles])
        vert = np.array([l.vertex_index for l in m.loops])
        co = np.array([v.co[:] for v in m.vertices])
        co = co if to_local is None else to_local(co)
        uv, ab = np.empty(len(vert) * 2, np.float32), corners(m)
        m.uv_layers[0].data.foreach_get("uv", uv)
        uv = uv.reshape(-1, 2) * n
        part = np.array([a.value for a in m.attributes["part"].data])
        zones = np.array([a.value for a in m.attributes["zone"].data])
        self.size, self.n = size, n
        self.part = np.full((n, n), -1)
        self.zone = np.zeros((n, n), int)
        self.scale = np.ones((n, n))
        self.at, self.a, self.b, self.normal = np.zeros((n, n, 3)), np.zeros((n, n)), np.zeros((n, n)), np.zeros((n, n, 3))
        for l, p in zip(loops, poly):
            q, c = uv[l], co[vert[l]]
            e, f = q[1] - q[0], q[2] - q[0]
            area = e[0] * f[1] - e[1] * f[0]
            if abs(area) < 1e-9:
                continue
            lo, hi = np.maximum(np.floor(q.min(0)).astype(int), 0), np.minimum(np.ceil(q.max(0)).astype(int) + 1, n)
            x, y = np.meshgrid(np.arange(lo[0], hi[0]) + 0.5 - q[0, 0], np.arange(lo[1], hi[1]) + 0.5 - q[0, 1])
            s, t = (x * f[1] - y * f[0]) / area, (y * e[0] - x * e[1]) / area
            k = (s >= -0.001) & (t >= -0.001) & (s + t <= 1.001)
            if not k.any():
                continue
            w = np.stack([1 - s - t, s, t], -1)[k]
            iy, ix = np.nonzero(k)
            iy, ix = iy + lo[1], ix + lo[0]
            cr = np.cross(c[1] - c[0], c[2] - c[0])
            self.part[iy, ix], self.zone[iy, ix] = part[p], zones[p]
            self.scale[iy, ix] = np.sqrt(np.linalg.norm(cr) / abs(area))
            self.at[iy, ix], self.normal[iy, ix] = w @ c, cr / max(np.linalg.norm(cr), 1e-15)
            self.a[iy, ix], self.b[iy, ix] = (w @ ab[l]).T
        self.on = self.part >= 0
        for p in range(self.part.max() + 1):  # Slivers have no size worth trusting.
            m = self.part == p
            if m.any():
                usual = np.median(self.scale[m])
                self.scale[m] = np.clip(self.scale[m], usual / 1.6, usual * 1.6)

    def grow(self, im, texels=8):
        """Carries the islands' edges outward, so that no gutter shows when the picture is made smaller."""
        im, on = im.copy(), self.on.copy()
        flat = im.ndim == 2
        im = im[..., None] if flat else im
        for _ in range(texels * FINE):
            total, count = np.zeros_like(im), np.zeros(on.shape)
            for ax, d in ((0, 1), (0, -1), (1, 1), (1, -1)):
                o = np.roll(on, d, ax)
                total += np.roll(im, d, ax) * o[..., None]
                count += o
            new = ~on & (count > 0)
            im[new] = (total / np.maximum(count, 1)[..., None])[new]
            on |= new
        return im[..., 0] if flat else im

    def small(self, im):
        n = self.size
        return im.reshape(n, FINE, n, FINE, *im.shape[2:]).mean((1, 3))

    def bumps(self, height):
        """Heights in meters to a tangent space normal map, green up."""
        h = self.grow(height)
        s = np.maximum(self.grow(self.scale), 1e-6)
        gy, gx = np.gradient(h)
        v = np.stack([-gx / s, -gy / s, np.ones_like(h)], -1)
        v[np.abs(v) > 3] = np.sign(v[np.abs(v) > 3]) * 3
        return unit(self.small(unit(v))) * 0.5 + 0.5


def blur(im, r):
    """A soft box blur, three times over: near a gaussian."""
    for _ in range(3):
        for ax in (0, 1):
            c = np.cumsum(np.concatenate([np.take(im, range(-r - 1, 0), ax), im, np.take(im, range(r), ax)], ax), ax)
            n = im.shape[ax]
            im = (np.take(c, range(2 * r + 1, 2 * r + 1 + n), ax) - np.take(c, range(n), ax)) / (2 * r + 1)
    return im


def noise(at, scale, seed=0, octaves=3):
    """Soft value noise in space, about -1 to 1. scale: meters of the largest blot."""
    rng = np.random.default_rng(seed)
    total, amp, out = 0.0, 1.0, np.zeros(at.shape[:-1], np.float32)
    for o in range(octaves):
        cells = (rng.random((32, 32, 32)) * 2 - 1).astype(np.float32)
        p = (at / scale * 2**o + rng.random(3) * 32).astype(np.float32)
        i = np.floor(p).astype(np.int32)
        f = p - i
        f = f * f * (3 - 2 * f)
        lo, hi = i % 32, (i + 1) % 32
        x, y, z = f[..., 0], f[..., 1], f[..., 2]
        pick = lambda a, b, c: cells[(hi if a else lo)[..., 0], (hi if b else lo)[..., 1], (hi if c else lo)[..., 2]]
        mix = lambda a, b, t: a + (b - a) * t
        edge = lambda a, b: mix(pick(a, b, 0), pick(a, b, 1), z)
        out += amp * mix(mix(edge(0, 0), edge(0, 1), y), mix(edge(1, 0), edge(1, 1), y), x)
        total += amp
        amp *= 0.5
    return out / total * 1.8


def picture(path, im):
    """Values 0 to 1, grey or color, as they shall stand in the file."""
    im = np.clip(im, 0, 1)
    im = np.repeat(im[..., None], 3, 2) if im.ndim == 2 else im
    n = im.shape[0]
    p = bpy.data.images.new(os.path.basename(path), n, n, alpha=False)
    p.colorspace_settings.name = "Non-Color"
    p.pixels.foreach_set(np.concatenate([im, np.ones((n, n, 1))], 2).astype(np.float32).ravel())
    p.filepath_raw, p.file_format = path, "PNG"
    p.save()
    bpy.data.images.remove(p)
    return path


def read(path):
    p = bpy.data.images.load(path)
    p.colorspace_settings.name = "Non-Color"
    im = np.empty(len(p.pixels), np.float32)
    p.pixels.foreach_get(im)
    im = im.reshape(p.size[1], p.size[0], 4)
    bpy.data.images.remove(p)
    return im
