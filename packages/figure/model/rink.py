"""The rink as one GLB with a plain skin: ice, boards, glass, nets, benches, goals and a simple hall.

  blender -t 5 -b --factory-startup -P rink.py [-- look [film-skin-folder]]

Built in feet as the film's records have them (x 0 to 200 along the rink, y 0 to 85 across with 0 at the camera's side, z up), written in
meters: +X along the rink, +Y up, +Z toward the camera's side, the origin in the middle of the ice. The heights and places are measured from
the film (rink_skin.py writes them to skin.json). The film's own skin has the same layout: a page puts ice.webp, boards.webp and arena.webp
in place of the base color maps of the materials ice, boards and wall, and the colors of skin.json on rail.
"""
import json, math, os, subprocess, sys

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import tools as T

OUT = os.path.join(HERE, "..", "assets", "rink.glb")
PLAIN = os.path.join(T.WORK, "parts", "rink", "plain")
FT = 0.3048
LONG, WIDE, R = 200.0, 85.0, 28.0
KICK, TOP, GLASS = 0.52, 3.40, 8.48  # kick plate, top of the rail, top of the glass at the far side and the ends
NEAR_GLASS, NEAR_POST = 8.85, 8.0
NET = 20.7
SEEN = math.pi * R * 2 + 2 * (WIDE - 2 * R) + LONG - 2 * R
WHOLE = SEEN + LONG - 2 * R
BENCHES = ((57.4, 87.4), (112.6, 142.6))  # open boards, no glass
BOXES = (95.3, 104.7)  # between the benches: penalty box, scorers, penalty box
HALL = dict(left=-27.0, right=227.0, near=-14.0, far=100.0, top=32.0)
TRUSS = dict(every=10.9, bottom=23.6, top=31.4)
LAMPS = [(101.6 + 14.8 * i, -2.3 + 29.7 * j, 22.0) for i in (-7, -5, -3, -1, 1, 3, 5, 7) for j in range(4)]
DUCT = (17.0, 27.4, 2.0)  # across, up, radius


def world(p):
    p = np.asarray(p, float)
    return np.stack([(p[..., 0] - LONG / 2) * FT, (p[..., 1] - WIDE / 2) * FT, p[..., 2] * FT], -1)


def around(s):
    """Point and outward direction on the board line, s feet from (28, 0) by the left end, the far side and the right end."""
    s = s % WHOLE
    q = math.pi * R / 2
    for long, f in (
        (q, lambda t: (R - R * math.sin(t / R), R - R * math.cos(t / R), -math.sin(t / R), -math.cos(t / R))),
        (WIDE - 2 * R, lambda t: (0, R + t, -1, 0)),
        (q, lambda t: (R - R * math.cos(t / R), WIDE - R + R * math.sin(t / R), -math.cos(t / R), math.sin(t / R))),
        (LONG - 2 * R, lambda t: (R + t, WIDE, 0, 1)),
        (q, lambda t: (LONG - R + R * math.sin(t / R), WIDE - R + R * math.cos(t / R), math.sin(t / R), math.cos(t / R))),
        (WIDE - 2 * R, lambda t: (LONG, WIDE - R - t, 1, 0)),
        (q, lambda t: (LONG - R + R * math.cos(t / R), R - R * math.sin(t / R), math.cos(t / R), -math.sin(t / R))),
        (LONG - 2 * R, lambda t: (LONG - R - t, 0, 0, -1)),
    ):
        if s <= long + 1e-9:
            x, y, nx, ny = f(s)
            return np.array([x, y, 0.0]), np.array([nx, ny, 0.0])
        s -= long


def near_s(x):
    return SEEN + LONG - R - x


FAR_A = math.pi * R + WIDE - 2 * R  # where the far straight begins and ends
FAR_B = FAR_A + LONG - 2 * R
SIDES = {"Ends": [(0, FAR_A), (FAR_B, SEEN)], "Far": [(FAR_A, FAR_B)], "Near": [(SEEN, WHOLE)]}


TEXTURED = {"ice", "boards", "netting", "goalNet", "wall", "roof"}


class Build:
    """One object made of flat or smooth pieces, each with a material."""

    def __init__(self, name, parent=None):
        self.name, self.parent, self.v, self.f, self.uv, self.uv2, self.mat, self.smooth, self.mats = name, parent, [], [], [], [], [], [], []

    def grid(self, points, material, uv=None, smooth=True, flip=False, uv2=None):
        """points: [rows, columns, 3] in feet. uv the same, top left is 0, 0."""
        p = np.asarray(points, float)
        r, c = p.shape[:2]
        base = len(self.v)
        self.v += list(world(p.reshape(-1, 3)))
        u = np.zeros((r, c, 2)) if uv is None else np.asarray(uv, float)
        w = u if uv2 is None else np.asarray(uv2, float)
        if material not in self.mats:
            self.mats.append(material)
        for i in range(r - 1):
            for j in range(c - 1):
                q = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]
                if flip:
                    q = q[::-1]
                self.f.append([base + a * c + b for a, b in q])
                self.uv += [(u[a, b, 0], 1 - u[a, b, 1]) for a, b in q]
                self.uv2 += [(w[a, b, 0], 1 - w[a, b, 1]) for a, b in q]
                self.mat.append(self.mats.index(material))
                self.smooth.append(smooth)

    def quad(self, a, b, c, d, material, uv=None):
        """Seen from the side where a, b, c, d run against the clock."""
        self.grid([[a, b], [d, c]], material, None if uv is None else [[uv[0], uv[1]], [uv[3], uv[2]]], smooth=False)

    def box(self, at, along, out, up, material, faces="ftblre"):
        """A block from a corner and three edges. faces: front (against out), back, top, bottom (e), left, right."""
        o, a, n, u = [np.asarray(v, float) for v in (at, along, out, up)]
        if np.dot(np.cross(a, n), u) < 0:
            o, a = o + a, -a
        P = lambda i, j, k: o + a * i + n * j + u * k
        for f, q in {"f": ((0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)), "b": ((1, 1, 0), (0, 1, 0), (0, 1, 1), (1, 1, 1)), "t": ((0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)),
                     "e": ((0, 1, 0), (1, 1, 0), (1, 0, 0), (0, 0, 0)), "l": ((0, 1, 0), (0, 0, 0), (0, 0, 1), (0, 1, 1)), "r": ((1, 0, 0), (1, 1, 0), (1, 1, 1), (1, 0, 1))}.items():
            if f in faces:
                self.quad(*[P(*c) for c in q], material)

    def bar(self, a, b, w, material, h=None):
        """A square bar from a to b, open at its ends."""
        a, b = np.asarray(a, float), np.asarray(b, float)
        d = (b - a) / np.linalg.norm(b - a)
        s = np.cross(d, (0, 0, 1) if abs(d[2]) < 0.95 else (1, 0, 0))
        s /= np.linalg.norm(s)
        t = np.cross(s, d)
        s, t = s * w / 2, t * (h or w) / 2
        ring = [-s - t, s - t, s + t, -s + t]
        for i in range(4):
            j = (i + 1) % 4
            self.quad(a + ring[i], a + ring[j], b + ring[j], b + ring[i], material)

    def tube(self, path, r, material, sides=8, closed=False):
        path = np.asarray(path, float)
        n = len(path)
        d = np.gradient(path, axis=0) if not closed else np.roll(path, -1, 0) - np.roll(path, 1, 0)
        d /= np.linalg.norm(d, axis=1, keepdims=True)
        side = np.cross(d[0], (0, 0, 1) if abs(d[0][2]) < 0.9 else (0, 1, 0))
        rows = []
        for i in range(n):
            side = side - d[i] * np.dot(side, d[i])
            side /= np.linalg.norm(side)
            up = np.cross(d[i], side)
            a = np.linspace(0, 2 * math.pi, sides + 1)
            rows.append(path[i] + r * (np.cos(a)[:, None] * side + np.sin(a)[:, None] * up))
        if closed:
            rows.append(rows[0])
        self.grid(rows, material, smooth=True, flip=True)

    def make(self, materials):
        ob = T.mesh(self.name, self.v, self.f, self.uv if TEXTURED & set(self.mats) else None)
        if any(m == "ice" for m in self.mats):
            layer = ob.data.uv_layers.new(name="Tile")
            layer.data.foreach_set("uv", np.asarray(self.uv2, np.float32).ravel())
        for m in self.mats:
            ob.data.materials.append(materials[m])
        ob.data.polygons.foreach_set("material_index", self.mat)
        ob.data.polygons.foreach_set("use_smooth", self.smooth)
        ob.data.update()
        ob.parent = self.parent
        return ob


def group(name, parent=None):
    o = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(o)
    o.parent = parent
    return o


# ---------------------------------------------------------------- materials
def materials(skin=None):
    pic = lambda n: os.path.join(skin if skin and os.path.exists(os.path.join(skin, n)) else PLAIN, n)
    out = {}

    def new(name, color=(1, 1, 1), rough=0.6, metal=0.0, map=None, alpha=None, normal=None, orm=None, cull=True, glow=None, cutout=False, unlit=False):
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        t = m.node_tree
        b = t.nodes["Principled BSDF"]
        b.inputs["Base Color"].default_value = (*[c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in color], 1)
        b.inputs["Roughness"].default_value, b.inputs["Metallic"].default_value = rough, metal
        m.use_backface_culling = cull

        def tex(path, plain=False, layer=None):
            n = t.nodes.new("ShaderNodeTexImage")
            n.image = T.image(path, plain)
            if layer:
                u = t.nodes.new("ShaderNodeUVMap")
                u.uv_map = layer
                t.links.new(u.outputs[0], n.inputs[0])
            return n

        if unlit:  # the hall's picture holds its own light
            t.nodes.remove(b)
            if map:
                n = tex(map)
            else:
                n = t.nodes.new("ShaderNodeRGB")
                n.outputs[0].default_value = (*[(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4) for c in color], 1)
            t.links.new(n.outputs[0], t.nodes["Material Output"].inputs[0])
            out[name] = m
            return
        if map:
            n = tex(map)
            t.links.new(n.outputs[0], b.inputs["Base Color"])
            if cutout:
                t.links.new(n.outputs[1], b.inputs["Alpha"])
        if alpha is not None:
            b.inputs["Alpha"].default_value = alpha
        if alpha is not None or cutout:
            m.surface_render_method = "BLENDED"
        if normal:
            n = t.nodes.new("ShaderNodeNormalMap")
            n.uv_map = "Tile"
            n.inputs["Strength"].default_value = 0.35
            t.links.new(tex(normal, True, "Tile").outputs[0], n.inputs["Color"])
            t.links.new(n.outputs[0], b.inputs["Normal"])
        if orm:
            s = t.nodes.new("ShaderNodeSeparateColor")
            t.links.new(tex(orm, True).outputs[0], s.inputs[0])
            t.links.new(s.outputs[1], b.inputs["Roughness"])
            t.links.new(s.outputs[2], b.inputs["Metallic"])
        if glow:
            b.inputs["Emission Color"].default_value = (1.0, 0.97, 0.92, 1)
            b.inputs["Emission Strength"].default_value = glow
        out[name] = m

    rail = (0.76, 0.10, 0.17)
    if skin:
        rail = json.load(open(os.path.join(skin, "skin.json")))["colors"]["rail"]
    new("ice", map=pic("ice.webp"), normal=pic("ice-normal.webp"), orm=pic("ice-rough.webp"))
    new("boards", map=pic("boards.webp"), rough=0.35)
    new("back", (0.62, 0.64, 0.66), 0.6)
    new("rail", rail, 0.4)
    new("glass", (0.80, 0.93, 0.90), 0.04, alpha=0.11, cull=False)
    new("glassEdge", (0.20, 0.34, 0.30), 0.15, alpha=0.75, cull=False)
    new("post", (0.80, 0.81, 0.82), 0.38, 0.35)
    new("postNear", (0.56, 0.57, 0.59), 0.35, 0.5)
    new("seam", (0.30, 0.31, 0.32), 0.7)
    new("netting", map=pic("net.webp"), rough=0.9, cutout=True, cull=False)
    new("rope", (0.86, 0.86, 0.85), 0.8)
    new("rubber", (0.115, 0.12, 0.125), 0.92)
    new("seat", (0.72, 0.13, 0.17), 0.5)
    new("goalRed", (0.80, 0.07, 0.10), 0.3)
    new("goalWhite", (0.93, 0.935, 0.94), 0.35)
    new("goalPad", (0.93, 0.93, 0.92), 0.75, cull=False)
    new("goalNet", map=pic("goal-net.webp"), rough=0.9, cutout=True, cull=False)
    new("wall", map=pic("arena.webp"), unlit=True)
    new("wallPlain", (0.28, 0.285, 0.30), unlit=True)
    new("roof", map=pic("roof.webp"), rough=0.8, cull=False)
    new("steel", (0.86, 0.87, 0.87), 0.55)
    new("lampBody", (0.70, 0.71, 0.72), 0.45, 0.2)
    new("lamp", (1, 1, 1), 0.5, glow=12)
    return out


# ---------------------------------------------------------------- ice and boards
def ice():
    b = Build("ice")
    n = 20
    # a fan of strips: rows across the rink follow the round corners
    xs = [R - R * math.cos(i / n * math.pi / 2) for i in range(n + 1)] + [LONG / 2] + [LONG - R + R * math.sin(i / n * math.pi / 2) for i in range(n + 1)]
    rows = []
    for x in xs:
        d = max(R - min(x, LONG - x), 0)
        y0 = R - math.sqrt(max(R * R - d * d, 0))
        rows.append([(x, y0 + (WIDE - 2 * y0) * k / 4, 0) for k in range(5)])
    p = np.array(rows)
    p[:, :, 1] = np.clip(p[:, :, 1], 0, WIDE)
    b.grid(p, "ice", np.stack([p[..., 0] / LONG, 1 - p[..., 1] / WIDE], -1), smooth=True, flip=True, uv2=np.stack([p[..., 0] / 16, 1 - p[..., 1] / 16], -1))
    return b


def cuts(a, b):
    """Places along a stretch of the board line: close in corners, few on straights, always one where the boards' picture changes its row."""
    q = math.pi * R / 2
    joints = [0, q, q + WIDE - 2 * R, FAR_A, SEEN / 2, FAR_B, FAR_B + q, FAR_B + q + WIDE - 2 * R, SEEN, WHOLE]
    s = []
    for i, (u, v) in enumerate(zip(joints[:-1], joints[1:])):
        curved = i in (0, 2, 5, 7)
        s += list(np.linspace(u, v, 15 if curved else 2))
    return sorted({round(v, 6) for v in s if a - 1e-6 <= v <= b + 1e-6} | {a, b})


def ring(b, a, z, profile, material, sheet=False, smooth=True, flip=False):
    """Sweeps a profile [(out, z), ...] along the board line from a to z."""
    parts = [(a, z)] if not (sheet and a < SEEN / 2 < z) else [(a, SEEN / 2), (SEEN / 2, z)]
    for lo, hi in parts:
        s = cuts(lo, hi)
        at = [around(min(v, WHOLE - 1e-6)) for v in s]
        rows = [[p + n * o + (0, 0, h) for p, n in at] for o, h in profile]
        uv = None
        if sheet:
            row = min(int((lo + hi) / 2 // (SEEN / 2)), 2)
            uv = [[(v / (SEEN / 2) - row, (row + min(max(1 - h / 3.5, 0.004), 0.996)) / 3) for v in s] for _, h in profile]
        b.grid(rows, material, uv, smooth=smooth, flip=flip)


def boards(root):
    out = []
    groups = {n: group(n, root) for n in ("boards", "kick", "rail", "posts")}
    for side, spans in SIDES.items():
        w, k, r = Build("boards" + side, groups["boards"]), Build("kick" + side, groups["kick"]), Build("rail" + side, groups["rail"])
        for a, z in spans:
            ring(w, a, z, [(0, TOP - 0.07), (0, KICK - 0.03)], "boards", sheet=True, flip=True)
            ring(w, a, z, [(0.33, 0), (0.33, TOP - 0.07)], "back", flip=True)
            ring(k, a, z, [(0, KICK), (-0.045, KICK - 0.03), (-0.045, 0)], "boards", sheet=True, smooth=True, flip=True)
            ring(r, a, z, [(-0.06, TOP - 0.10), (-0.06, TOP - 0.02), (-0.03, TOP), (0.39, TOP), (0.42, TOP - 0.02), (0.42, TOP - 0.10), (-0.06, TOP - 0.10)][::-1], "rail", smooth=False, flip=True)
        # doors, as seams in the boards
        doors = {"Far": [(256.9, 259.98)], "Near": [(near_s(x + 1.4), near_s(x - 1.4)) for x in (60.5, 84.0, 90.5, 109.5, 116.0, 139.5)], "Ends": []}[side]
        for a, z in doors:
            for s in (a, z):
                p, n = around(s)
                t = np.array([-n[1], n[0], 0]) * 0.025
                w.quad(p - n * 0.006 - t + (0, 0, KICK), p - n * 0.006 + t + (0, 0, KICK), p - n * 0.006 + t + (0, 0, TOP - 0.1), p - n * 0.006 - t + (0, 0, TOP - 0.1), "seam")
                w.quad(p - n * 0.006 - t + (0, 0, TOP - 0.1), p - n * 0.006 + t + (0, 0, TOP - 0.1), p - n * 0.006 + t + (0, 0, KICK), p - n * 0.006 - t + (0, 0, KICK), "seam")
        out += [w, k, r]
    return out, groups["posts"]


# ---------------------------------------------------------------- glass, posts, net
def post_places():
    """Posts stand 4 ft apart, closer where a corner or a door begins, as in the film."""
    left = list(np.arange(1.6, 46, 4.02)) + list(np.arange(48.22, 68.5, 3.96)) + list(np.arange(70.46, FAR_A - 2, 4.04))
    far = list(np.arange(118.99, 256, 3.99)) + [256.9, 259.98]
    right = [v for v in np.arange(263.99, SEEN + 0.5, 4.02)]
    line = left + far + right
    near = [near_s(x) for x in (LONG - 32, LONG - 36, LONG - 40, LONG - 44, LONG - 48, LONG - 52, 144.4, BENCHES[1][1])]
    middle = [near_s(x) for x in (114.2, 112.0, 107.9, BOXES[1], BOXES[0], 92.1, 88.0, 85.8)]
    last = [near_s(x) for x in (BENCHES[0][0], 55.6, 52, 48, 44, 40, 36, 32)]
    return line, near, middle, last


def glass(root_posts):
    line, near, middle, last = post_places()
    out = []
    runs = {"Ends": [], "Far": [], "Near": [near, middle, last]}
    left = [s for s in line if s < FAR_A] + [118.99]
    far = [s for s in line if FAR_A <= s <= FAR_B]
    right = [far[-1]] + [s for s in line if s > FAR_B]
    runs["Ends"] = [[last[-1] - WHOLE] + left, right + [near[0]]]
    runs["Far"] = [far]
    for side, lists in runs.items():
        g, p = Build("glass" + side), Build("posts" + side, root_posts)
        high = NEAR_GLASS if side == "Near" else GLASS
        tall = NEAR_POST if side == "Near" else GLASS + 0.06
        for i, run in enumerate(lists):
            at = [around(s) for s in run]
            for (a, na), (b, nb) in zip(at[:-1], at[1:]):
                a, b = a + na * 0.18, b + nb * 0.18
                d = (b - a) / np.linalg.norm(b - a)
                n = np.array([d[1], -d[0], 0]) * 0.02
                a, b = a + d * 0.06, b - d * 0.06
                h0, h1 = np.array([0, 0, TOP]), np.array([0, 0, high])
                g.quad(a + h0, b + h0, b + h1, a + h1, "glass")
                g.quad(a + h1 - n, b + h1 - n, b + h1 + n, a + h1 + n, "glassEdge")
                for e, s in ((a, -1), (b, 1)):
                    if side == "Near":
                        g.quad(e + h0 - n, e + h0 + n, e + h1 + n, e + h1 - n, "glassEdge")
            shared = {"Ends": slice(1, -1), "Far": slice(None), "Near": slice(None)}[side]
            w, d = (0.2, 0.26) if side == "Near" else (0.13, 0.2)
            for q, n in at[shared]:
                t = np.array([-n[1], n[0], 0])
                p.box(q + n * (0.18 - d / 2) - t * w / 2 + (0, 0, TOP - 0.02), t * w, n * d, (0, 0, tall - TOP), "postNear" if side == "Near" else "post", "ftblr")
            if side == "Near":  # the padded ends at the open benches
                ends = {0: [-1], 1: [0, -1], 2: [0]}[i]
                for e in ends:
                    q, n = at[e]
                    c = q + n * 0.05
                    p.tube([c + (0, 0, TOP + 0.02), c + (0, 0, TOP + 0.05), c + (0, 0, NEAR_POST - 0.35), c + (0, 0, NEAR_POST - 0.3)], 0.17, "rail", 8)
        out += [g, p]
    b = Build("netting")
    a, z = 18.0, SEEN - 18.0
    s = [v for v in cuts(a, z)]
    at = [around(v) for v in s]
    b.grid([[q + n * 0.3 + (0, 0, h) for q, n in at] for h in (NET, GLASS - 0.1)], "netting", [[(v / 1.333, h / 1.333) for v in s] for h in (0, NET - GLASS + 0.1)], smooth=True, flip=True)
    b.tube([q + n * 0.3 + (0, 0, NET) for q, n in at], 0.035, "rope", 4)
    out.append(b)
    return out


def benches():
    b = Build("benches")
    back = -5.6
    a, z = BENCHES[0][0], BENCHES[1][1]
    b.quad((a, back, 0.25), (z, back, 0.25), (z, -0.33, 0.25), (a, -0.33, 0.25), "rubber")
    b.box((a, back - 0.3, 0), (z - a, 0, 0), (0, 0.3, 0), (0, 0, TOP - 0.05), "back", "fblr")
    b.box((a, back - 0.36, TOP - 0.08), (z - a, 0, 0), (0, 0.42, 0), (0, 0, 0.08), "rail")
    for x in (a, BENCHES[0][1], BENCHES[1][0], z):  # white walls between them, with the same rail
        b.box((x - 0.12, back, 0.25), (0.24, 0, 0), (0, -0.33 - back, 0), (0, 0, TOP - 0.33), "back", "fblr")
        b.box((x - 0.19, back, TOP - 0.08), (0.38, 0, 0), (0, -0.33 - back, 0), (0, 0, 0.08), "rail")
    for x in BOXES:  # glass between the penalty boxes and the scorers
        b.box((x - 0.05, back, 0.25), (0.1, 0, 0), (0, -0.33 - back, 0), (0, 0, TOP - 0.3), "back", "fbtlr")
        for f in (0, 1):
            y0, y1 = back + 0.1, -0.35
            c = [(x, y0, TOP), (x, y1, TOP), (x, y1, NEAR_POST), (x, y0, NEAR_POST)]
            if f == 0:
                b.quad(*c, "glass")
        b.box((x - 0.02, back + 0.1, NEAR_POST), (0.04, 0, 0), (0, 5.15, 0), (0, 0, 0.02), "glassEdge", "t")
    for x0, x1 in BENCHES:
        b.box((x0 + 1.5, back + 0.3, 1.55), (x1 - x0 - 3, 0, 0), (0, 1.0, 0), (0, 0, 0.14), "seat")
        for x in np.linspace(x0 + 2.5, x1 - 2.5, 5):
            b.box((x, back + 0.65, 0.25), (0.15, 0, 0), (0, 0.3, 0), (0, 0, 1.3), "post", "fblr")
    for x0, x1 in ((BENCHES[0][1] + 0.6, BOXES[0] - 0.6), (BOXES[1] + 0.6, BENCHES[1][0] - 0.6)):
        b.box((x0, back + 0.3, 1.55), (x1 - x0, 0, 0), (0, 1.0, 0), (0, 0, 0.14), "seat")
        for x in (x0 + 0.5, x1 - 0.65):
            b.box((x, back + 0.65, 0.25), (0.15, 0, 0), (0, 0.3, 0), (0, 0, 1.3), "post", "fblr")
    b.box((BOXES[0] + 0.7, -2.0, 2.45), (BOXES[1] - BOXES[0] - 1.4, 0, 0), (0, 1.5, 0), (0, 0, 0.1), "goalWhite")  # the scorers' table
    for x in np.arange(a + 2, z, 6.0):  # glass behind the benches
        b.box((x - 0.1, back - 0.25, TOP - 0.02), (0.2, 0, 0), (0, 0.2, 0), (0, 0, NEAR_POST - TOP), "post", "ftblr")
        if x + 6 < z:
            b.quad((x + 0.1, back - 0.15, TOP), (x + 5.9, back - 0.15, TOP), (x + 5.9, back - 0.15, NEAR_POST), (x + 0.1, back - 0.15, NEAR_POST), "glass")
            b.quad((x + 0.1, back - 0.17, NEAR_POST), (x + 5.9, back - 0.17, NEAR_POST), (x + 5.9, back - 0.13, NEAR_POST), (x + 0.1, back - 0.13, NEAR_POST), "glassEdge")
    return b


# ---------------------------------------------------------------- the goal
def smooth_line(points, n):
    """A soft curve through points, n samples evenly spaced."""
    p = np.asarray(points, float)
    q = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    out = []
    for i in range(1, len(q) - 2):
        a, b, c, d = q[i - 1 : i + 3]
        for t in np.linspace(0, 1, 24, endpoint=False):
            out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t**3))
    out = np.array(out + [p[-1]])
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(out, axis=0), axis=1))]
    return np.stack([np.interp(np.linspace(0, s[-1], n), s, out[:, k]) for k in range(p.shape[1])], 1)


def goal():
    """The regulation goal: 6 by 4 ft inside, pipes of 2 3/8 in, 44 in deep at the ice. Goal line at x = 100, y = 42.5, mouth toward +x."""
    b = Build("goalLeft")
    r = 2.375 / 24
    at = lambda d, y, z: np.array([LONG / 2 - d, WIDE / 2 + y, z])
    Y, Z = 3 + r, 4 + r
    bend = [(math.sin(a), math.cos(a)) for a in np.linspace(0, math.pi / 2, 5)]
    c = 0.14
    frame = [at(0, -Y, 0), at(0, -Y, 1), at(0, -Y, Z - c - 0.02)] + [at(0, -Y + c - c * k, Z - c + c * s) for s, k in bend]
    frame += [at(0, 0, Z)] + [at(0, Y - c + c * s, Z - c + c * k) for s, k in bend] + [at(0, Y, Z - c - 0.02), at(0, Y, 1), at(0, Y, 0)]
    b.tube(frame, r, "goalRed", 12)
    deep = 44 / 12 - r
    half = [(0.06, 3.10), (0.75, 3.42), (1.55, 3.58), (2.35, 3.42), (3.0, 2.92), (3.42, 2.1), (deep - 0.02, 1.0), (deep, 0)]
    base = smooth_line(half + [(d, -y) for d, y in half[-2::-1]], 41)
    shelf = [(0.06, 3.10), (0.7, 3.06), (1.25, 2.72), (1.6, 2.05), (1.78, 1.0), (1.83, 0)]
    top = smooth_line(shelf + [(d, -y) for d, y in shelf[-2::-1]], 41)
    b.tube([at(d, y, r * 0.9) for d, y in base], r * 0.85, "goalWhite", 8)
    b.tube([at(d, y, Z) for d, y in top[::1]], r * 0.72, "goalWhite", 8)
    for y in (-0.55, 0.55):  # the two bars that hold the shelf up from behind
        i = int(np.argmin(np.abs(top[:, 1] - y) + (top[:, 0] < 1.2) * 9))
        j = int(np.argmin(np.abs(base[:, 1] - y) + (base[:, 0] < 2) * 9))
        t, e = top[i], base[j]
        b.tube(smooth_line([at(t[0], t[1], Z), at(t[0] + 0.55, y, 3.0), at(e[0] - 0.35, y, 1.2), at(e[0], e[1], r)], 9), r * 0.6, "goalWhite", 6)
    # the net hangs from the shelf, falls almost straight and runs out to the foot, a little loose between the bars
    rows, n = 12, len(top)
    s = np.linspace(0, 1, n)
    pts, uv = [], []
    for i in range(rows + 1):
        v = i / rows
        w = 0.35 * v + 0.65 * v**2.6
        loose = 0.13 * math.sin(math.pi * min(v * 1.1, 1)) * (0.6 + 0.4 * np.abs(np.sin(3 * math.pi * s)))
        p = top * (1 - w) + base * w
        m = np.gradient(p, axis=0)
        inward = np.stack([-m[:, 1], m[:, 0]], 1)
        inward /= np.linalg.norm(inward, axis=1, keepdims=True)
        toward = np.array([1.0, 0]) - p
        inward *= np.sign((inward * toward).sum(1, keepdims=True))
        p = p + inward * (loose * np.sin(math.pi * np.clip(s * 6, 0, 0.5)) * np.sin(math.pi * np.clip((1 - s) * 6, 0, 0.5)))[:, None]
        z = Z * (1 - v) + 0.05 * v
        pts.append([at(d, y, z) for d, y in p])
        uv.append([(k * 8.6, v * 4.6) for k in s])
    b.grid(pts, "goalNet", uv)
    pts, uv = [], []
    for i in range(6):
        v = i / 5
        line = []
        for d, y in top:
            sag = 0.16 * math.sin(math.pi * v) * (1 - (y / 3.1) ** 2) ** 0.5 if abs(y) < 3.1 else 0
            line.append(at(d * v, np.clip(y, -3.1, 3.1) if i else y * 1.0, Z - sag))
        pts.append(line)
        uv.append([((p[1]) , (LONG / 2 - p[0])) for p in line])
    b.grid(pts, "goalNet", uv)
    # white canvas along the foot, and the lace that ties the net to the pipes
    b.grid([[at(max(d * k, 0.09), y * k, z) for d, y in base] for k, z in ((0.93, 0.78), (0.965, 0.42), (0.985, 0.03))], "goalPad")
    turns = np.arange(0, 1.0001, 1 / (54 * 5))
    P = np.array(frame)
    P = np.vstack([P[0] + (0, 0, 0.1), P[1:-1], P[-1] + (0, 0, 0.1)])
    long = np.r_[0, np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))]
    lace = np.stack([np.interp(turns * long[-1], long, P[:, k]) for k in range(3)], 1)
    d = np.gradient(lace, axis=0)
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    back = np.array([-1.0, 0, 0])
    side = np.cross(d, back)
    a = 2 * math.pi * turns * 54
    b.tube(lace + (r + 0.006) * (np.cos(a)[:, None] * back + np.sin(a)[:, None] * side), 0.011, "goalPad", 3)
    return b


# ---------------------------------------------------------------- the hall
def hall(root):
    H = HALL
    long, top = H["right"] - H["left"], H["top"]
    arena = group("arena", root)
    w = Build("walls", arena)
    v0, v1 = 0.002, 0.498
    w.quad((H["left"], H["far"], 0), (H["right"], H["far"], 0), (H["right"], H["far"], top), (H["left"], H["far"], top), "wall", [(0, v1), (1, v1), (1, v0), (0, v0)])
    e = 100 / long
    v0, v1 = 0.502, 0.998
    w.quad((H["left"], 0, 0), (H["left"], 100, 0), (H["left"], 100, top), (H["left"], 0, top), "wall", [(0.001, v1), (e, v1), (e, v0), (0.001, v0)])
    w.quad((H["right"], 100, 0), (H["right"], 0, 0), (H["right"], 0, top), (H["right"], 100, top), "wall", [(0.999, v1), (1 - e, v1), (1 - e, v0), (0.999, v0)])
    w.quad((H["left"], H["near"], 0), (H["left"], 0, 0), (H["left"], 0, top), (H["left"], H["near"], top), "wall", [(0.001, v1), (0.001, v1), (0.001, v0), (0.001, v0)])
    u = 1 - e + 0.001
    w.quad((H["right"], 0, 0), (H["right"], H["near"], 0), (H["right"], H["near"], top), (H["right"], 0, top), "wall", [(u, v1), (u, v1), (u, v0), (u, v0)])
    f = Build("floor", arena)
    f.quad((H["left"], H["near"], -0.06), (H["right"], H["near"], -0.06), (H["right"], H["far"], -0.06), (H["left"], H["far"], -0.06), "rubber")
    n = Build("wallNear", arena)
    n.quad((H["right"], H["near"], 0), (H["left"], H["near"], 0), (H["left"], H["near"], top), (H["right"], H["near"], top), "wallPlain")

    r = Build("roof")
    r.quad((H["left"], H["far"], top), (H["right"], H["far"], top), (H["right"], H["near"], top), (H["left"], H["near"], top), "roof", [(0, 0), (long / 2, 0), (long / 2, 114), (0, 114)])
    t = Build("trusses", "roof")
    lo, hi = TRUSS["bottom"], TRUSS["top"]
    ys = np.linspace(H["near"], H["far"], 15)
    for k in range(-11, 12):
        x = LONG / 2 + k * TRUSS["every"]
        if k == 0:
            t.bar((x, ys[0], lo + 0.4), (x, ys[-1], lo + 0.4), 0.5, "steel", 1.0)
            continue
        t.bar((x, ys[0], lo), (x, ys[-1], lo), 0.42, "steel", 0.36)
        t.bar((x, ys[0], hi), (x, ys[-1], hi), 0.42, "steel", 0.36)
        for i, (a, b) in enumerate(zip(ys[:-1], ys[1:])):
            m = (a + b) / 2
            t.bar((x, a, hi), (x, m, lo), 0.2, "steel")
            t.bar((x, m, lo), (x, b, hi), 0.2, "steel")
    y, z, rad = DUCT
    t.tube([(H["left"], y, z), (LONG / 2, y, z), (H["right"], y, z)], rad, "steel", 16)

    l = Build("lamps")
    for x, y, z in LAMPS:
        a = np.linspace(0, 2 * math.pi, 11)
        circle = lambda q, h: [(x + q * math.cos(t), y + q * math.sin(t), z + h) for t in a]
        l.grid([circle(0.02, 1.15), circle(0.3, 1.1), circle(0.36, 0.45), circle(0.62, 0.1), circle(0.62, 0.0)], "lampBody", smooth=True)
        l.grid([circle(0.62, 0.0), circle(0.001, 0.0)][::-1], "lamp", smooth=False)
        l.bar((x, y, z + 1.1), (x, y, hi), 0.06, "lampBody")
    return [w, f, n, r, t, l]


# ---------------------------------------------------------------- all of it
def build(skin=None):
    T.fresh()
    mats = materials(skin)
    root = group("rink")
    parts = [ice()]
    walls, posts = boards(root)
    parts += walls + glass(posts) + [benches()]
    parts += hall(root)
    made = {}
    for p in parts:
        p.parent = made[p.parent] if isinstance(p.parent, str) else p.parent or root
        made[p.name] = p.make(mats)
    g = goal()
    left = g.make(mats)
    left.parent = root
    right = bpy.data.objects.new("goalRight", left.data)  # the same mesh, turned round
    bpy.context.scene.collection.objects.link(right)
    right.parent = root
    left.location = ((11 - LONG / 2) * FT, 0, 0)
    right.location = ((189 - LONG / 2) * FT, 0, 0)
    right.rotation_euler = (0, 0, math.pi)


def export():
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", export_yup=True, export_image_format="AUTO", export_animations=False, export_materials="EXPORT", export_normals=True, export_tangents=False)
    print(f"rink.glb {os.path.getsize(OUT) / 1e6:.2f} MB")


def light():
    s = bpy.context.scene
    w = bpy.data.worlds.new("Hall")
    s.world = w
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.9, 0.95, 1, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 0.75
    for x, y, z in LAMPS:
        l = bpy.data.lights.new("lamp", "SPOT")
        l.energy, l.spot_size, l.spot_blend, l.shadow_soft_size = 1500, math.radians(140), 0.8, 0.2
        l.color = (1, 0.97, 0.93)
        o = bpy.data.objects.new("lamp", l)
        o.location = world((x, y, z - 0.1))
        s.collection.objects.link(o)


def look(name, skin=None):
    """Pictures for judging: the film camera's five cube faces, the blue line at ice level, the stands behind a goal, from above, a goal close by."""
    from mathutils import Matrix, Vector

    light()
    s = bpy.context.scene
    s.render.engine = "BLENDER_EEVEE"
    s.eevee.use_raytracing = True
    s.eevee.taa_render_samples = 24
    s.view_settings.view_transform = "Khronos PBR Neutral"
    s.view_settings.exposure = -0.75
    out = os.path.join(T.WORK, "look")
    cam = bpy.data.objects.new("Look", bpy.data.cameras.new("Look"))
    s.collection.objects.link(cam)
    s.camera = cam
    cam.data.clip_start, cam.data.clip_end = 0.05, 400
    want = os.environ.get("RINK_VIEWS", "film,blue,stands,above,goal").split(",")

    def shot(file, at, to=None, fov=60, size=(1600, 900), axes=None, hide=()):
        for o in s.objects:
            o.hide_render = any(o.name.startswith(h) for h in hide)
        cam.location = Vector(world(at))
        d = (Vector(world(to)) - cam.location) if to is not None else Vector(axes[0])
        cam.rotation_euler = d.to_track_quat("-Z", "Y").to_euler() if to is not None else Matrix((axes[1], axes[2], tuple(-c for c in axes[0]))).transposed().to_euler()
        cam.data.angle = math.radians(fov)
        s.render.resolution_x, s.render.resolution_y = size
        s.render.filepath = os.path.join(out, f"{name}-{file}.png")
        bpy.ops.render.render(write_still=True)
        print("LOOK", s.render.filepath)

    if "film" in want:
        eye = (100.3554, -5.3764, 15.0673)
        for n, f, r, u in (("front", (0, 1, 0), (1, 0, 0), (0, 0, 1)), ("left", (-1, 0, 0), (0, 1, 0), (0, 0, 1)), ("right", (1, 0, 0), (0, -1, 0), (0, 0, 1)),
                           ("up", (0, 0, 1), (1, 0, 0), (0, -1, 0)), ("down", (0, 0, -1), (1, 0, 0), (0, 1, 0))):
            shot("film-" + n, eye, fov=90, size=(1400, 1400), axes=(f, r, u))
    if "blue" in want:
        shot("blue", (70, 30, 5.2), (150, 50, 3.0), 70)
    if "stands" in want:
        shot("stands", (-14, 30, 16), (90, 44, 0), 62)
    if "above" in want:
        shot("above", (100, 42.5, 180), (100, 42.6, 0), 62, (1800, 820), hide=("roof", "trusses", "lamps", "netting"))
    if "goal" in want:
        shot("goal", (18.5, 49, 4.6), (10, 42.6, 1.6), 50, (1400, 1000))
        shot("foot", (13, 47.5, 1.6), (11, 45.5, 0.4), 45, (1000, 800))
        shot("goalback", (3.0, 36.5, 5.2), (10.5, 42.6, 1.6), 55, (1400, 1000))


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if not os.path.exists(os.path.join(PLAIN, "goal-net.webp")):
        subprocess.run(["uv", "run", "--no-project", "--with", "numpy", "--with", "scipy", "--with", "opencv-python-headless", "python", os.path.join(HERE, "rink_skin.py"), "plain", PLAIN], check=True)
    film = args[1] if len(args) > 1 else None
    build(film)
    if not film:
        T.counts()
        export()
        T.save("rink")
    if args and args[0] == "look":
        look("rink-film" if film else "rink-plain", film)
