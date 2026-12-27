"""The flat patterns on the texture square, and the maps: normals and shading from the fine mesh, seams and stitches from the pattern."""
import json

import bpy
import numpy as np

import tools
from soft_body import J
from soft_pattern import Sock

GAP = 0.02  # meters of pattern between islands


def sweater_layout(g):
    """{panel: (scale, place of the pattern's zero)}. The goalie's cut is the player's, larger, so it lands on the same places."""
    z = g.size
    total = 4 * g.wide + 3 * GAP
    k = 1 / total
    low = GAP + g.collar + 0.012  # the collar's two strips lie at the bottom
    arms = low + GAP + g.sleeve + 0.004
    body = arms + GAP + 0.004 + g.ahead
    s = k / z
    at = lambda x, y: (x * k, y * k)
    return {
        "back": (s, at(GAP + g.wide, body)),
        "front": (s, at(2 * GAP + 3 * g.wide, body)),
        "right": (s, at(GAP + g.wide, arms)),
        "left": (s, at(2 * GAP + 3 * g.wide, arms)),
        "collarBack": (s, at(GAP + 0.20, GAP)),
        "collarFront": (s, at(2 * GAP + 0.60, GAP)),
    }


def pants_layout(g):
    k = 1 / 1.48
    wide = g.leg / 2
    return {"right": (k, ((GAP + wide) * k, (GAP + 0.047) * k)), "left": (k, ((GAP + wide) * k, (2 * GAP + 0.76) * k)), "shirt": (k, ((3 * GAP + g.leg + 0.2) * k, 0.3 * k))}


def sock_layout(g):
    k = 1 / 0.62
    return {"sock": (k, (0.5, 0.025 * k))}


def write_layout(path, g):
    lay = sweater_layout(g)
    s = lay["back"][0]
    out = {
        "note": "Where things lie on the sweater's texture, 0 to 1, v up. The goalie's sweater is the same cut, 1.08 times as large, on the same places.",
        "goalie_size": 1.08,
        "islands": {},
    }
    r = lambda v: round(float(v), 5)
    for name, front in (("back", False), ("front", True)):
        u, v = lay[name][1]
        y = lambda m: r(v + m * s)
        top = g.long - (g.drop if front else g.back)
        end = y(-g.ahead if front else 0)
        out["islands"][name] = {
            "rect": [r(u - g.wide * s), end, r(u + g.wide * s), y(g.long)],
            "texels_per_meter": r(s * 1024), "center": r(u), "hem": end, "collar": y(top),
            "number": y(top - 0.115) if front else y(top - 0.195), "yoke": y(g.long - g.slope - 0.115),
            "shoulder_tip": y(g.long - g.slope), "armpit": y(g.long - g.slope - g.armhole),
        }
    seam = g.half - J["leftUpperArm"][0]  # the dropped seam lies this far down the arm
    for key, name in (("rightSleeve", "right"), ("leftSleeve", "left")):
        u, v = lay[name][1]
        y = lambda m: r(v - m * s)
        out["islands"][key] = {
            "rect": [r(u - g.armhole * s), y(g.sleeve), r(u + g.armhole * s), y(0)],
            "texels_per_meter": r(s * 1024), "center": r(u), "cuff": y(g.sleeve), "elbow": y(0.30 + 0.015 - seam), "shoulder": y(0), "number": y(0.036),
            "cuff_half_width": r(g.cuff * s),
        }
    sock = Sock()
    k, (u, v) = sock_layout(sock)["sock"]
    out["sock"] = {
        "note": "u around the leg, 0.5 in front; v along it.", "texels_per_meter": r(k * 2048), "bottom": r(v), "knee": r(v + (0.44 - sock.low) * 1.03 * k),
        "top": r(v + (0.44 - sock.low + sock.high) * 1.03 * k),
        "bands": [[r(v + sock.along(a) * k), r(v + sock.along(b) * k)] for a, b in sock.BANDS],
    }
    with open(path, "w") as f:
        json.dump(out, f, indent=1)


# Baking. Everything is read off in the flat pattern, point for point; no rays between the meshes, so folds never miss each other.


def gpu(samples):
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.samples = samples
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = True
    s.cycles.device = "GPU"


def read_off(ob, size, values=None, samples=1, distance=0.1):
    """A map of the object on its own UVs: of values (one vector for each corner), or of how much light gets into its folds."""
    gpu(samples)
    im = bpy.data.images.new("read", size, size, float_buffer=True)
    im.colorspace_settings.name = "Non-Color"
    mat = bpy.data.materials.new("read")
    mat.use_nodes = True
    t = mat.node_tree
    n = t.nodes.new("ShaderNodeTexImage")
    n.image = im
    t.nodes.active = n
    if values is not None:
        old = ob.data.color_attributes.get("Read")
        if old:
            ob.data.color_attributes.remove(old)
        layer = ob.data.color_attributes.new("Read", "FLOAT_COLOR", "CORNER")
        layer.data.foreach_set("color", np.concatenate([values * 0.5 + 0.5, np.ones((len(values), 1))], 1).astype(np.float32).ravel())
        e, a = t.nodes.new("ShaderNodeEmission"), t.nodes.new("ShaderNodeVertexColor")
        a.layer_name = "Read"
        t.links.new(a.outputs[0], e.inputs[0])
        t.links.new(e.outputs[0], t.nodes["Material Output"].inputs[0])
    else:
        world = bpy.data.worlds.get("Fold") or bpy.data.worlds.new("Fold")
        world.light_settings.distance = distance
        bpy.context.scene.world = world
    keep = list(ob.data.materials)
    ob.data.materials.clear()
    ob.data.materials.append(mat)
    tools.only(ob)
    hidden = [o for o in bpy.context.scene.objects if o.type == "MESH" and o != ob and not o.hide_render]
    for o in hidden:
        o.hide_render = True
    bpy.ops.object.bake(type="AO" if values is None else "EMIT", margin=size // 64, margin_type="EXTEND")
    for o in hidden:
        o.hide_render = False
    ob.data.materials.clear()
    for m in keep:
        ob.data.materials.append(m)
    px = np.empty(size * size * 4, np.float32)
    im.pixels.foreach_get(px)
    bpy.data.images.remove(im)
    bpy.data.materials.remove(mat)
    px = px.reshape(size, size, 4)[..., :3]
    return px if values is None else px * 2 - 1


def corners(ob, tangents=False):
    m = ob.data
    if tangents:
        m.calc_tangents(uvmap="UVMap")
    n, t, s = np.empty(len(m.loops) * 3, np.float32), np.empty(len(m.loops) * 3, np.float32), np.empty(len(m.loops), np.float32)
    m.loops.foreach_get("normal", n)
    if tangents:
        m.loops.foreach_get("tangent", t)
        m.loops.foreach_get("bitangent_sign", s)
        m.free_tangents()
    return n.reshape(-1, 3), t.reshape(-1, 3), s


def blur(a, r):
    """A soft mean over r points each way, along both axes."""
    for axis in (0, 1):
        for _ in range(2):
            c = np.cumsum(np.concatenate([np.repeat(np.take(a, [0], axis), r + 1, axis), a, np.repeat(np.take(a, [-1], axis), r, axis)], axis), axis, dtype=np.float64)
            n = a.shape[axis]
            a = ((np.take(c, range(2 * r + 1, 2 * r + 1 + n), axis) - np.take(c, range(0, n), axis)) / (2 * r + 1)).astype(np.float32)
    return a


def noise(size, cell, seed):
    """Soft unevenness, -1 to 1, about `cell` of the square wide."""
    k = max(4, int(round(1 / cell)))
    g = np.random.default_rng(seed).normal(size=(k + 3, k + 3))
    t = np.linspace(0, k, size, endpoint=False)
    i, f = t.astype(int), t % 1
    f = f * f * (3 - 2 * f)
    rows = g[i] * (1 - f)[:, None] + g[i + 1] * f[:, None]
    return np.clip((rows[:, i] * (1 - f) + rows[:, i + 1] * f) * 0.6, -1, 1).astype(np.float32)


def groove(d, wide):
    return np.exp(-((d / wide) ** 2))


def stitch(d, run, wide=0.0009, every=0.0042):
    """A row of stitches along a line: d across it, run along it."""
    return groove(d, wide) * np.clip(np.cos(run / every * 2 * np.pi) * 1.6 + 0.4, 0, 1)


def grid(size, layout, panel, box):
    """The part of the square a panel's pattern box (meters) covers: slices, x and y there."""
    s, (u, v) = layout[panel]
    x0, y0, x1, y1 = box
    a, b = [int(np.clip(np.floor(c * size), 0, size)) for c in (u + x0 * s, u + x1 * s)]
    c, d = [int(np.clip(np.floor(e * size), 0, size)) for e in (v + y0 * s, v + y1 * s)]
    x = ((np.arange(a, b) + 0.5) / size - u) / s
    y = ((np.arange(c, d) + 0.5) / size - v) / s
    X, Y = np.meshgrid(x, y)
    return (slice(c, d), slice(a, b)), X.astype(np.float32), Y.astype(np.float32)


def worn_folds(X, Y, g):
    """Faint long folds that stay in a sweater's back where the drape pulls it flat: from the armholes down and in, and across the small of the back.

    Each: from (x, y) to (x, y) in shares of half the width and of the length, how far it bows (m), its height and width (m)."""
    folds = [
        (-0.93, 0.60, -0.38, 0.36, 0.020, 0.0040, 0.018), (-0.80, 0.70, -0.30, 0.58, 0.010, 0.0020, 0.014),
        (0.94, 0.58, 0.33, 0.40, -0.018, 0.0040, 0.019), (0.78, 0.71, 0.42, 0.55, -0.008, 0.0018, 0.013),
        (-0.62, 0.23, 0.12, 0.27, -0.014, 0.0022, 0.013), (0.70, 0.19, -0.05, 0.20, 0.012, 0.0024, 0.012),
    ]
    h, z = np.zeros_like(X), g.size
    for x0, y0, x1, y1, bow, high, wide in folds:
        a = np.array([x0 * g.half, y0 * g.long]) * z
        d = np.array([x1 * g.half, y1 * g.long]) * z - a
        long = np.hypot(*d)
        d /= long
        t = ((X - a[0]) * d[0] + (Y - a[1]) * d[1]) / long
        off = -(X - a[0]) * d[1] + (Y - a[1]) * d[0] - bow * z * 4 * t * (1 - t)
        on = np.clip(t / 0.25, 0, 1) * np.clip((1 - t) / 0.45, 0, 1)
        on = on * on * (3 - 2 * on)
        h += high * on * (groove(off, wide * z) - 0.55 * groove(off - 1.7 * wide * z, wide * z))
    return h


def sweater_seams(size, layout, g):
    """Height (meters) and thread: turned hems with a double row of stitches, seams at shoulders, armholes, sides and under the arms, a ribbed collar."""
    h, thread = np.zeros((size, size), np.float32), np.zeros((size, size), np.float32)
    z = g.size

    def hem(Y, X):
        e = Y - 0.022
        up = 0.0007 / (1 + np.exp(np.clip(e / 0.0006, -30, 30)))
        rows = stitch(Y - 0.0185, X) + stitch(Y - 0.0125, X + 0.002)
        return up - 0.0005 * rows, rows

    def seam(d, run):
        """Two edges sewn: a fine valley, the cloth a little raised beside it, one row of stitches."""
        row = stitch(np.abs(d) - 0.0055, run)
        return -0.0010 * groove(d, 0.0013) + 0.0006 * groove(np.abs(d) - 0.004, 0.0035) - 0.0004 * row, row

    pit = (g.long - g.slope - g.armhole) * z
    for name in ("front", "back"):
        end = -g.ahead * z if name == "front" else 0.0
        where, X, Y = grid(size, layout, name, (-g.wide * z, end - 0.012, g.wide * z, g.long * z))
        a, r = hem(Y - end, X)
        side = g.half * z * g.fuller((Y - end) / (pit - end) * g.NA) - np.abs(X)
        b, q = seam(side, Y)
        top = np.interp(X[0], np.linspace(-g.half * z, g.half * z, 600), g.top(np.linspace(-g.half * z, g.half * z, 600), name == "front")).astype(np.float32)
        c, p = seam(top[None] - Y, X)
        h[where] += a + b + c
        if name == "back":
            h[where] += worn_folds(X, Y, g)
        thread[where] += r + q * (Y > pit) + p
    for name in ("left", "right"):
        where, X, Y = grid(size, layout, name, (-g.armhole * z, -g.sleeve * z - 0.012, g.armhole * z, 0))
        a, r = hem(Y + g.sleeve * z, X)
        b, q = seam(-Y, X)
        t = np.clip(-Y / (g.sleeve * z), 0, 1)
        wide = np.interp(t[:, 0], np.linspace(0, 1, 200), -g.sleeve_flat(np.zeros(200), np.linspace(0, 1, 200) * g.NS)[0])[:, None]
        c, p = seam(wide - np.abs(X), Y)
        h[where] += a + b + c
        thread[where] += r + q
    for name in ("collarFront", "collarBack"):
        where, X, Y = grid(size, layout, name, (-0.19, -0.004, 0.19, g.collar * z + 0.012))
        h[where] += 0.00035 * np.cos(X / 0.0036 * 2 * np.pi) * (Y > 0.003) - 0.0008 * groove(Y - g.collar * z * 0.5, 0.0012) - 0.0010 * groove(Y, 0.0015)
        thread[where] += 0.6 * stitch(Y - 0.004, X)
    return h, np.clip(thread, 0, 1)


def pants_seams(size, layout, g):
    h, thread = np.zeros((size, size), np.float32), np.zeros((size, size), np.float32)
    for s in ("left", "right"):
        where, X, Y = grid(size, layout, s, (-g.leg / 2, -0.060, g.leg / 2, 0.66))
        # The outside seam runs up the middle of each half; the stripe's edges, the hem and the crotch's gusset are sewn on both sides.
        m = 1 if s == "left" else -1
        rows = np.linspace(0, g.NJ, 300)
        mid, front, back = (g.flat(np.full(300, c), rows, s == "left") for c in (g.NP / 2, 0, g.NP))
        along = lambda c: np.interp(Y[:, 0], c[1], c[0]).astype(np.float32)[:, None]
        run = Y + 0.0
        d_mid = np.abs(X - along(mid))
        half = np.interp(Y[:, 0], mid[1], np.abs(g.flat(np.full(300, g.NP / 2 + 1), rows, True)[0] - g.flat(np.full(300, g.NP / 2), rows, True)[0])).astype(np.float32)[:, None]
        edge = d_mid - half
        row = stitch(np.abs(edge) - 0.004, run)
        h[where] += -0.0014 * groove(edge, 0.0016) + 0.0006 * (edge < 0) * groove(edge, 0.02) - 0.0005 * row
        e = g.flat(np.linspace(0, g.NP, 300), np.zeros(300), s == "left")
        order = np.argsort(e[0])
        E = Y - np.interp(X[0], e[0][order], e[1][order]).astype(np.float32)
        hem = stitch(E - 0.028, X) + stitch(E - 0.021, X)
        h[where] += 0.0011 / (1 + np.exp(np.clip((E - 0.031) / 0.0007, -30, 30))) - 0.0006 * hem
        d_front, d_back = (X - along(front)) * m, (along(back) - X) * m
        ends = 0
        for d in (d_front, d_back):
            q = stitch(d - 0.006, run)
            h[where] += -0.0016 * groove(d, 0.0018) - 0.0004 * q
            ends = ends + q
        # A zip on the inside of each leg, from the hem up, under a flap.
        zipped = (d_front > 0.0) & (Y < 0.21) & (E > 0.03)
        flap = d_front - 0.055
        z_row = stitch(flap + 0.004, run) * zipped
        teeth = groove(flap - 0.004, 0.003) * np.sign(np.cos(run / 0.0032 * 2 * np.pi)) * zipped
        h[where] += zipped * (-0.0018 * groove(flap, 0.0014) + 0.0008 * (flap < 0) * groove(flap, 0.02)) + 0.0004 * teeth - 0.0004 * z_row
        # Seams between the pads: one across the thigh in front, one below the seat.
        across = Y - (0.41 + 0.03 * np.cos((X - along(mid)) / g.leg * 2 * np.pi))
        far = np.clip((np.abs(X - along(mid)) - 0.04) / 0.01, 0, 1)
        z2 = stitch(np.abs(across) - 0.004, X)
        h[where] += far * (-0.0014 * groove(across, 0.0018) - 0.0004 * z2)
        # The nylon's weave.
        h[where] += 0.00002 * (np.cos(X / 0.0026 * 2 * np.pi) + np.cos(Y / 0.0026 * 2 * np.pi))
        thread[where] += row + hem + ends + z_row + far * z2
    return h, np.clip(thread, 0, 1)


def sock_seams(size, layout, g):
    """Knit: fine ribs along the leg, two layers of clear tape above the ankle and below the knee, a seam behind."""
    where, X, Y = grid(size, layout, "sock", (-0.26, 0, 0.26, 0.53))
    h, tape = np.zeros((size, size), np.float32), np.zeros((size, size), np.float32)
    rows = np.linspace(0, g.NL, 300)
    a, y = g.flat(np.full(300, g.NR), rows)
    wide = np.interp(Y[:, 0], y, a)[:, None]
    turn = X / wide  # -1 to 1 around
    bands = [(0.045, 0.024), (0.063, 0.022), (0.232, 0.026), (0.249, 0.024)]
    on = np.zeros_like(X)
    for k, (at, w) in enumerate(bands):
        e = np.abs(Y - at - 0.002 * np.sin(turn * np.pi + k * 1.7) - 0.0006 * np.sin(turn * 23 + k)) - w / 2
        edge = 1 / (1 + np.exp(np.clip(e / 0.0004, -30, 30)))
        on = np.maximum(on, edge)
        h[where] += 0.0004 * edge
    rib = np.cos(turn * np.pi * 96)
    knit = np.cos(Y / 0.0021 * 2 * np.pi + (rib > 0) * np.pi)
    h[where] += (0.00018 * rib + 0.00004 * knit) * (1 - 0.8 * on)
    h[where] += -0.0010 * groove(wide - np.abs(X), 0.002)
    tape[where] = on
    return h, tape


def save_png(path, a):
    size = a.shape[0]
    im = bpy.data.images.new("out", size, size)
    im.colorspace_settings.name = "Non-Color"
    px = np.ones((size, size, 4), np.float32)
    px[..., : a.shape[2]] = np.clip(a, 0, 1)
    im.pixels.foreach_set(px.ravel())
    im.filepath_raw, im.file_format = path, "PNG"
    im.save()
    bpy.data.images.remove(im)


def maps(low, high, out, size, seams, layout, garment, texels, look):
    """The three maps of a garment, written to <out>_color, _normal, _orm.

    texels: per meter at this size. look(ao, thread, uneven): (color 0 to 1 as seen, roughness)."""
    n_high = read_off(high, size, corners(high)[0])
    n, t, s = corners(low, tangents=True)
    N, T = read_off(low, size, n), read_off(low, size, t)
    sign = float(np.sign(np.median(s)))
    N /= np.maximum(np.linalg.norm(N, axis=2, keepdims=True), 1e-6)
    T -= N * (T * N).sum(2, keepdims=True)
    T /= np.maximum(np.linalg.norm(T, axis=2, keepdims=True), 1e-6)
    B = np.cross(N, T) * sign
    m = np.stack([(n_high * T).sum(2), (n_high * B).sum(2), (n_high * N).sum(2)], 2)
    del N, T, B, n_high
    m /= np.maximum(np.linalg.norm(m, axis=2, keepdims=True), 1e-6)
    height, thread = seams(size, layout, garment)
    dv, du = np.gradient(height * texels)
    # The seams' slopes on top of the folds.
    z = np.maximum(m[..., 2], 0.25)
    m = np.stack([m[..., 0] / z - du, m[..., 1] / z - dv, np.ones_like(z)], 2)
    m /= np.linalg.norm(m, axis=2, keepdims=True)
    save_png(out + "_normal.png", m * 0.5 + 0.5)
    ao = blur(read_off(high, size // 2, samples=96)[..., :1], 2)[..., 0].repeat(2, 0).repeat(2, 1)
    color, rough = look(ao, thread, noise(size, 0.05, 3) * 0.6 + noise(size, 0.012, 4) * 0.4)
    save_png(out + "_color.png", np.repeat(color[..., None], 3, 2))
    save_png(out + "_orm.png", np.stack([ao, rough, np.zeros_like(ao)], 2))


LOOK = {
    "sweater": lambda ao, thread, n: (0.955 * (0.86 + 0.14 * ao) * (1 - 0.13 * thread) + 0.012 * n, 0.74 + 0.05 * n + 0.08 * thread),
    "pants": lambda ao, thread, n: (0.93 * (0.84 + 0.16 * ao) * (1 - 0.12 * thread) + 0.03 * n, 0.78 + 0.05 * n + 0.06 * thread),
    "sock": lambda ao, tape, n: (0.95 * (0.84 + 0.16 * ao) * (1 - 0.05 * tape) + 0.015 * n, 0.88 - 0.62 * tape + 0.04 * n),
}
