"""Form for the goalie's gear: lofts and discs with flat maps in meters, cuts along drawn lines, one mesh for each object.

Every vertex keeps two places: `co`, in the object's own frame, and `q`, the coordinates its surface is drawn in
(for a pad: across, down the face, depth). goalie_paint.py draws seams, stitches and wear from q.
"""
import bmesh
import bpy
import numpy as np

import tools as T


def ease(a, b, x):
    """0 below a, 1 above b, smooth between. Also downhill, with a > b."""
    k = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return k * k * (3 - 2 * k)


def bump(x, at, width):
    return np.exp(-(((np.asarray(x, float) - at) / width) ** 2))


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def beyond(line, x, y):
    """How far a point lies over a drawn line, which is a point on it and the direction across."""
    (px, py), n = line
    return ((x - px) * n[0] + (y - py) * n[1]) / np.hypot(*n)


def lengths(p, axis=0):
    """Running length along a row of points."""
    step = np.linalg.norm(np.diff(p, axis=axis), axis=-1)
    zero = np.zeros_like(np.take(step, [0], axis))
    return np.cumsum(np.concatenate([zero, step], axis), axis)


def curve(points, n, closed=False):
    """n points along a Catmull-Rom curve through the given ones, evenly spaced."""
    p = np.asarray(points, float)
    ext = np.vstack([p[-1], p, p[0], p[1]]) if closed else np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    k = np.linspace(0, 1, 24, endpoint=False)[:, None]
    out = [
        0.5 * (2 * b + (c - a) * k + (2 * a - 5 * b + 4 * c - d) * k**2 + (3 * b - a - 3 * c + d) * k**3)
        for a, b, c, d in zip(ext, ext[1:], ext[2:], ext[3:])
    ]
    fine = np.vstack([*out, p[:1] if closed else p[-1:]])
    run = lengths(fine)
    at = np.linspace(0, run[-1], n + 1)[:-1] if closed else np.linspace(0, run[-1], n)
    return np.stack([np.interp(at, run, fine[:, i]) for i in range(p.shape[1])], 1)


class Part:
    """One object while it is made. Pieces are numbered, so the painter knows what it draws on."""

    pieces = ["none"]

    def __init__(self, name):
        self.name = name
        self.co, self.q = [], []
        self.faces = []  # {"v": corners, "uv": [[u, v]], "zone", "piece", "island"}
        self.islands = 0

    def piece(self, name):
        if name not in Part.pieces:
            Part.pieces.append(name)
        return Part.pieces.index(name)

    def add(self, co, q=None):
        first = len(self.co)
        co = np.asarray(co, float).reshape(-1, 3)
        self.co += list(co)
        self.q += list(co if q is None else np.asarray(q, float).reshape(-1, 3))
        return first

    def island(self):
        self.islands += 1
        return self.islands

    def grid(self, co, piece, zone="black", q=None, closed=False, cuts=(0,), flip=False, dense=1.0, uv=None, open_=None):
        """Quads over rows (first index) and columns. A closed one comes round again after the last column; cuts: where its
        map is cut open. dense: texels compared with the rest. uv: a ready map in meters. open_: a test on row and column for faces left out. Returns the numbers of its vertices."""
        co = np.asarray(co, float)
        rows, cols = co.shape[:2]
        first = self.add(co, q)
        ids = first + np.arange(rows * cols).reshape(rows, cols)
        if closed:
            cuts = sorted(cuts)
            spans = [(a, b if b > a else b + cols) for a, b in zip(cuts, cuts[1:] + cuts[:1])]
        else:
            inner = [c for c in cuts if 0 < c < cols - 1]
            spans = list(zip([0, *inner], [*inner, cols - 1]))
        number = self.piece(piece)
        for a, b in spans:
            idx = np.arange(a, b + 1) % cols
            if uv is None:
                part = co[:, idx]
                u = lengths(part, 1)
                mid = (b - a) // 2
                u = u - u[:, mid : mid + 1]
                v = np.repeat(lengths(part[:, mid])[:, None], len(idx), 1)
                flat = np.stack([u, v], -1) * dense
            else:
                flat = np.asarray(uv, float)[:, a : b + 1] * dense
            isl = self.island()
            for r in range(rows - 1):
                for c in range(b - a):
                    if open_ and open_(r, a + c):
                        continue
                    f = [(r, c), (r, c + 1), (r + 1, c + 1), (r + 1, c)]
                    f = f[::-1] if flip else f
                    self.faces.append({"v": [int(ids[i, idx[j]]) for i, j in f], "uv": [flat[i, j] for i, j in f], "zone": zone, "piece": number, "island": isl, "col": a + c, "row": r})
        return ids

    def cap(self, ring, piece, zone="black", flip=False, dense=1.0):
        """A flat end over a ring of vertices."""
        ring = [int(i) for i in ring]
        p = np.array([self.co[i] for i in ring])
        _, _, ax = np.linalg.svd(p - p.mean(0))
        uv = (p - p.mean(0)) @ ax[:2].T * dense
        order = range(len(ring))[::-1] if flip else range(len(ring))
        self.faces.append({"v": [ring[i] for i in order], "uv": [uv[i] for i in order], "zone": zone, "piece": self.piece(piece), "island": self.island(), "col": -1, "row": -1})

    def tube(self, sections, piece, zone="black", q=None, cuts=(0,), caps=True, dense=1.0):
        """A closed body lofted through rings, always turned outside out."""
        s = np.asarray(sections, float)
        mid = s.mean(1, keepdims=True)
        around = np.cross(s - mid, np.roll(s, -1, 1) - mid).sum(1)
        way = np.gradient(mid[:, 0], axis=0)
        flip = float((around * way).sum()) < 0
        ids = self.grid(s, piece, zone, q, closed=True, cuts=cuts, flip=flip, dense=dense)
        if caps:
            self.cap(ids[0], piece, zone, flip=not flip, dense=dense)
            self.cap(ids[-1], piece, zone, flip=flip, dense=dense)
        return ids

    def rod(self, path, radius, piece, zone="steel", sides=6, dense=1.0, up=(0, 0, 1), flat=1.0, closed=False, caps=True):
        """A round (or with flat < 1 a flattened) bar along a path. up: the flattened direction."""
        p = np.asarray(path, float)
        way = unit(np.roll(p, -1, 0) - np.roll(p, 1, 0)) if closed else unit(np.gradient(p, axis=0))
        up = np.broadcast_to(np.asarray(up, float), p.shape)
        side = unit(np.cross(way, up))
        top = np.cross(side, way)
        a = np.arange(sides) / sides * 2 * np.pi + np.pi / sides
        r = np.broadcast_to(np.asarray(radius, float), (len(p),))[:, None, None]
        rings = p[:, None] + r * (np.cos(a)[None, :, None] * side[:, None] + flat * np.sin(a)[None, :, None] * top[:, None])
        if closed:
            rings = np.concatenate([rings, rings[:1]])
        q = np.stack([np.repeat(lengths(rings[:, 0])[:, None], sides, 1), np.repeat(a[None], len(rings), 0), np.zeros(rings.shape[:2])], -1)
        return self.tube(rings, piece, zone, q, caps=caps and not closed, dense=dense)

    def cut(self, field, test):
        """Splits the tested faces where field(q, co) passes through 0 (it grows in meters), so that a zone can end there."""
        side = {}

        def d(i):
            if i not in side:
                side[i] = float(field(np.asarray(self.q[i]), np.asarray(self.co[i])))
                if abs(side[i]) < 4e-4:
                    side[i] = 0.0
            return side[i]

        split = {}
        for f in self.faces:
            if not test(f):
                continue
            for a, b in zip(f["v"], f["v"][1:] + f["v"][:1]):
                key = (min(a, b), max(a, b))
                if d(a) * d(b) < 0 and key not in split:
                    k = d(key[0]) / (d(key[0]) - d(key[1]))
                    split[key] = (self.add(self.co[key[0]] * (1 - k) + self.co[key[1]] * k, self.q[key[0]] * (1 - k) + self.q[key[1]] * k), k)
        out = []
        for f in self.faces:
            v, uv = [], []
            for j, a in enumerate(f["v"]):
                b = f["v"][(j + 1) % len(f["v"])]
                v.append(a)
                uv.append(np.asarray(f["uv"][j], float))
                key = (min(a, b), max(a, b))
                if key in split:
                    new, k = split[key]
                    k = k if a == key[0] else 1 - k
                    v.append(new)
                    uv.append(np.asarray(f["uv"][j]) * (1 - k) + np.asarray(f["uv"][(j + 1) % len(f["v"])]) * k)
            if not test(f):
                out.append({**f, "v": v, "uv": uv})
                continue
            s = [0.0 if i in [n for n, _ in split.values()] else d(i) for i in v]
            if min(s) >= 0 or max(s) <= 0:
                out.append({**f, "v": v, "uv": uv})
                continue
            for sign in (1, -1):
                keep = [j for j in range(len(v)) if s[j] * sign >= 0]
                if len(keep) > 2:
                    out.append({**f, "v": [v[j] for j in keep], "uv": [uv[j] for j in keep]})
        self.faces = out

    def weld(self):
        """Vertices in one place become one, so that the shading runs through."""
        seen, to = {}, {}
        for i, p in enumerate(self.co):
            to[i] = seen.setdefault(tuple(np.round(p, 6)), i)
        for f in self.faces:
            f["v"] = [to[i] for i in f["v"]]

    def center(self, f):
        return np.mean([self.q[i] for i in f["v"]], 0)

    def paint(self, zone, piece, test):
        """Gives the zone to the faces of a piece that pass; the test gets the middle (in q) and the column across."""
        number = self.piece(piece)
        for f in self.faces:
            if f["piece"] == number and test(self.center(f), f["col"]):
                f["zone"] = zone

    def finish(self, origin, axes, sharp=80):
        """The object in its place. axes: the three directions of the own frame, in the figure's."""
        axes = np.asarray(axes, float)
        world = np.asarray(origin, float) + np.asarray(self.co) @ axes
        turn = np.linalg.det(axes) < 0
        faces = [{**f, "v": f["v"][::-1], "uv": f["uv"][::-1]} if turn else f for f in self.faces]
        ob = T.mesh(self.name, world, [f["v"] for f in faces], np.concatenate([np.asarray(f["uv"]) + [f["island"] * 3.0, 0] for f in faces]))
        m = ob.data
        m.attributes.new("q", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", np.asarray(self.q, np.float32).ravel())
        m.attributes.new("own", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", np.asarray(self.co, np.float32).ravel())
        m.attributes.new("zone", "INT", "FACE").data.foreach_set("value", [T.ZONE[f["zone"]] for f in faces])
        m.attributes.new("piece", "INT", "FACE").data.foreach_set("value", [f["piece"] for f in faces])
        m.attributes.new("island", "INT", "FACE").data.foreach_set("value", [f["island"] for f in faces])
        b = bmesh.new()
        b.from_mesh(m)
        bmesh.ops.triangulate(b, faces=[f for f in b.faces if len(f.verts) > 4], quad_method="BEAUTY", ngon_method="BEAUTY")
        bmesh.ops.dissolve_degenerate(b, dist=1e-5, edges=b.edges)
        bmesh.ops.delete(b, geom=[v for v in b.verts if not v.link_faces], context="VERTS")
        b.to_mesh(m)
        b.free()
        T.smooth(ob, sharp)
        return ob


def pack(obs, margin=0.0028):
    """All objects' maps into the one square, at one scale."""
    bpy.ops.object.select_all(action="DESELECT")
    # Keep every object's islands away from the others' before packing.
    for n, ob in enumerate(obs):
        layer = ob.data.uv_layers["UVMap"].data
        uv = np.empty(len(layer) * 2, np.float32)
        layer.foreach_get("uv", uv)
        uv[1::2] += n * 5
        layer.foreach_set("uv", uv)
        ob.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, rotate_method="CARDINAL", scale=True, margin_method="FRACTION", margin=margin, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")


def dense(ob, name, place=None):
    """The object with four triangles for one, rounded by its own normals. Same map, zones, drawing places.
    place(own, piece): the exact surface for own places of a piece, or None; then its shading stays that of the plain object."""
    m = ob.data
    m.calc_loop_triangles()

    def read(items, key, width, kind=np.float32):
        a = np.empty(len(items) * width, kind)
        items.foreach_get(key, a)
        return a.reshape(-1, width) if width > 1 else a

    tri, loops = read(m.loop_triangles, "vertices", 3, np.int32), read(m.loop_triangles, "loops", 3, np.int32)
    poly = read(m.loop_triangles, "polygon_index", 1, np.int32)
    co, own, q = read(m.vertices, "co", 3), read(m.attributes["own"].data, "vector", 3), read(m.attributes["q"].data, "vector", 3)
    uv, nor = read(m.uv_layers["UVMap"].data, "uv", 2)[loops], read(m.corner_normals, "vector", 3)[loops]
    face = {k: read(m.attributes[k].data, "value", 1, np.int32)[poly] for k in ("zone", "piece", "island")}
    pairs = np.sort(np.stack([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]], 1).reshape(-1, 2), 1)
    edges, back = np.unique(pairs, axis=0, return_inverse=True)
    back = back.reshape(-1, 3)
    # Each end's normal as the edge's own faces see it, so that hard edges stay straight.
    ends = np.zeros((len(edges), 2, 3))
    for k in range(3):
        for c in (k, (k + 1) % 3):
            end = (tri[:, c] != edges[back[:, k], 0]).astype(int)
            np.add.at(ends, (back[:, k], end), nor[:, c])
    size = np.linalg.norm(ends, axis=2, keepdims=True)
    ends /= np.maximum(size, 1e-9)
    p0, p1 = co[edges[:, 0]], co[edges[:, 1]]
    way = p1 - p0
    lift = ((way * ends[:, 0]).sum(1, keepdims=True) * ends[:, 0] - (way * ends[:, 1]).sum(1, keepdims=True) * ends[:, 1]) / 8
    most = 0.12 * np.linalg.norm(way, axis=1, keepdims=True)
    lift *= np.minimum(1, most / np.maximum(np.linalg.norm(lift, axis=1, keepdims=True), 1e-9))
    mid = (p0 + p1) / 2 - lift
    n = len(co)
    halves = lambda a: np.concatenate([a, (a[edges[:, 0]] + a[edges[:, 1]]) / 2])
    co2, own2, q2 = np.concatenate([co, mid]), halves(own), halves(q)
    a, b, c = tri.T
    ab, bc, ca = (back + n).T
    faces = np.stack([np.stack(f, 1) for f in ((a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca))], 1).reshape(-1, 3)

    def corners(v):
        x, y, z = v[:, 0], v[:, 1], v[:, 2]
        xy, yz, zx = (x + y) / 2, (y + z) / 2, (z + x) / 2
        return np.stack([np.stack(f, 1) for f in ((x, xy, zx), (xy, y, yz), (zx, yz, z), (xy, yz, zx))], 1).reshape(-1, v.shape[2])

    if place:
        co2 = place(co2, own2, q2)
    hd = T.mesh(name, co2, faces, corners(uv))
    h = hd.data
    for k, v in (("own", own2), ("q", q2)):
        h.attributes.new(k, "FLOAT_VECTOR", "POINT").data.foreach_set("vector", np.asarray(v, np.float32).ravel())
    for k, v in face.items():
        h.attributes.new(k, "INT", "FACE").data.foreach_set("value", np.repeat(v, 4))
    T.smooth(hd, 80)
    if place:
        v = corners(nor)
        h.normals_split_custom_set(v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-9))
    return hd
