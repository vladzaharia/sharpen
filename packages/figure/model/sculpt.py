"""Soft, moulded forms from distance fields: shapes joined softly, meshed, thinned, cut cleanly along lines, with the field's own normals.

A field takes points (n, 3) and gives a distance, below 0 inside. A line is any field too: the mesh is cut where it is 0.
"""
import bpy
import openvdb
import numpy as np

import tools


# ---- fields -------------------------------------------------------------------------------------------------------------------
def step(x, lo, hi):
    x = np.clip((np.asarray(x, float) - lo) / (hi - lo), 0, 1)
    return x * x * (3 - 2 * x)


def join(k, *ds):
    """The union, its inner corners filled with radius k."""
    d = ds[0]
    for e in ds[1:]:
        h = np.maximum(k - np.abs(d - e), 0) / k
        d = np.minimum(d, e) - h * h * k / 4
    return d


def keep(k, *ds):
    """What all have in common, its edges rounded."""
    return -join(k, *[-d for d in ds])


def cone(p, a, b, ra, rb):
    """From a to b, round at both ends, the radius running from ra to rb."""
    a, b = np.array(a, float), np.array(b, float)
    d = b - a
    t = np.clip((p - a) @ d / (d @ d), 0, 1)
    return np.linalg.norm(p - a - t[:, None] * d, axis=1) - (ra + (rb - ra) * t)


def chain(p, points, radii, k=0.004):
    return join(k, *[cone(p, a, b, ra, rb) for a, b, ra, rb in zip(points, points[1:], radii, radii[1:])])


def egg(p, at, half):
    q = (p - np.array(at, float)) / np.array(half, float)
    n = np.linalg.norm(q, axis=1)
    return n * (n - 1) / np.maximum(np.linalg.norm(q / np.array(half, float), axis=1), 1e-9)


def box(p, at, half, r):
    q = np.abs(p - np.array(at, float)) - np.array(half, float) + r
    return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0) - r


# ---- the mesh -----------------------------------------------------------------------------------------------------------------
def slope(f, p, e=0.0008):
    return np.stack([(f(p + d) - f(p - d)) / (2 * e) for d in np.eye(3) * e], 1)


def settle(f, p, times=4, most=0.004):
    """Points back onto the surface."""
    for _ in range(times):
        g = slope(f, p)
        move = -(f(p) / np.maximum((g * g).sum(1), 1e-6))[:, None] * g
        far = np.linalg.norm(move, axis=1, keepdims=True)
        p = p + move * np.minimum(1, most / np.maximum(far, 1e-9))
    return p


def mesh_of(f, lo, hi, size):
    lo, hi = np.array(lo, float), np.array(hi, float)
    n = np.ceil((hi - lo) / size).astype(int) + 1
    axes = [lo[i] + size * np.arange(n[i]) for i in range(3)]
    p = np.stack(np.meshgrid(*axes, indexing="ij"), -1).reshape(-1, 3)
    d = np.concatenate([f(part) for part in np.array_split(p, max(1, len(p) // 200000))]).reshape(n)
    if min(d[0].min(), d[-1].min(), d[:, 0].min(), d[:, -1].min(), d[..., 0].min(), d[..., -1].min()) < 0:
        raise ValueError("the form reaches out of its box")
    grid = openvdb.FloatGrid(size)
    grid.copyFromArray(np.clip(d, -3 * size, 3 * size).astype(np.float32))
    v, tris, quads = grid.convertToPolygons(0.0, 0.0)
    return lo + v * size, [list(map(int, q)) for q in [*tris, *quads]]


def cut(v, tri, g, locked, near=0.22):
    """Cuts triangles along g = 0. Corners near the line move onto it, unless an earlier cut holds them."""
    val = g(v)
    v, locked = v.copy(), locked.copy()
    edges = np.unique(np.sort(np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]), 1), axis=0)
    a, b = edges.T
    cross = val[a] * val[b] < 0
    a, b = a[cross], b[cross]
    t = val[a] / (val[a] - val[b])
    move, best = {}, {}
    for i, j, k in zip(a, b, t):
        for c, o, s in ((i, j, k), (j, i, 1 - k)):
            if s < near and not locked[c] and s < best.get(c, 9):
                best[c], move[c] = s, v[c] + s * (v[o] - v[c])
    for c, q in move.items():
        v[c], val[c], locked[c] = q, 0.0, True
    val[np.abs(val) < 1e-9] = 0
    points, new, out = list(v), {}, []

    def between(i, j):
        key = (min(i, j), max(i, j))
        if key not in new:
            s = val[i] / (val[i] - val[j])
            new[key] = len(points)
            points.append(v[i] + s * (v[j] - v[i]))
        return new[key]

    for q in tri:
        s = np.sign(val[q])
        if (s >= 0).all() or (s <= 0).all():
            out.append(q)
            continue
        if (s == 0).any():
            k = int(np.nonzero(s == 0)[0][0])
            o, i, j = q[k], q[(k + 1) % 3], q[(k + 2) % 3]
            m = between(i, j)
            out += [(o, i, m), (o, m, j)]
            continue
        k = int(np.nonzero(s == -np.sign(s.sum()))[0][0])  # the corner that stands alone
        o, i, j = q[k], q[(k + 1) % 3], q[(k + 2) % 3]
        m, n = between(o, i), between(o, j)
        out += [(o, m, n), (m, i, j), (m, j, n)]
    more = len(points) - len(v)
    return np.array(points), np.array(out, int), np.concatenate([locked, np.ones(more, bool)])


def refine(v, tri, where, longest):
    """Halves edges longer than `longest` whose middle lies where the field is below 0, until none is left."""
    for _ in range(6):
        edges = np.unique(np.sort(np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]), 1), axis=0)
        mid = (v[edges[:, 0]] + v[edges[:, 1]]) / 2
        pick = (np.linalg.norm(v[edges[:, 0]] - v[edges[:, 1]], axis=1) > longest) & (where(mid) < 0)
        if not pick.any():
            break
        at = {tuple(e): len(v) + i for i, e in enumerate(edges[pick].tolist())}
        v = np.vstack([v, mid[pick]])
        out = []
        for q in tri.tolist():
            m = [at.get((min(q[k], q[(k + 1) % 3]), max(q[k], q[(k + 1) % 3]))) for k in range(3)]
            n = sum(x is not None for x in m)
            if n == 0:
                out.append(q)
            elif n == 3:
                out += [[q[0], m[0], m[2]], [m[0], q[1], m[1]], [m[2], m[1], q[2]], m]
            elif n == 1:
                k = next(k for k in range(3) if m[k] is not None)
                out += [[q[k], m[k], q[(k + 2) % 3]], [m[k], q[(k + 1) % 3], q[(k + 2) % 3]]]
            else:
                k = next(k for k in range(3) if m[k] is None)  # the edge that stays whole
                a, b, c = q[k], q[(k + 1) % 3], q[(k + 2) % 3]
                out += [[m[(k + 2) % 3], m[(k + 1) % 3], c], [a, b, m[(k + 1) % 3]], [a, m[(k + 1) % 3], m[(k + 2) % 3]]]
        tri = np.array(out, int)
    return v, tri


SEAM_WIDE, SEAM_HIGH = 0.0042, 0.0016


def sculpt(name, f, box_, size, count, lines=(), seams=(), zone="own", weights=None, fine=()):
    """lines: fields to cut along. seams: fields along which the two halves of the mould met: a thin ridge.
    fine: (field, longest edge): where the field is below 0 the mesh is made finer.
    zone: a name, or f(points) -> names. weights: {bone: number} or f(points) -> {bone: values}."""
    v, faces = mesh_of(f, *box_, size)
    ob = tools.mesh("raw", v, faces)
    tools.modify(ob, "TRIANGULATE")
    tools.modify(ob, "DECIMATE", ratio=min(1.0, count / len(ob.data.polygons)))
    v = np.array([p.co for p in ob.data.vertices])
    tri = np.array([p.vertices for p in ob.data.polygons], int)
    bpy.data.objects.remove(ob)
    v = settle(f, v)
    for where, longest in fine:
        v, tri = refine(v, tri, where, longest)
        v = settle(f, v, 2)
    locked = np.zeros(len(v), bool)
    for g in [*seams, *lines]:
        v, tri, locked = cut(v, tri, g, locked)
        v = settle(f, v, 2)
    for g in seams:
        for off in (-SEAM_WIDE, SEAM_WIDE):
            v, tri, locked = cut(v, tri, lambda p, g=g, off=off: g(p) - off, locked, near=0.1)

    def ridged(p):
        d = f(p)
        for g in seams:
            d = d - SEAM_HIGH * np.maximum(1 - np.abs(g(p)) / SEAM_WIDE, 0)
        return d

    normals = slope(f, v, 0.0012)
    normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-9)
    v = settle(ridged, v, 3)
    # Triangles without area go; then every face looks outward.
    area = np.linalg.norm(np.cross(v[tri[:, 1]] - v[tri[:, 0]], v[tri[:, 2]] - v[tri[:, 0]]), axis=1)
    face = np.cross(v[tri[:, 1]] - v[tri[:, 0]], v[tri[:, 2]] - v[tri[:, 0]])
    middle = v[tri].mean(1)
    if (face * slope(f, middle)).sum() < 0:
        tri, face = tri[:, ::-1], -face
    good = area > 1e-9
    tri, face, middle = tri[good], face[good], middle[good]
    ob = tools.mesh(name, v, tri)
    ob.data.polygons.foreach_set("use_smooth", [True] * len(ob.data.polygons))
    corners = normals[tri]
    for g in seams:  # The ridge keeps its two flat flanks.
        flank = np.abs(g(middle)) < SEAM_WIDE
        corners[flank] = (face / np.linalg.norm(face, axis=1, keepdims=True))[flank][:, None]
    ob.data.normals_split_custom_set(corners.reshape(-1, 3))
    ob["shading"] = "smooth"
    m = np.array([p.center for p in ob.data.polygons])
    names = [zone] * len(m) if isinstance(zone, str) else list(zone(m))
    for z in set(names):
        tools.zone(ob, z, {i for i, k in enumerate(names) if k == z})
    tools.weigh(ob, weights(v) if callable(weights) else weights)
    return ob
