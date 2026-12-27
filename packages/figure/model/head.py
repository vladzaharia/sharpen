"""The head and what sits on it: skin, helmet, cage, visor, strap. Writes parts/head.blend.

  blender -t 5 -b --factory-startup --disable-autoexec -P head.py -- [draft] [again]     (draft: small and quick; again: bakes anew)

Everything is built in the head's own frame (x its left, y to the back, z up along the head; origin inside the skull, 10.5 cm
under the skin of the crown) and set in place at the end. The forms are functions of space: the same function gives the
high mesh that is baked and the low mesh that is kept.
"""
import math, os, sys, time

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import rig as R
import tools as T

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
DRAFT = "draft" in ARGS
OUT = os.path.join(T.WORK, "parts", "head")
CACHE = os.path.join(OUT, "cache")
BASE = os.path.expanduser("~/hone-measure/run/figure/outside/makehuman/base.obj")  # CC0, see SOURCES.md
SIZE = 512 if DRAFT else 1024
CROWN = 0.105  # the skin's highest point in the head's frame


# ---------------------------------------------------------------- small mathematics

def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def noise(p, scale, seed=0):
    """Smooth value noise, 0 to 1, at points p (n, 3) in meters; scale is the size of a grain."""
    q = p / scale + 1000.0 + seed * 17.31
    i = np.floor(q).astype(np.int64)
    f = q - i
    f = f * f * (3 - 2 * f)
    out = np.zeros(len(p))
    for c in range(8):
        o = np.array([c & 1, c >> 1 & 1, c >> 2 & 1])
        h = ((i + o) * np.array([73856093, 19349663, 83492791])).sum(1) + seed * 7919
        h = (h ^ (h >> 13)) * 1274126177 & 0x7FFFFFFF
        h = (h ^ (h >> 16)) & 0xFFFF
        out += h / 65535 * np.prod(np.where(o, f, 1 - f), 1)
    return out


def fractal(p, scale, octaves=4, seed=0):
    return sum(noise(p, scale / 2**k, seed + k) / 2**k for k in range(octaves)) / sum(1 / 2**k for k in range(octaves))


def coords(ob):
    a = np.empty(len(ob.data.vertices) * 3, np.float32)
    ob.data.vertices.foreach_get("co", a)
    return a.reshape(-1, 3).astype(float)


def place(ob, p):
    ob.data.vertices.foreach_set("co", np.asarray(p, np.float32).ravel())
    ob.data.update()


def head_matrix():
    f = R.rig()["frames"]["head"]
    up, back = Vector(f["along"]), -Vector(f["ahead"])
    at = Vector(f["crown"]) - up * (0.015 + CROWN)
    m = Matrix((Vector((1, 0, 0)), back, up)).transposed().to_4x4()
    m.translation = at
    return m


def raster(ob, size):
    """Position and normal for each texel of the object's UV map: (size, size, 3) twice, and which texels are covered."""
    m = ob.data
    m.calc_loop_triangles()
    uv = np.array([d.uv[:] for d in m.uv_layers["UVMap"].data]) * size
    co = coords(ob)
    nor = np.array([n.vector[:] for n in m.corner_normals])
    pos, nrm, face = np.zeros((size, size, 3)), np.zeros((size, size, 3)), np.full((size, size), -1)
    for t in m.loop_triangles:
        a, b, c = uv[list(t.loops)]
        lo, hi = np.floor(np.minimum(np.minimum(a, b), c) - 1).astype(int), np.ceil(np.maximum(np.maximum(a, b), c) + 1).astype(int)
        lo, hi = np.maximum(lo, 0), np.minimum(hi, size)
        d = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(d) < 1e-9 or (hi <= lo).any():
            continue
        x, y = np.meshgrid(np.arange(lo[0], hi[0]) + 0.5, np.arange(lo[1], hi[1]) + 0.5)
        v = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / d
        w = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / d
        u = 1 - v - w
        inside = (u > -0.02) & (v > -0.02) & (w > -0.02)
        k = np.stack([u, v, w], -1)[inside]
        yy, xx = y[inside].astype(int), x[inside].astype(int)
        pos[yy, xx] = k @ co[list(t.vertices)]
        nrm[yy, xx] = k @ nor[list(t.loops)]
        face[yy, xx] = t.polygon_index
    return pos, nrm, face


def spread(im, covered, steps=8):
    """Grows the covered texels outward so that no seam shows."""
    im, covered = im.copy(), covered.copy()
    for _ in range(steps):
        total, n = np.zeros_like(im), np.zeros(covered.shape)
        for ax, by in ((0, 1), (0, -1), (1, 1), (1, -1)):
            c = np.roll(covered, by, ax)
            total += np.roll(im, by, ax) * c[..., None]
            n += c
        new = ~covered & (n > 0)
        im[new] = total[new] / n[new][:, None]
        covered |= new
    return im


def write(path, rgb, plain=False):
    size = rgb.shape[0]
    im = bpy.data.images.new("out", size, size)
    if plain:
        im.colorspace_settings.name = "Non-Color"
    px = np.ones((size, size, 4), np.float32)
    px[..., :3] = np.clip(rgb, 0, 1)
    im.pixels.foreach_set(px.ravel())
    im.filepath_raw, im.file_format = path, "PNG"
    im.save()
    bpy.data.images.remove(im)


def read(path):
    im = bpy.data.images.load(path)
    im.colorspace_settings.name = "Non-Color"
    px = np.empty(len(im.pixels), np.float32)
    im.pixels.foreach_get(px)
    px = px.reshape(im.size[1], im.size[0], 4)[..., :3].astype(float)
    bpy.data.images.remove(im)
    return px


# ---------------------------------------------------------------- the skin

def base_mesh():
    """The base's body and eyes, in the head's frame."""
    V, F, group = [], {}, None
    with open(BASE) as f:
        for line in f:
            p = line.split()
            if not p:
                continue
            if p[0] == "v":
                V.append([float(x) for x in p[1:4]])
            elif p[0] == "g":
                group = p[1]
            elif p[0] == "f" and group in ("body", "helper-l-eye", "helper-r-eye"):
                F.setdefault(group, []).append([int(x.split("/")[0]) - 1 for x in p[1:]])
    V = np.array(V)
    k = 0.225 / 2.33  # crown to chin
    P = np.stack([V[:, 0] * k * 1.05, -(V[:, 2] - 0.57) * k * 1.04, (V[:, 1] - 8.49) * k + CROWN], 1)
    return P, F


# Sculpting: where (one side; the other follows), how wide, how far. Meters. The base is nobody; this makes an ordinary adult of it.
SCULPT = [
    ((0.026, -0.094, 0.014), (0.020, 0.030, 0.010), (0, -0.0035, -0.0010)),  # brow ridge
    ((0.000, -0.094, 0.010), (0.012, 0.030, 0.010), (0, -0.0020, 0)),
    ((0.056, -0.020, -0.080), (0.022, 0.034, 0.024), (0.0065, 0.0010, -0.0035)),  # corner of the jaw
    ((0.022, -0.085, -0.116), (0.018, 0.030, 0.014), (0.0045, -0.0010, 0)),  # chin
    ((0.000, -0.095, -0.105), (0.022, 0.030, 0.014), (0, -0.0030, 0)),
    ((0.043, -0.066, -0.052), (0.016, 0.024, 0.020), (-0.0025, 0.0020, 0)),  # hollow under the cheekbone
    ((0.054, -0.060, -0.026), (0.016, 0.024, 0.010), (0.0025, -0.0015, 0)),  # cheekbone
    ((0.000, -0.104, -0.016), (0.009, 0.020, 0.016), (0, -0.0062, 0)),  # bridge of the nose
    ((0.000, -0.112, -0.038), (0.016, 0.014, 0.012), (0, -0.0025, -0.0010)),
    ((0.031, -0.082, -0.0050), (0.013, 0.020, 0.0035), (0, -0.0004, -0.0014)),  # upper lids
    ((0.016, -0.096, -0.044), (0.008, 0.016, 0.010), (0.0022, 0, 0)),  # wings of the nose
]


def sculpt(p):
    p = p.copy()
    side = np.sign(p[:, 0])
    for at, wide, move in SCULPT:
        d = (np.abs(p[:, 0]) - at[0]) / wide[0], (p[:, 1] - at[1]) / wide[1], (p[:, 2] - at[2]) / wide[2]
        w = np.exp(-(d[0] ** 2 + d[1] ** 2 + d[2] ** 2))
        p += np.stack([w * move[0] * side * np.minimum(np.abs(p[:, 0]) / 0.004, 1), w * move[1], w * move[2]], 1)
    # Lips: less full.
    mouth = np.exp(-(((p[:, 0]) / 0.030) ** 2 + ((p[:, 2] + 0.0757) / 0.013) ** 2)) * (p[:, 1] < -0.07)
    p[:, 2] += -(p[:, 2] + 0.0757) * 0.18 * mouth
    p[:, 1] += 0.0022 * mouth
    # Ears nearer to the head.
    ear = step(0.074, 0.079, np.abs(p[:, 0])) * (np.abs(p[:, 1] - 0.007) < 0.03) * (np.abs(p[:, 2] + 0.035) < 0.035)
    p[:, 0] -= side * ear * (np.abs(p[:, 0]) - 0.076) * 0.35
    # A neck that holds a helmet.
    neck = step(-0.095, -0.13, p[:, 2] + 0.25 * np.clip(-p[:, 1] - 0.02, 0, 1) * 4)
    p[:, 0] *= 1 + 0.20 * neck
    p[:, 1] = 0.03 + (p[:, 1] - 0.03) * (1 + 0.10 * neck)
    return p


def larger(faces, chosen, least):
    """Of the chosen faces, only those in connected patches of at least `least`."""
    at = {}
    for i, f in enumerate(faces):
        if chosen[i]:
            for v in f:
                at.setdefault(v, []).append(i)
    out, todo = [False] * len(faces), {i for i, c in enumerate(chosen) if c}
    while todo:
        stack, patch = [todo.pop()], []
        while stack:
            i = stack.pop()
            patch.append(i)
            for v in faces[i]:
                for j in at[v]:
                    if j in todo:
                        todo.remove(j)
                        stack.append(j)
        for i in patch:
            out[i] = len(patch) >= least
    return out


def skin_cage():
    """The visible head as a closed-looking cage of quads down to the neck, then rings of our own to inside the chest."""
    P, F = base_mesh()
    keep = [f for f in F["body"] if P[f][:, 2].mean() > -0.16 and np.abs(P[f][:, 0]).max() < 0.12]
    used = np.unique(np.concatenate(keep))
    number = {o: i for i, o in enumerate(used)}
    faces = [[number[i] for i in f] for f in keep]
    p = P[used]
    # What nobody can see from outside (mouth, sinuses) goes.
    tree = BVHTree.FromPolygons([Vector(v) for v in p], faces)
    g = (1 + 5**0.5) / 2
    ways = []
    for i in range(160):
        z = 1 - (2 * i + 1) / 160
        a = 2 * math.pi * i / g
        ways.append(Vector((math.sqrt(1 - z * z) * math.cos(a), math.sqrt(1 - z * z) * math.sin(a), z)))
    seen = []
    for f in faces:
        c = [Vector(p[i]) for i in f]
        n = (c[2] - c[0]).cross(c[3] - c[1]).normalized()
        at = sum(c, Vector()) / 4 + n * 6e-4
        seen.append(sum(1 for w in ways if w.dot(n) > 0.05 and tree.ray_cast(at, w)[0] is None) >= 2)
    faces = [f for f, hidden in zip(faces, larger(faces, [not s for s in seen], 40)) if not hidden]
    ob = T.mesh("skin", sculpt(p), faces)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    # The cut across the neck, square to its bend.
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0.03, -0.122), plane_no=(0, 0.30, -1), clear_outer=True)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    # Loose scraps besides the largest piece.
    todo, pieces = set(bm.verts), []
    while todo:
        stack, piece = [todo.pop()], []
        while stack:
            v = stack.pop()
            piece.append(v)
            for e in v.link_edges:
                o = e.other_vert(v)
                if o in todo:
                    todo.remove(o)
                    stack.append(o)
        pieces.append(piece)
    pieces.sort(key=len)
    for piece in pieces[:-1]:
        bmesh.ops.delete(bm, geom=piece, context="VERTS")
    # The nose has an end. The eyes stay open for the eyeballs.
    inside = [e for e in bm.edges if e.is_boundary and e.verts[0].co.y < -0.07 and -0.062 < e.verts[0].co.z < -0.03]
    bmesh.ops.holes_fill(bm, edges=inside, sides=0)
    rim = [e for e in bm.edges if e.is_boundary and all(abs((v.co - Vector((0, 0.03, -0.122))).dot(Vector((0, 0.30, -1)).normalized())) < 1e-4 for v in e.verts)]
    ring = {v for e in rim for v in e.verts}
    middle = sum((v.co for v in ring), Vector()) / len(ring)
    # Rings along a bend from the head's direction to the trunk's, ending inside the chest.
    chest = head_matrix().inverted() @ Vector(R.rig()["joints"]["upperChest"])
    trunk = (head_matrix().inverted().to_3x3() @ Vector(R.rig()["frames"]["trunk"]["along"])).normalized()
    start = Vector((0, 0.287, -0.958))
    edges, last = rim, {v: v for v in ring}
    first = {v: v.co - middle for v in ring}
    for k in range(1, 7):
        t = k / 6
        a, b, c, d = middle, middle + start * 0.06, chest + trunk * 0.07, chest
        at = a * (1 - t) ** 3 + b * 3 * t * (1 - t) ** 2 + c * 3 * t * t * (1 - t) + d * t**3
        along = (start * (1 - t) - trunk * t).normalized()
        out = bmesh.ops.extrude_edge_only(bm, edges=edges)
        new = [x for x in out["geom"] if isinstance(x, bmesh.types.BMVert)]
        edges = [x for x in out["geom"] if isinstance(x, bmesh.types.BMEdge) and x.is_boundary]
        follow = {}
        for v in new:
            old = min((e.other_vert(v) for e in v.link_edges if e.other_vert(v) in last), key=lambda o: (o.co - v.co).length)
            follow[v] = last[old]
        for v, o in follow.items():
            r = first[o]
            flat = r - along * r.dot(along)
            w = math.atan2(flat.x, flat.y)
            wide = Vector((math.sin(w) * 0.088, 0, 0)) + Vector((1, 0, 0)).cross(along).normalized() * (math.cos(w) * 0.070)
            m = float(step(0.1, 1.0, t))
            v.co = at + flat * (1 - m) + wide * m
        last = follow
    for _ in range(3):
        bmesh.ops.smooth_vert(bm, verts=[v for v in bm.verts if not v.is_boundary and 0 < (v.co - middle).dot(-start) + 0.02 < 0.045 and v.co.y > -0.03], factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    # The windpipe, and on each side the muscle from behind the ear to the breastbone.
    bm.normal_update()
    for v in bm.verts:
        x, y, z = abs(v.co.x), v.co.y, v.co.z
        s = min(max((-0.085 - z) / 0.13, 0), 1)
        d = math.hypot(x - (0.060 * (1 - s) + 0.016 * s), max(y - 0.08, 0) + max(-0.07 - y, 0))
        if z < -0.085 and v.normal.y < 0.6:
            v.co += v.normal * 0.0035 * math.exp(-((d / 0.011) ** 2)) * min(1, (-0.085 - z) / 0.03)
        if v.normal.y < -0.2:
            v.co += v.normal * 0.0035 * math.exp(-((x / 0.010) ** 2) - ((z + 0.158) / 0.016) ** 2)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(ob.data)
    bm.free()
    T.smooth(ob)
    eyes = []
    for name in ("helper-l-eye", "helper-r-eye"):
        q = P[np.unique(np.concatenate(F[name]))]
        eyes.append(((q.min(0) + q.max(0)) / 2, (q.max(0) - q.min(0)).max() / 2 * 0.97))
    return ob, eyes


def ball(at, r):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=48, radius=r, location=at)
    T.smooth(bpy.context.object)
    return bpy.context.object


def duplicate(ob, name):
    new = ob.copy()
    new.data, new.name = ob.data.copy(), name
    bpy.context.scene.collection.objects.link(new)
    return new


def halve(ob):
    """Cuts at the middle and keeps the left side, with its cut edge exactly on it."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, 0), plane_no=(1, 0, 0), clear_inner=True, dist=1e-5)
    bm.to_mesh(ob.data)
    bm.free()


def reduce(ob, triangles, spare=None, factor=1.0):
    """Collapses to a number of triangles. spare: 0 to 1 for each vertex, 1 keeps the most."""
    ob.data.calc_loop_triangles()
    more = {}
    if spare is not None:
        g = ob.vertex_groups.new(name="spare")
        for i, w in enumerate(spare):
            g.add([i], float(w), "REPLACE")
        more = {"vertex_group": "spare", "vertex_group_factor": factor, "invert_vertex_group": True}
    T.modify(ob, "DECIMATE", ratio=triangles / len(ob.data.loop_triangles), use_collapse_triangulate=True, **more)
    if spare is not None:
        ob.vertex_groups.remove(ob.vertex_groups["spare"])
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.delete(bm, geom=[e for e in bm.edges if not e.link_faces], context="EDGES")
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bm.to_mesh(ob.data)
    bm.free()


def double(ob, near=6e-4):
    """The right side from the left. near: what counts as lying on the middle."""
    p = coords(ob)
    p[np.abs(p[:, 0]) < near, 0] = 0
    place(ob, p)
    T.modify(ob, "MIRROR", use_axis=(True, False, False), merge_threshold=2e-5)


def unwrap(ob, margin=0.008, scale=None):
    """Opens the mesh along its seams. scale: name of a face attribute that makes an island larger or smaller."""
    T.only(ob)
    if not ob.data.uv_layers:
        ob.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=0.001)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode="OBJECT")
    if scale:
        k = ob.data.attributes[scale].data
        uv = ob.data.uv_layers["UVMap"].data
        for f in ob.data.polygons:
            for i in f.loop_indices:
                uv[i].uv = uv[i].uv * k[f.index].value
    pack(ob, margin)


def pack(ob, margin):
    T.only(ob)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, margin_method="FRACTION", margin=margin, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")


def ear(p):
    return (np.abs(p[:, 0]) > 0.0720) & (((p[:, 1] - 0.008) / 0.0175) ** 2 + ((p[:, 2] + 0.035 + 0.15 * (p[:, 1] - 0.008)) / 0.0275) ** 2 < 1)


def skin_low(cage, eyes):
    ob = duplicate(cage, "skin")
    T.modify(ob, "SUBSURF", levels=1)
    halve(ob)
    p = coords(ob)
    face = step(-0.035, -0.065, p[:, 1]) * step(-0.13, -0.11, p[:, 2]) * step(0.045, 0.025, p[:, 2])
    near = np.exp(-(((np.abs(p[:, 0]) - 0.031) / 0.02) ** 2 + ((p[:, 2] + 0.0115) / 0.012) ** 2)) * (p[:, 1] < -0.05)
    reduce(ob, 1330, 0.15 + 0.45 * face + 0.4 * near + 0.75 * ear(p) * (1 - face), 0.8)
    double(ob)
    q = coords(ob)
    e = ear(q)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.verts.ensure_lookup_table()
    kind = bm.faces.layers.float.new("scale")
    # Pieces of the map: the face gets the most room, what helmet and collar hide little.
    part = {}
    for f in bm.faces:
        c = f.calc_center_median()
        if sum(e[v.index] for v in f.verts) >= 2:
            part[f] = "left ear" if c.x > 0 else "right ear"
        elif c.z > 0.050:
            part[f] = "scalp"
        elif -c.z + 0.45 * c.y > (0.085 if c.y > -0.055 else 0.108):
            part[f] = "neck"
        else:
            part[f] = "face" if c.y < -0.008 else "back"
    todo = set(bm.faces)
    while todo:
        stack, patch = [todo.pop()], set()
        while stack:
            f = stack.pop()
            patch.add(f)
            for o in {o for g in f.edges for o in g.link_faces if o in todo and part[o] == part[f]}:
                todo.remove(o)
                stack.append(o)
        if len(patch) < 14:
            beside = [part[o] for f in patch for g in f.edges for o in g.link_faces if o not in patch]
            for f in patch:
                part[f] = max(sorted(set(beside)), key=beside.count) if beside else part[f]
    for f in bm.faces:
        f[kind] = {"face": 1.0, "back": 0.5, "neck": 0.55, "scalp": 0.33}.get(part[f], 0.95)
    for g in bm.edges:
        a, b = (v.co for v in g.verts)
        middle = abs(a.x) < 1e-5 and abs(b.x) < 1e-5 and a.y > 0.02 and b.y > 0.02
        g.seam = len({part[f] for f in g.link_faces}) > 1 or (middle and part[g.link_faces[0]] == "neck")
    # Eyes: the front of a ball, denser at the iris.
    for at, r in eyes:
        rows = [0, 0.16, 0.42, 0.70, 1.05, 1.45]
        rings, n = [], 14
        for a in rows:
            if a == 0:
                rings.append([bm.verts.new((at[0], at[1] - r, at[2]))])
            else:
                rings.append([bm.verts.new((at[0] + r * math.sin(a) * math.sin(2 * math.pi * i / n), at[1] - r * math.cos(a), at[2] - r * math.sin(a) * math.cos(2 * math.pi * i / n))) for i in range(n)])
        for i in range(n):
            j = (i + 1) % n
            new = [bm.faces.new((rings[0][0], rings[1][i], rings[1][j]))]
            for a, b in zip(rings[1:], rings[2:]):
                new.append(bm.faces.new((a[i], b[i], b[j], a[j])))
            for f in new:
                f[kind], f.material_index = 1.6, 1
    # Behind the closed lips it is dark.
    rows = [[bm.verts.new((x, -0.0925 + 0.0135 * (x / 0.024) ** 2, z)) for x in np.linspace(-0.0235, 0.0235, 9)] for z in (-0.0800, -0.0715)]
    for i in range(8):
        f = bm.faces.new((rows[0][i], rows[0][i + 1], rows[1][i + 1], rows[1][i]))
        f[kind], f.material_index = 0.3, 2
    bm.to_mesh(ob.data)
    bm.free()
    T.smooth(ob)
    dark = [f.index for f in ob.data.polygons if f.material_index == 2]
    eye = np.array([f.material_index == 1 for f in ob.data.polygons])
    for f in ob.data.polygons:
        f.material_index = 0
    unwrap(ob, scale="scale")
    ob.data.attributes.remove(ob.data.attributes["scale"])
    T.zone(ob, "skin")
    T.zone(ob, "own", set(np.nonzero(eye)[0]))
    T.zone(ob, "black", set(dark))
    # Head, neck, chest: along the line from the skull's base to the chest.
    q = coords(ob)
    d = -q[:, 2] + 0.35 * np.clip(q[:, 1], -0.09, 0.09)
    head = 1 - step(0.105, 0.165, d)
    chest = step(0.185, 0.265, d)
    T.weigh(ob, {"head": head, "neck": np.clip(1 - head - chest, 0, 1), "upperChest": chest})
    return ob


def brows(p):
    """How much brow there is at p, 0 to 1."""
    x = np.abs(p[:, 0])
    line = 0.0085 + 0.0055 * np.sin(np.clip((x - 0.010) / 0.042, 0, 1) * 2.3)
    thick = 0.0034 * step(0.054, 0.034, x) + 0.0008
    return step(0.009, 0.014, x) * step(0.054, 0.047, x) * np.exp(-(((p[:, 2] - line) / thick) ** 2)) * (p[:, 1] < -0.06)


def lips(p):
    x, z = np.abs(p[:, 0]), p[:, 2] + 0.0757
    top = 0.0068 - 0.0022 * np.exp(-((x / 0.0045) ** 2)) + 0.0012 * np.exp(-(((x - 0.008) / 0.005) ** 2))
    k = np.sqrt(np.clip(1 - (x / 0.0265) ** 2, 0, 1))
    return step(top * k + 0.0008, top * k - 0.0010, z) * step(-0.0090 * k - 0.0010, -0.0090 * k + 0.0010, z) * (x < 0.0265) * (p[:, 1] < -0.07)


def hair(p):
    """Cropped hair: over the ears, sideburns, nape."""
    y, z = p[:, 1], p[:, 2]
    wave = (fractal(p, 0.007, 3, 5) - 0.5) * 0.016
    temple = step(-0.031, -0.019, y + wave + 0.35 * np.clip(z, 0, 0.05))
    low = np.interp(y, [-0.012, -0.004, 0.003, 0.020, 0.032, 0.055, 0.090], [-0.036, -0.030, -0.012, -0.014, -0.046, -0.070, -0.080])
    return np.maximum(step(0.046, 0.058, z + wave), temple * step(low - 0.006, low + 0.007, z + wave)) * ~ear(p)


def skin_high(cage):
    ob = duplicate(cage, "skinHigh")
    T.modify(ob, "SUBSURF", levels=2 if DRAFT else 3)
    p = coords(ob)
    n = np.empty(len(p) * 3, np.float32)
    ob.data.vertices.foreach_get("normal", n)
    n = n.reshape(-1, 3)
    b, h = brows(p), hair(p)
    d = b * 0.0014 + h * 0.0012
    place(ob, p + n * d[:, None])
    T.smooth(ob)
    return ob


def bake_once(low, highs, name, **settings):
    """tools.bake, kept in the cache."""
    out = os.path.join(CACHE, f"{name}_{SIZE}")
    if "again" in ARGS or not all(os.path.exists(f"{out}_{k}.png") for k in ("normal", "ao")):
        w = bpy.context.scene.world or bpy.data.worlds.new("Bake")
        bpy.context.scene.world = w
        w.light_settings.distance = settings.pop("near", 0.05)
        T.bake(low, highs, out, size=SIZE, **settings)
    return read(out + "_normal.png"), read(out + "_ao.png")[..., 0]


def paint_skin(low, highs, eyes, around=()):
    """around: what throws its shade on the skin though the skin is not made from it."""
    for o in bpy.context.scene.objects:
        o.hide_render = o is not low and o not in highs and o not in around
    normal, ao = bake_once(low, highs, "skin", cage=0.004, reach=0.012, samples=16, near=0.05)
    pos, _, face = raster(low, SIZE)
    on = face >= 0
    p = pos[on]
    zone = np.array([z.value for z in low.data.attributes["zone"].data])
    eye = zone[face[on]] == T.ZONE["own"]
    x, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]

    def spot(at, wide):
        return np.exp(-(((x - at[0]) / wide[0]) ** 2 + ((y - at[1]) / wide[1]) ** 2 + ((z - at[2]) / wide[2]) ** 2))

    def toward(c, to, k):
        return c * (1 - k[:, None]) + np.asarray(to) * k[:, None]

    c = np.full((len(p), 3), 0.94) * (0.92 + 0.10 * fractal(p, 0.018, 4, 11))[:, None]
    red = 0.32 * spot((0.045, -0.072, -0.040), (0.020, 0.03, 0.018)) + 0.42 * spot((0, -0.118, -0.042), (0.014, 0.018, 0.012)) + 0.35 * spot((0, -0.095, -0.108), (0.02, 0.03, 0.012))
    red += 0.45 * ear(p) + 0.35 * spot((0.031, -0.08, -0.010), (0.017, 0.03, 0.010))
    c = toward(c, (0.93, 0.70, 0.66), np.clip(red * (0.6 + 0.6 * fractal(p, 0.008, 3, 12)), 0, 0.8))
    c = toward(c, (0.82, 0.62, 0.61), lips(p) * 0.65)
    c = c * (1 - 0.75 * np.exp(-(((z + 0.0757) / 0.0014) ** 2)) * step(0.0265, 0.021, x) * (y < -0.07))[:, None]  # between the lips
    nostril = spot((0.0068, -0.106, -0.0505), (0.0040, 0.0060, 0.0030))
    c = c * (1 - 0.8 * np.clip(nostril * 1.4, 0, 1))[:, None]
    lid = np.zeros(len(p))
    for at, r in eyes:
        d = np.linalg.norm(p - at, axis=1) - r
        lid = np.maximum(lid, step(0.0020, 0.0004, d) * (0.45 + 0.5 * step(-0.002, 0.003, z - at[2])))
    c = toward(c, (0.13, 0.09, 0.08), lid)
    c = toward(c, (0.27, 0.21, 0.18), brows(p) * 0.92)
    c = toward(c, (0.19, 0.145, 0.125), hair(p) * (0.70 + 0.28 * noise(p * [1, 1, 0.4], 0.0018, 4)))
    rough = 0.55 - 0.10 * spot((0, -0.11, -0.03), (0.02, 0.03, 0.03)) - 0.07 * spot((0, -0.09, 0.03), (0.05, 0.04, 0.02)) + 0.08 * (fractal(p, 0.004, 3, 16) - 0.5)
    rough = rough * (1 - lips(p)) + 0.40 * lips(p)
    rough = rough + (0.80 - rough) * np.maximum(hair(p), brows(p))
    # Eyes: white with a little red toward the corners, iris with fibers and a dark edge, pupil.
    for at, r in eyes:
        mine = eye & (np.sign(p[:, 0]) == np.sign(at[0]))
        q = p[mine] - at
        d, a = np.hypot(q[:, 0], q[:, 2]) / r, np.arctan2(q[:, 2], q[:, 0])
        ring = np.stack([np.cos(a), np.sin(a), d * 0.3], 1)
        iris = toward(np.tile([0.36, 0.23, 0.13], (len(q), 1)), (0.17, 0.10, 0.06), step(0.18, 0.41, d)) * (0.7 + 0.6 * noise(ring, 0.09, 21))[:, None]
        white = toward(np.tile([0.80, 0.78, 0.75], (len(q), 1)), (0.70, 0.48, 0.44), step(0.55, 1.0, d) * (0.4 + 0.5 * noise(q, 0.002, 22)))
        col = white * step(0.405, 0.435, d)[:, None] + iris * step(0.435, 0.405, d)[:, None]
        col = col * (1 - 0.6 * np.exp(-(((d - 0.41) / 0.04) ** 2)))[:, None] * step(0.14, 0.175, d)[:, None]
        c[mine], rough[mine] = col * (1 - 0.45 * step(0.0045, 0.0075, q[:, 2]))[:, None], 0.12
    dark = zone[face[on]] == T.ZONE["black"]
    c[dark], rough[dark] = 0.2, 1.0
    normal[on] = np.where((dark | eye)[:, None], [0.5, 0.5, 1.0], normal[on])
    ao[on] = np.where(dark, 0.0, ao[on])
    color, orm = np.ones((SIZE, SIZE, 3)), np.zeros((SIZE, SIZE, 3))
    color[on] = np.clip(c, 0.01, 1)
    orm[on] = np.stack([ao[on], rough, np.zeros(len(p))], 1)
    names = {k: os.path.join(OUT, f"skin_{k}.png") for k in ("color", "normal", "orm")}
    write(names["color"], spread(color, on))
    write(names["normal"], normal, True)
    write(names["orm"], spread(orm, on), True)
    return T.material("Skin", **names)


# ---------------------------------------------------------------- the helmet: a form in space

WIDE, FRONT, BACK, HIGH = 0.1000, 0.1225, 0.1225, 0.1265  # half width, reach to the front and the back, height of the shell
# The lower edge, by the angle around the head (0 the face, 180 the nape): brow, temple, over the ear, down the back.
RIM = np.array([(0, 0.0335), (20, 0.0330), (38, 0.0300), (46, 0.0240), (53, 0.0060), (60, -0.0120), (66, -0.0170), (75, -0.0170), (80, -0.0080), (85, 0.0010), (90, 0.0035), (98, 0.0035),
                (104, -0.0040), (110, -0.0200), (119, -0.0400), (132, -0.0520), (155, -0.0590), (180, -0.0620)])
# Where the front shell ends over the rear one, seen from the side: y for each z.
SPLIT = np.array([(-0.03, 0.012), (0.004, 0.012), (0.022, 0.018), (0.036, 0.032), (0.046, 0.046), (0.062, 0.050), (0.074, 0.042), (0.090, 0.022), (0.106, 0.008), (0.120, 0.002), (0.14, 0.000)])
OVER = 0.0030  # how far the front shell lies over the rear one
THICK = 0.0085  # from the plain form inward
# Openings, as corners seen from one side: "z" from above (x, y), "x" from the side (y, z), "-y" and "+y" from the front and the back (x, z).
VENTS = [
    ("z", [(0.0345, -0.074), (0.0465, -0.067), (0.0490, -0.020), (0.0370, -0.018)]),
    ("+y", [(0.0210, 0.0360), (0.0440, 0.0310), (0.0440, 0.0460), (0.0210, 0.0520)]),
    ("x", [(-0.074, 0.0420), (-0.032, 0.0490), (-0.037, 0.0610), (-0.071, 0.0540)]),
]


def soft(table, at, wide):
    """The table's curve at `at`, its corners rounded over `wide`."""
    return sum(np.interp(at + o * wide, table[:, 0], table[:, 1]) for o in (-1, -0.5, 0, 0.5, 1)) / 5


def around(x, y):
    return np.degrees(np.arctan2(np.abs(x), -y))


def gauge(x, y, z):
    """1 on the shell's plain form, less inside."""
    x = np.abs(x)
    b = np.where(y < 0, FRONT, BACK)
    a = np.arctan2(x, -y) / math.pi
    down = np.clip(-z, 0, None)
    tuck = 1 - (0.10 + 0.32 * step(0.55, 0.95, a)) * (down / 0.10) ** 1.7
    q = ((x / WIDE) ** 2.25 + (np.abs(y) / b) ** 2.25) ** (1 / 2.25) / tuck
    return (q**2.5 + (np.clip(z, 0, None) / HIGH) ** 2.5) ** (1 / 2.5)


def depth(x, y, z):
    """Meters outside the plain form (inside: negative), and the way out."""
    e = 1e-3
    g = gauge(x, y, z)
    d = [(gauge(x + e * (i == 0), y + e * (i == 1), z + e * (i == 2)) - gauge(x - e * (i == 0), y - e * (i == 1), z - e * (i == 2))) / (2 * e) for i in range(3)]
    n = np.sqrt(d[0] ** 2 + d[1] ** 2 + d[2] ** 2) + 1e-9
    return (g - 1) / n, [c / n for c in d]


def split(y, z):
    """Meters behind the front shell's edge."""
    return (y - soft(SPLIT, z, 0.005)) * 0.8


def raised(x, y, z):
    """How far the shell stands out of its plain form (the ridges), the height over the lower edge, and where the front shell is."""
    x = np.abs(x)
    front = step(0.002, -0.002, split(y, z))
    a = around(x, y)
    edge = z - soft(RIM, a, 4)
    # The middle ridge, wide over the brow, narrow behind; it starts with a point.
    wide = np.interp(y, [-0.12, -0.06, 0.01, 0.06, 0.12], [0.0215, 0.0285, 0.0300, 0.0235, 0.0150])
    h = 0.0036 * step(wide + 0.0022, wide - 0.0022, x) * np.where(y < 0, step(0.050, 0.055, z - 0.25 * x), step(0.012, 0.017, z + 0.3 * x))
    # A lower step on the side that sweeps from the temple back over the ear.
    low = np.interp(y, [-0.105, -0.06, -0.02, 0.02, 0.07, 0.11], [0.0330, 0.0265, 0.0270, 0.0345, 0.0170, -0.0040])
    h = h + 0.0024 * step(low + 0.0022, low - 0.0022, z) * step(24, 32, a)
    return h + OVER * front, edge, front


def polygon(u, v, corners, radius=0.0028):
    """Signed distance to a convex polygon with rounded corners."""
    c = np.array(corners)
    turn = (c[1] - c[0])[0] * (c[2] - c[1])[1] - (c[1] - c[0])[1] * (c[2] - c[1])[0]
    if turn < 0:
        c = c[::-1]
    d = np.full(np.shape(u), -1.0, np.float32)
    for i in range(len(c)):
        e = c[(i + 1) % len(c)] - c[i]
        e = e / np.linalg.norm(e)
        s = (u - c[i][0]) * e[1] - (v - c[i][1]) * e[0] + radius
        d = np.where((d > 0) & (s > 0), np.hypot(np.clip(d, 0, None), s), np.maximum(d, s))
    return d - radius


def vents(x, y, z):
    """Signed distance to the nearest opening."""
    d = np.full(np.shape(x), 1.0, np.float32)
    for way, corners in VENTS:
        if way == "z":
            k = np.where(z > 0.05, polygon(x, y, corners), 1.0)
        elif way == "x":
            k = np.where(x > 0.05, polygon(y, z, corners), 1.0)
        else:
            k = np.where((y < -0.04) if way == "-y" else (y > 0.04), polygon(x, z, corners), 1.0)
        d = np.minimum(d, k)
    return d


def both(a, b, r):
    """The part inside a and b, its edge rounded by r."""
    return np.maximum(a, b) + np.clip(r - np.abs(a - b), 0, None) ** 2 / (4 * r)


def shell(voxel):
    """The left half of the shell as a dense mesh, by marching through its form."""
    import openvdb

    lo = np.array([-3 * voxel, -0.140, -0.080])
    n = np.ceil((np.array([0.118, 0.140, 0.145]) - lo) / voxel).astype(int)
    x, y, z = np.broadcast_arrays(*((lo[i] + voxel * np.arange(n[i])).astype(np.float32).reshape([-1 if j == i else 1 for j in range(3)]) for i in range(3)))
    d, _ = depth(x, y, z)
    h, edge, front = raised(x, y, z)
    s = split(y, z)
    slope = np.gradient(soft(RIM, np.arange(181.0), 4)) / (math.pi / 180 * 0.108)
    edge = edge / np.sqrt(1 + np.interp(around(x, y), np.arange(181.0), slope) ** 2)
    level = h - OVER * front
    a = both(np.maximum(d - level - OVER, -d - THICK), s, 0.0016)
    b = np.maximum(d - level, -d - THICK)
    f = both(both(np.minimum(a, b), -edge, 0.0024), -vents(np.abs(x), y, z), 0.0018)
    grid = openvdb.FloatGrid(3 * voxel)
    grid.copyFromArray(np.clip(f, -3 * voxel, 3 * voxel).astype(np.float32))
    p, _, q = grid.convertToPolygons(0.0)
    ob = T.mesh("shellHigh", p * voxel + lo, q)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.smooth_vert(bm, verts=bm.verts[:], factor=0.5, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    bm.normal_update()
    # Its inner side is never seen: the liner covers it.
    c = np.array([f.calc_center_median()[:] for f in bm.faces])
    d, g = depth(*c.T)
    h, _, _ = raised(*c.T)
    out = (np.array([f.normal[:] for f in bm.faces]) * np.stack(g, 1)).sum(1)
    if np.median(out[d - h > -0.002]) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])
        out = -out
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.faces[i] for i in np.nonzero((out < -0.3) & (d < -0.0060))[0]], context="FACES")
    bm.to_mesh(ob.data)
    bm.free()
    halve(ob)
    T.smooth(ob)
    return ob


def shell_low(high, triangles):
    ob = duplicate(high, "helmet")
    reduce(ob, triangles / 2)
    double(ob)
    m = ob.data
    c = np.array([f.center[:] for f in m.polygons])
    d, g = depth(*c.T)
    h, _, _ = raised(*c.T)
    wall = ((np.array([f.normal[:] for f in m.polygons]) * np.stack(g, 1)).sum(1) < 0.45) & (d - h < -0.0012)
    kind = wall * 2 + (split(c[:, 1], c[:, 2]) > 0.0005)
    bm = bmesh.new()
    bm.from_mesh(m)
    for e in bm.edges:
        k = {kind[f.index] for f in e.link_faces}
        top = abs(e.verts[0].co.x) < 1e-5 and abs(e.verts[1].co.x) < 1e-5
        e.seam = len(k) > 1 or bool(top and kind[e.link_faces[0].index] >= 2)
        e.smooth = len(k) == 1
    bm.to_mesh(m)
    bm.free()
    T.zone(ob, "helmet")
    return ob


# ---------------------------------------------------------------- pieces made by hand

def on_shell(a, z, out=0.0, plain=False):
    """The point (or points) of the shell's outside at the angle a (degrees around the head, minus: its right) and the height z."""
    s, c, z = np.broadcast_arrays(np.sin(np.radians(a)), -np.cos(np.radians(a)), np.asarray(z, float))
    r = np.full(s.shape, 0.09)
    for _ in range(24):
        d, _ = depth(r * s, r * c, z)
        r = np.maximum(r - (d - out - (0 if plain else raised(r * s, r * c, z)[0])) * 0.7, 0.004)
    return np.stack([r * s, r * c, z], -1)


def way_out(p):
    _, g = depth(*np.moveaxis(np.asarray(p, float), -1, 0))
    return np.stack(g, -1)


class Pieces:
    """Collects small pieces into one mesh, with their UVs (in meters, packed later) and zones. fine: 1, or 2 for the dense twin, with the same UVs."""

    def __init__(self, fine=1):
        self.fine, self.v, self.f, self.uv, self.zone, self.screws = fine, [], [], [], [], []

    def add(self, v, f, uv, zone):
        n = len(self.v)
        self.v += [tuple(q) for q in v]
        self.f += [[n + i for i in q] for q in f]
        self.uv += uv
        self.zone += [zone] * len(f)

    def sweep(self, path, n, wide, high, sides, zone, up=None, closed=False, density=1.0, ends=True, square=2.0):
        """A tube along a smooth curve through path, in n pieces. up: the way its height points, one or for each point; square: 2 is round, more a box with soft corners."""
        n, sides = n * self.fine, sides * self.fine
        curve = lambda q: loop(q, n) if closed else spline(q, n + 1)
        p = curve(path)
        along = np.linspace(0, 1, len(p))
        ww, hh = (np.interp(along, np.linspace(0, 1, np.size(k)), np.atleast_1d(k)) / 2 for k in (wide, high))
        t = np.roll(p, -1, 0) - np.roll(p, 1, 0) if closed else np.gradient(p, axis=0)
        t /= np.linalg.norm(t, axis=1)[:, None]
        if up is None:
            u, ups = np.cross(t[0], [0.3, 0.2, 1.0]), []
            for i in range(len(p)):
                u = u - t[i] * (u @ t[i])
                u /= np.linalg.norm(u)
                ups.append(u)
            up = np.array(ups)
        else:
            up = np.atleast_2d(np.array(up, float))
            up = np.stack([np.interp(along, np.linspace(0, 1, len(up)), up[:, i]) for i in range(3)], 1)
            up = up - t * (up * t).sum(1)[:, None]
            up /= np.linalg.norm(up, axis=1)[:, None]
        across = np.cross(t, up)
        a = 2 * np.pi * (np.arange(sides) + 0.5 * self.fine) / sides
        c, s = np.cos(a), np.sin(a)
        k = (np.abs(c) ** square + np.abs(s) ** square) ** (-1 / square)
        c, s = c * k, s * k
        v = (p[:, None] + across[:, None] * c[None, :, None] * ww[:, None, None] + up[:, None] * s[None, :, None] * hh[:, None, None]).reshape(-1, 3)
        girth = np.linspace(0, math.pi * (ww.mean() + hh.mean()), sides + 1) * max(density, 0.5)
        steps = np.linalg.norm(np.diff(np.concatenate([p, p[:1]]) if closed else p, axis=0), axis=1)
        length = np.concatenate([[0], np.cumsum(steps)]) * density
        f, uv = [], []
        for i in range(n):
            for j in range(sides):
                j2, i2 = (j + 1) % sides, (i + 1) % len(p)
                f.append([i * sides + j, i * sides + j2, i2 * sides + j2, i2 * sides + j])
                uv.append([(length[i], girth[j]), (length[i], girth[j + 1]), (length[i + 1], girth[j + 1]), (length[i + 1], girth[j])])
        if ends and not closed:
            for i, order in ((0, list(range(sides))[::-1]), (n, list(range(sides)))):
                f.append([i * sides + j for j in order])
                at = (ww.max() * 1.1 * density * (1 if i == 0 else 3.4), girth[-1] + 0.001 + hh.max() * 1.1 * density)
                uv.append([(at[0] + c[j] * ww[i] * density, at[1] + s[j] * hh[i] * density) for j in order])
        f, uv = [q[::-1] for q in f], [q[::-1] for q in uv]
        self.add(v, f, uv, zone)

    def screw(self, at, out, radius=0.0042, high=0.0014, zone="steel"):
        sides = 8 * self.fine
        at, out = np.array(at, float), np.array(out, float)
        a = np.cross(out, [0.1, 0.2, 1])
        a /= np.linalg.norm(a)
        b = np.cross(out, a)
        self.screws.append((at, a, b, radius))
        w = 2 * np.pi * np.arange(sides) / sides
        v = [at + out * h + (a * math.cos(q) + b * math.sin(q)) * r for r, h in ((radius, -0.0015), (radius, high * 0.5), (radius * 0.78, high)) for q in w]
        flat = lambda i: np.array([math.cos(w[i % sides]), math.sin(w[i % sides])]) * radius * (1.45, 1.15, 0.78)[i // sides]
        f = [[r * sides + i, r * sides + (i + 1) % sides, (r + 1) * sides + (i + 1) % sides, (r + 1) * sides + i] for r in range(2) for i in range(sides)]
        f.append([2 * sides + i for i in range(sides)])
        self.add(v, f, [[tuple(flat(i)) for i in q] for q in f], zone)

    def patch(self, form, rows, cols, zone, density=1.0, flip=False):
        """A surface form(u, v), u along the columns and v along the rows, each a number from 0 to 1."""
        q = form(*np.meshgrid(np.linspace(0, 1, cols * self.fine + 1), np.linspace(0, 1, rows * self.fine + 1)))
        r, c = q.shape[:2]
        ways = lambda axis: np.linalg.norm(np.diff(q[:: self.fine, :: self.fine], axis=axis), axis=2).mean(1 - axis)
        du, dv = (np.interp(np.linspace(0, 1, n), np.linspace(0, 1, len(w) + 1), np.concatenate([[0], np.cumsum(w)])) * density for n, w in ((c, ways(1)), (r, ways(0))))
        f, uv = [], []
        for i in range(r - 1):
            for j in range(c - 1):
                k = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]
                k = k[::-1] if flip else k
                f.append([a * c + b for a, b in k])
                uv.append([(du[b], dv[a]) for a, b in k])
        self.add(q.reshape(-1, 3), f, uv, zone)

    def object(self, name):
        ob = T.mesh(name, self.v, self.f, [c for f in self.uv for c in f])
        layer = ob.data.attributes.new("zone", "INT", "FACE")
        for i, z in enumerate(self.zone):
            layer.data[i].value = T.ZONE[z]
        T.smooth(ob, 50)
        # Wires have few sides and are round all the same.
        wire = {e for f in ob.data.polygons if self.zone[f.index] == "cage" and len(f.vertices) == 4 for e in f.edge_keys}
        for e in ob.data.edges:
            if e.key in wire:
                e.use_edge_sharp = False
        return ob


def spline(points, n):
    """n points evenly along a smooth curve through the given ones."""
    q = np.array(points, float)
    q = np.concatenate([[2 * q[0] - q[1]], q, [2 * q[-1] - q[-2]]])
    out = []
    for i in range(1, len(q) - 2):
        a, b, c, d = q[i - 1 : i + 3]
        out += [0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t**3) for t in np.linspace(0, 1, 16, endpoint=False)]
    out = np.array(out + [q[-2]])
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(out, axis=0), axis=1))])
    return np.stack([np.interp(np.linspace(0, s[-1], n), s, out[:, k]) for k in range(3)], 1)


def loop(points, n):
    q = np.array(points, float)
    k = len(q)
    full = spline(np.concatenate([q, q, q]), 48 * k + 1)
    # The middle turn, begun at the first point.
    i = np.argmin(np.linalg.norm(full[12 * k : 20 * k] - q[0], axis=1)) + 12 * k
    e = np.argmin(np.linalg.norm(full[28 * k : 36 * k] - q[0], axis=1)) + 28 * k
    turn = full[i : e + 1]
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(turn, axis=0), axis=1))])
    return np.stack([np.interp(np.linspace(0, s[-1], n, endpoint=False), s, turn[:, j]) for j in range(3)], 1)


# The foam from its inner side around the edge and up under the shell: height over the shell's edge, and how deep.
FOAM = np.array([(0.034, -0.0205), (0.010, -0.0190), (-0.0022, -0.0165), (-0.0035, -0.0125), (0.002, -0.0060)])


def helmet_pieces(fine=1):
    k = Pieces(fine)

    def foam(u, v):
        a = -180 + 360 * u
        up, out = (np.interp(v * 8, np.arange(len(FOAM)), FOAM[:, i]) for i in (0, 1))
        z = soft(RIM, np.abs(a), 5) + up
        return on_shell(a, z + (0.086 - z) * np.clip((v * 8 - 4) / 4, 0, 1), out, plain=True)

    k.patch(foam, 8, 32, "black", density=0.6)
    k.patch(lambda u, v: on_shell(-180 + 360 * u, 0.086 + 0.033 * np.sin(v * math.pi / 2), -0.0060, plain=True), 2, 32, "black", density=0.35)
    for side in (1, -1):
        m = np.array([side, 1, 1])
        # The guard around the ear: a flat loop from the temple to behind the ear.
        a, b = on_shell(71, -0.0090, -0.002), on_shell(116, -0.0290, -0.002)
        k.sweep(np.array([a, (0.0975, -0.0240, -0.038), (0.0955, -0.0130, -0.062), (0.0930, 0.0080, -0.074), (0.0915, 0.0310, -0.068), b]) * m, 12,
                [0.012, 0.010, 0.0085, 0.0085, 0.0085, 0.010, 0.013], 0.0032, 6, "helmetTrim", up=(side, 0.15, 0.1), square=5)
        for angle, z, radius in ((70.5, -0.0080, 0.0042), (115, -0.0260, 0.0042), (106, 0.0520, 0.0048), (86, 0.0260, 0.0042)):
            at = on_shell(angle * side, z)
            k.screw(at, way_out(at), radius)
    return k


# The cage's form at each height: half width, and how far ahead its middle is.
CAGE = np.array([(-0.140, 0.064, -0.124), (-0.130, 0.072, -0.137), (-0.115, 0.081, -0.150), (-0.090, 0.086, -0.161), (-0.060, 0.0945, -0.168), (-0.030, 0.0985, -0.168), (0.000, 0.1015, -0.161),
                 (0.025, 0.1040, -0.148), (0.050, 0.1045, -0.131)])
# Its frame, half of it: angle, height.
FRAME = [(0, 0.0500), (24, 0.0490), (44, 0.0455), (60, 0.0370), (72, 0.0230), (79, 0.0030), (80.5, -0.0250), (79, -0.0540), (72, -0.0830), (58, -0.1060), (40, -0.1210), (20, -0.1280), (0, -0.1295)]


def off_shell(p, out):
    """Moves points out to at least `out` over the shell, where there is shell."""
    q = np.array(p, float)
    for _ in range(8):
        x, y, z = np.moveaxis(q, -1, 0)
        d, g = depth(x, y, z)
        h, edge, _ = raised(x, y, z)
        q = q + np.stack(g, -1) * (np.maximum(out - (d - h), 0) * step(-0.012, 0.0, edge) * 0.8)[..., None]
    return q


def on_cage(angle, z, out=0.0):
    a, y = (sum(np.interp(z + o, CAGE[:, 0], CAGE[:, i]) for o in (-0.012, 0, 0.012)) / 3 for i in (1, 2))
    s, c = math.sin(math.radians(angle)), math.cos(math.radians(angle))
    return off_shell(((a + out) * s, -0.020 + (y - out + 0.020) * c, z), 0.0040 + min(out, 0))


def clear(points, tree, gap):
    """Keeps a band off the skin."""
    out = []
    for q in np.array(points, float):
        for _ in range(4):
            at, n, _, d = tree.find_nearest(Vector(q))
            side = (Vector(q) - at).dot(n)
            if side < gap:
                q = q + np.array(n) * (gap - side)
        out.append(q)
    return np.array(out)


def chin_cup(k, high, zone):
    """A padded cup under the chin: outside, edge, inside."""
    def form(u, v):
        side = np.abs(2 * u - 1)
        az = np.radians(-74 + 148 * u)
        t = np.interp(v, [0, 0.42, 0.58, 1], [0, 1, 1, 0])
        inner = np.interp(v, [0, 0.42, 0.58, 1], [0, 0, 1, 1])
        el = np.radians((-72 + (high + 72) * t) * (1 - 0.35 * side**3) - 14 * side**3)
        thick = 0.0075 * (1 - 0.8 * side**6) * inner
        return np.stack([(0.0470 - thick) * np.sin(az) * np.cos(el) ** 0.7, -0.054 - (0.0535 - thick) * np.cos(az) * np.cos(el), -0.0920 + (0.0430 - thick) * np.sin(el)], -1)

    k.patch(form, 7, 10, zone)


def cage_pieces(tree, fine=1):
    k = Pieces(fine)
    half = np.array(FRAME, float)
    full = np.concatenate([half, (half[1:-1] * [-1, 1])[::-1]])
    k.sweep([on_cage(a, z) for a, z in full], 40, 0.0052, 0.0052, 6, "cage", closed=True, density=0.45)
    top, low = half[:6], half[7:][::-1]
    for a in (0, 14.5, -14.5, 30, -30, 47, -47, 65, -65):
        z = np.linspace(np.interp(abs(a), top[:, 0], top[:, 1]), np.interp(abs(a), low[:, 0], low[:, 1]), 9)
        k.sweep([on_cage(a, q, -0.0016) for q in z], 8, 0.0033, 0.0033, 5, "cage", density=0.45, ends=False)
    side = half[4:]
    for z in (0.0190, -0.0250, -0.0510, -0.0770, -0.1020):
        a = np.interp(-z, -side[:, 1], side[:, 0])
        k.sweep([on_cage(q, z + 0.004 * math.cos(math.radians(q)), 0.0016) for q in np.linspace(-a, a, 13)], 14, 0.0033, 0.0033, 5, "cage", density=0.45, ends=False)
    chin_cup(k, 8, "black")
    for side in (1, -1):
        m = np.array([side, 1, 1])
        # Clips that hold the frame to the shell: over the brow, and at the temple.
        for angle, z, down in ((25, 0.0600, 0.0100), (80, 0.0120, 0.0)):
            on = on_shell(angle * side, z, 0.0012)
            across = math.degrees(math.asin(min(abs(on[0]) / 0.1050, 0.98))) if down else 78.5
            wire = np.array(on_cage(across * side, z - down))
            end = wire + way_out(wire) * 0.0040
            last = wire + (np.array([0, -0.0035, -0.0050]) if down else np.array([0, -0.0065, 0]))
            k.sweep([on, on * 0.5 + end * 0.5 + way_out(on) * 0.0008, end, last], 4, 0.0130, 0.0026, 4, "black", up=way_out(on), square=6)
            k.screw(on + way_out(on) * 0.0012, way_out(on), 0.0038)
        a = on_shell(72, -0.0125, 0.0024)
        band = clear(spline([(0.0420, -0.0660, -0.1110), (0.0660, -0.0440, -0.0850), (0.0850, -0.0330, -0.0480), a], 9), tree, 0.0035)
        k.sweep(band * m, 8, 0.0140, 0.0018, 4, "strap", up=(side, -0.3, 0), square=6)
    return k


def strap_pieces(tree, fine=1):
    """The strap worn with a visor: from one temple under the chin to the other, a soft pad in its middle."""
    k = Pieces(fine)
    a = on_shell(72, -0.0125, 0.0024)
    half = [a, (0.0850, -0.0320, -0.0480), (0.0640, -0.0420, -0.0900), (0.0380, -0.0580, -0.1200)]
    path = half + [(0, -0.0680, -0.1300)] + [(-x, y, z) for x, y, z in half[::-1]]
    path = clear(spline(path, 33), tree, 0.0030)
    ups = [(np.sign(q[0]) * min(abs(q[0]) / 0.05, 1), -0.25, -1 + min(abs(q[0]) / 0.06, 1)) for q in path]
    k.sweep(path, 30, 0.0140, 0.0018, 4, "strap", up=ups, square=6)
    k.sweep(path[11:22] + np.array(ups[11:22]) * 0.0006, 10, [0.012, 0.024, 0.030, 0.032, 0.030, 0.024, 0.012], 0.0044, 6, "black", up=ups[11:22], square=4)
    for side in (1, -1):
        at = on_shell(72 * side, -0.0100, 0.0034)
        k.screw(at, way_out(at), 0.0052)
        i = 6 if side > 0 else 26
        u = np.array(ups[i]) / np.linalg.norm(ups[i])
        k.sweep(path[i - 1 : i + 2] + u * 0.0010, 2, 0.0185, 0.0040, 4, "black", up=u, square=8)
    return k


def visor_form(u, v, thick=0.0026):
    """Around its section: down the outside, over the lower edge, up the inside, over the upper edge."""
    a = -77 + 154 * u
    t = np.interp(v, [0, 0.46, 0.50, 0.90, 1], [0, 1, 1, 0, 0])
    inner = np.interp(v, [0, 0.46, 0.50, 0.90, 1], [0, 0, 1, 1, 0])
    top = np.interp(np.abs(a), [0, 30, 55, 77], [0.0440, 0.0425, 0.0370, 0.0300])
    low = soft(np.array([(-10, -0.0480), (10, -0.0480), (35, -0.0450), (58, -0.0350), (70, -0.0190), (80, 0.0010)]), np.abs(a), 5)
    z = top + (low - top) * t
    s, c = np.sin(np.radians(a)), np.cos(np.radians(a))
    lean = 0.0150 * t * c
    q = off_shell(np.stack([0.1035 * s, -0.0150 - (0.1090 + lean) * c, z], -1), 0.0045)
    return q - way_out(q) * np.array([1, 1, 0.2]) * (thick * inner)[..., None]


def visor_glass(fine=1):
    k = Pieces(fine)
    k.patch(lambda u, v: visor_form(u, 0.46 * v), 3, 18, "own", flip=True)
    k.patch(lambda u, v: visor_form(u, 0.50 + 0.50 * v), 4, 18, "own", flip=True)
    return k


def visor_fittings(fine=1):
    """The polished lower edge, which catches the light, and the screws."""
    k = Pieces(fine)
    k.patch(lambda u, v: visor_form(u, 0.46 + 0.04 * v), 1, 18, "own", flip=True)
    for side in (1, -1):
        for angle, z in ((74 * side, 0.0240), (36 * side, 0.0390)):
            u = (angle + 77) / 154
            at = min(visor_form(np.full(31, u), np.linspace(0, 0.3, 31)), key=lambda q: abs(q[2] - z))
            k.screw(at, way_out(at), 0.0046, 0.0018)
    return k


# ---------------------------------------------------------------- one map for all the gear, the look

def joined(objects, name):
    """The objects as one, in their order, so that corners can be counted back."""
    copies = [duplicate(o, name) for o in objects]
    bpy.ops.object.select_all(action="DESELECT")
    for c in copies:
        c.select_set(True)
    bpy.context.view_layer.objects.active = copies[0]
    if len(copies) > 1:
        bpy.ops.object.join()
    return copies[0]


def triangles(ob):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.to_mesh(ob.data)
    bm.free()


def share_map(objects, margin):
    """Packs the islands of all objects into one square."""
    all_ = joined(objects, "all")
    pack(all_, margin)
    uv = np.array([d.uv[:] for d in all_.data.uv_layers["UVMap"].data], np.float32)
    at = 0
    for o in objects:
        n = len(o.data.loops)
        o.data.uv_layers["UVMap"].data.foreach_set("uv", uv[at : at + n].ravel())
        at += n
    bpy.data.objects.remove(all_)


def paint_gear(parts):
    """parts: name, low mesh, high meshes, screws. All lie on one map."""
    color, normal, orm, filled = np.ones((SIZE, SIZE, 3)), np.tile([0.5, 0.5, 1.0], (SIZE, SIZE, 1)), np.zeros((SIZE, SIZE, 3)), np.zeros((SIZE, SIZE), bool)
    orm[..., :2] = 1, 0.6
    for name, low, highs, screws in parts:
        for o in bpy.context.scene.objects:
            o.hide_render = o is not low and o not in highs
        n, ao = bake_once(low, highs, name, cage=0.0025, reach=0.009, samples=16, near=0.03)
        pos, _, face = raster(low, SIZE)
        on = face >= 0
        p = pos[on]
        zones = np.array([z.value for z in low.data.attributes["zone"].data])[face[on]]
        is_ = lambda *names: np.isin(zones, [T.ZONE[k] for k in names])
        a = ao[on]
        c = 0.985 - 0.05 * fractal(p, 0.05, 4, 31)
        rough, metal = np.full(len(p), 0.55), np.zeros(len(p))
        hard = is_("helmet", "helmetTrim")
        rough = np.where(hard, 0.27 + 0.16 * fractal(p, 0.035, 4, 32), rough)
        soft_ = is_("black", "strap")
        c = np.where(soft_, 0.80 + 0.30 * (noise(p, 0.0013, 36) - 0.5), c)
        rough = np.where(soft_, 0.86, rough)
        wire = is_("cage")
        c = np.where(wire, 0.97 - 0.10 * step(0.70, 0.85, noise(p, 0.006, 37)), c)
        rough = np.where(wire, 0.30 + 0.14 * fractal(p, 0.01, 3, 38), rough)
        metal = np.where(wire, 0.30, metal)
        edge = is_("own")
        c, rough = np.where(edge, 0.62, c), np.where(edge, 0.12, rough)
        steel = is_("steel")
        metal, rough = np.where(steel, 1.0, metal), np.where(steel, 0.32, rough)
        for at, u, v, r in screws:
            q = p - at
            near = steel & ((q * q).sum(1) < (1.3 * r) ** 2)
            s, t = np.abs(q @ u), np.abs(q @ v)
            slot = near & (np.minimum(s, t) < 0.14 * r) & (np.maximum(s, t) < 0.55 * r)
            c, metal = np.where(slot, 0.10, c), np.where(slot, 0.2, metal)
        c = c * (0.55 + 0.45 * a)
        # The small pieces are as round as they should be; only the shell needs its form from the map.
        color[on], normal[on], orm[on] = c[:, None], np.where(is_("helmet")[:, None], n[on], [0.5, 0.5, 1.0]), np.stack([a, rough, metal], 1)
        filled |= on
    names = {k: os.path.join(OUT, f"head_{k}.png") for k in ("color", "normal", "orm")}
    for k, im in (("color", color), ("normal", normal), ("orm", orm)):
        write(names[k], spread(im, filled), k != "color")
    for o in bpy.context.scene.objects:
        o.hide_render = False
    return T.material("Gear", **names)


def visor_material():
    mat = T.material("Visor", rough=0.05, tint=False)
    b = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    mat.node_tree.links.remove(b.inputs["Base Color"].links[0])
    b.inputs["Base Color"].default_value, b.inputs["Alpha"].default_value = (0.24, 0.29, 0.33, 1), 0.08
    mat.surface_render_method = "BLENDED"
    return mat


def shoot(name, objects, **settings):
    for o in bpy.context.scene.objects:
        if o.type == "MESH":
            o.hide_render = o not in objects
    T.look(os.path.join(T.WORK, "look", f"head-{name}.png"), objects=objects, **settings)


def main():
    os.makedirs(CACHE, exist_ok=True)
    T.fresh()
    fine = 2 if DRAFT else 4
    began = time.time()
    tell = lambda what: print(f"{time.time() - began:6.0f} s  {what}", flush=True)
    base, eyes = skin_cage()
    skin = skin_low(base, eyes)
    skin_highs = [skin_high(base)] + [ball(*e) for e in eyes]
    tell("skin")
    tree = BVHTree.FromPolygons([v.co for v in skin.data.vertices], [f.vertices[:] for f in skin.data.polygons])

    shell_high = shell(0.0014 if DRAFT else 0.0009)
    helmet = shell_low(shell_high, 2240)
    unwrap(helmet)
    tell("shell")
    double(shell_high, 1e-5)
    made = {"pieces": helmet_pieces, "cage": lambda f=1: cage_pieces(tree, f), "strap": lambda f=1: strap_pieces(tree, f), "fittings": visor_fittings, "visor": visor_glass}
    kits = {k: f() for k, f in made.items()}
    low = {k: v.object(k) for k, v in kits.items()}
    high = {k: f(fine).object(k + "High") for k, f in made.items()}
    tell("pieces")
    for o in low.values():
        triangles(o)
    in_meters(helmet)
    share_map([helmet, low["pieces"], low["cage"], low["strap"], low["fittings"]], 0.004)
    pack(low["visor"], 0.01)

    helmet = join_into(helmet, low["pieces"], "helmet")
    gear = paint_gear([
        ("helmet", helmet, [shell_high, high["pieces"]], kits["pieces"].screws), ("cage", low["cage"], [high["cage"]], kits["cage"].screws),
        ("strap", low["strap"], [high["strap"]], kits["strap"].screws), ("fittings", low["fittings"], [high["fittings"]], kits["fittings"].screws)])
    tell("gear painted")
    skin.data.materials.append(paint_skin(skin, skin_highs, eyes, [shell_high, high["pieces"]]))
    tell("skin painted")
    low["visor"].data.materials.append(visor_material())
    low["fittings"].data.materials.append(gear)
    visor = join_into(low["visor"], low["fittings"], "visor")
    for o in (helmet, low["cage"], low["strap"]):
        o.data.materials.append(gear)

    out = {"skin": skin, "helmet": helmet, "cage": low["cage"], "visor": visor, "strap": low["strap"]}
    for name, ob in out.items():
        if name != "skin":
            T.weigh(ob, {"head": 1.0})
    for o in [o for o in bpy.context.scene.objects if o not in out.values()]:
        bpy.data.objects.remove(o)
    for name, o in out.items():
        o.name = o.data.name = name
        o.hide_render = False
        T.tint(o)
    T.counts(list(out.values()))
    pictures(out)
    for o in [o for o in bpy.context.scene.objects if o.type != "MESH"]:
        bpy.data.objects.remove(o)
    for o in out.values():
        o.data.transform(head_matrix())
        o.data.update()
    bpy.data.orphans_purge(do_recursive=True)
    T.save("head")


def in_meters(ob):
    """Scales the map so that a unit is a meter of the surface, as in the pieces made by hand."""
    m = ob.data
    m.calc_loop_triangles()
    uv = np.array([d.uv[:] for d in m.uv_layers["UVMap"].data])
    co = coords(ob)
    t = np.array([t.loops[:] for t in m.loop_triangles])
    v = np.array([t.vertices[:] for t in m.loop_triangles])
    e, f = uv[t[:, 1]] - uv[t[:, 0]], uv[t[:, 2]] - uv[t[:, 0]]
    flat = np.abs(e[:, 0] * f[:, 1] - e[:, 1] * f[:, 0]).sum()
    real = np.linalg.norm(np.cross(co[v[:, 1]] - co[v[:, 0]], co[v[:, 2]] - co[v[:, 0]]), axis=1).sum()
    m.uv_layers["UVMap"].data.foreach_set("uv", (uv * math.sqrt(real / flat)).astype(np.float32).ravel())


def join_into(a, b, name):
    out = joined([a, b], name)
    bpy.data.objects.remove(a)
    bpy.data.objects.remove(b)
    out.name = name
    return out


def pictures(o):
    middle = (0, -0.01, -0.01)
    for style, looks in (("white", {"helmet": "#e4e6e7", "cage": "#c9ced3"}), ("dark", {})):
        for x in o.values():
            T.tint(x, looks)
        shoot(f"cage-{style}", [o["skin"], o["helmet"], o["cage"]], views=("front", "side", "three", "back"), at=middle, size=0.375)
    shoot("visor", [o["skin"], o["helmet"], o["visor"], o["strap"]], views=("front", "side", "three", "threeback"), at=middle, size=0.375)
    shoot("near", [o["skin"], o["helmet"], o["cage"]], views=("three", "side"), at=(0, -0.05, 0), size=0.24, each=(1000, 1000))
    shoot("skin", [o["skin"]], views=("front", "side", "three", "back"), at=(0, 0.02, -0.05), size=0.40)
    shoot("clay", [o["skin"], o["helmet"], o["cage"]], views=("front", "side", "three", "threeback"), at=middle, size=0.375, clay=True)


if __name__ == "__main__":
    main()
