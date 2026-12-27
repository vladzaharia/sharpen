"""The sticks: carbon shaft, taped blade, for a player who shoots right and one who shoots left, and the goalie's paddle sticks.

  blender -t 5 -b --factory-startup -P stick.py [-- --look]

In the plane of the blade: p runs from the heel toward the toe, q toward the blade's top edge, both from the heel joint; k runs up the
shaft from the heel to the butt. In the bind pose the shaft lies along -Y, so p = (+X -Y)/sqrt 2 and q = (+X +Y)/sqrt 2.

Which way the blade curves. A player who shoots right has the blade out at his right, toe pointing away from him, and shoots forward.
Held so, toe = east, top = up, forward = north, and north = top x toe. In the bind pose q x p = -Z. So the RIGHT stick is hollow toward -Z
and its toe comes forward to -Z; the LEFT one is its mirror and is hollow toward +Z. The face opens: the top edge leans away from the hollow.
"""
import os, sys
from collections import Counter

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import surface as sf
import tools
from rig import rig

SIZE = 1024 if "--draft" in sys.argv else 2048
OUT = os.path.join(tools.WORK, "parts", "stick")
LOOK = os.path.join(tools.WORK, "look", "stick-")
HEEL = np.array(rig()["joints"]["stickBlade"])
FLEX = rig()["joints"]["stickLower"][1] - HEEL[1]  # how far the flex joint is above the heel
S = 0.5**0.5
APART = 10000  # mm: the goalie's stick stands aside while both are made; also the jump of coordinates at a cut

# Edges in the plane, mm: `outer` from the shaft's back round the heel and along the ice, `inner` from the shaft's front to the top edge.
PLAYER = dict(
    long=1442, wide=30, thick=20, throat=(25.5, 14), start=120, curve=(6.4e-4, 70), open=13,
    outer=[(-93.9, 75.8), (-54, 36), (-27, 9.5), (-9, -9.5), (9, -24.5), (32, -33.5), (70, -36.5), (120, -37), (175, -36.5), (222, -35), (256, -30), (278, -20), (286.5, -11.5)],
    inner=[(-75.8, 93.9), (-41, 59.5), (-20, 41.5), (0, 32), (22, 29), (48, 29), (82, 31), (125, 33.5), (176, 35.5), (222, 36), (254, 32), (276, 22), (286, 12.5)],
    tip=(290, 0.5), core=(13.6, 8.6, 6.4, 4.6), tape=(20, 268), rows=26,
)
GOALIE = dict(
    long=1300, wide=30, thick=20, throat=(30, 20), start=760, curve=(3.0e-4, 90), open=8,
    outer=[(-548, 526.8), (-509, 487), (-484, 446), (-440, 393), (-250, 203), (-120, 73), (-48, 1), (-22, -22), (12, -39), (70, -45), (180, -46), (300, -44), (350, -37), (376, -23), (386.5, -13)],
    inner=[(-526.8, 548), (-487, 509), (-446, 484), (-393, 440), (-203, 250), (-73, 120), (-14, 63), (12, 47), (50, 41.5), (110, 42), (200, 44), (302, 45), (350, 38), (375, 24), (386, 14)],
    tip=(390, 0.5), core=(20, 14, 11, 8), tape=(8, 366), rows=30,
)


def ring(w, t, hollow=0.0, round=5):
    """The shaft's section, 12 points around from the middle of the outer narrow side: rounded corners, faces a hair hollow. mm: (across, normal)."""
    r = min(round, t * (0.32 if round < 6 else 0.42))
    c = r * (1 - np.sqrt(0.5))
    half = [(w / 2, 0), (w / 2 - c, t / 2 - c), (w / 2 - r, t / 2), (0, t / 2 - hollow), (r - w / 2, t / 2), (c - w / 2, t / 2 - c)]
    return np.array(half + [(-x, -y) for x, y in half])


def shaft(b, spec, name):
    """From the butt down to where the blade's piece begins. b runs along k in mm, a around in mm."""
    long, w, t = spec["long"], spec["wide"], spec["thick"]
    goalie = spec is GOALIE
    # Rows: distance from the heel, section, zone of the span below the row, slant of the row (a chevron's edge).
    knob = [(long, 24, 15), (long - 1.5, 32, 22), (long - 5, 36, 26), (long - 22, 36, 26), (long - 28, 33.4, 23.4)]
    rows = [(k, x, y, "grip", 0) for k, x, y in knob]
    g = 130 if not goalie else 110
    rows += [(long - 80, w + 2, t + 2, "grip", 0), (long - g, w + 1.8, t + 1.8, "grip", 0), (long - g - 0.8, w, t, "shaft", 0)]
    end = spec["start"]
    if goalie:
        plan = [(980, "shaft", 0), (870, "shaft", 0)]
    else:
        # The graphic: a long block, a gap, two slim bars, all cut on the same slant.
        plan = [(1190, "shaft", 0), (1070, "shaft", 0), (945, "shaftTrim", 14), (800, "shaftTrim", 14), (700, "shaft", 14), (686, "shaftTrim", 14), (672, "shaft", 14),
                (662, "shaftTrim", 14), (652, "shaft", 14), (560, "shaft", 0), (430, "shaft", 0), (310, "shaft", 0), (215, "shaft", 0)]
    rows += [(k, w, t, z, s) for k, z, s in plan] + [(end, *spec["throat"], "shaft", 0)]
    taper = lambda k, full, thin: thin + (full - thin) * float(sf.step(k, end, 330))
    at = []
    for k, x, y, z, s in rows:
        if not goalie and k < 330:
            x, y = taper(k, w, spec["throat"][0]), taper(k, t, spec["throat"][1])
        r = ring(x, y, 0.35) if z != "grip" else ring(x, y, -0.4, 8)
        lean = s * r[:, 0] / (w / 2)
        at.append(np.stack([k + lean, r[:, 0], r[:, 1]], 1))
    at = np.array(at).transpose(1, 0, 2)  # around, along, (k, across, normal)
    # across + is the outer side: -X in the bind pose, the back of the shaft that runs into the heel.
    world = np.stack([-at[..., 1], at[..., 0], at[..., 2]], -1)
    around = np.r_[0, np.cumsum(np.linalg.norm(np.diff(ring(w, t), axis=0), axis=1))]
    around = np.r_[around, around[-1] + np.linalg.norm(ring(w, t)[0] - ring(w, t)[-1])]
    ks = np.array([r[0] for r in rows], float)
    # The strip is cut in three for the texture; where the cut lies the coordinates start anew with a jump, taken off when painting.
    cut = [0, len(rows) - 1] if goalie else [0, 10, 17, len(rows) - 1]
    for n, (i, j) in enumerate(zip(cut[:-1], cut[1:])):
        v, f, c = sf.sheet(world[:, i : j + 1], around, ks[i : j + 1] + APART * n, around=True, flip=True)
        zones = [rows[i + m][3] for _ in range(12) for m in range(j - i)]
        b.add(name, v, f, c, zones, 1.0 if not goalie else 0.72)
    cap = world[:, 0]
    b.add(name + "Cap", cap, [list(range(12))], [(p[0], p[2]) for p in cap], "grip", 0.8)


def bend(spec, p):
    """How far the blade's middle has left the plane at p, toward the hollow, mm."""
    c, p0 = spec["curve"]
    return c * np.maximum(p - p0, 0) ** 2


def blade(b, spec, name):
    """One sheet from the hosel (or the paddle's shoulder) to the toe: sections between the outer and the inner edge. a: 0 to 1 around."""
    goalie = spec is GOALIE
    n = len(spec["outer"])
    lo, hi = spec["tape"]
    # Places along the edges; the tape's two ends get a double row so that the cloth stands proud of the blade.
    t = np.linspace(0, n - 1, spec["rows"])
    A, B = sf.curve(spec["outer"], t), sf.curve(spec["inner"], t)
    mid = lambda t: (sf.curve(spec["outer"], [t])[0, 0] + sf.curve(spec["inner"], [t])[0, 0]) / 2
    find = lambda p: np.interp(p, [mid(x) for x in np.linspace(3, n - 1, 200)], np.linspace(3, n - 1, 200))
    ends = [find(lo) - 0.03, find(lo) + 0.03, find(hi) - 0.03, find(hi) + 0.03]
    t = np.sort(np.r_[[x for x in t if min(abs(x - e) for e in ends) > 0.16], ends])
    t = np.sort(np.r_[t, n - 1.75, n - 1.35])
    if goalie:  # the graphic's edges on the paddle
        t = np.sort(np.r_[[x for x in t if abs(x - 3.4) > 0.12 and abs(x - 4.3) > 0.12], 3.4, 4.3])
    A, B = sf.curve(spec["outer"], t), sf.curve(spec["inner"], t)
    p = (A[:, 0] + B[:, 0]) / 2
    ta, tm, tb, tt = spec["core"]
    last = float(n - 1)
    joint = 6.0 if goalie else 5.0
    core = np.where(t < joint, tm + (ta - tm) * (1 - sf.step(t, 0.6, joint)), np.interp(p, [20, 90, spec["tip"][0]], [tm, tb, tt]))
    taped = (t > ends[0] + 0.01) & (t < ends[3] - 0.01)
    core = core + 1.3 * taped
    # A section: 12 points from the outer edge over the +normal face to the inner edge and back. The flats keep their thickness almost to the edge.
    across = np.array([0, 0.035, 0.16, 0.5, 0.84, 0.965, 1, 0.965, 0.84, 0.5, 0.16, 0.035])
    rise = np.array([0.42, 0.86, 1.0, 1.04, 1.0, 0.86, 0.42, -0.86, -1.0, -1.04, -1.0, -0.86])
    # At the hosel the section is the shaft's own, so that the two pieces meet without a step.
    r = ring(*spec["throat"], 0.35)
    w0 = spec["throat"][0]
    own = (1 - sf.step(t, 0.0, 2.2))[:, None]
    ax = own * (0.5 - r[:, 0] / w0) + (1 - own) * across
    nz = own * r[:, 1] + (1 - own) * rise * core[:, None] / 2
    grown = 0.6 * taped[:, None] * np.sign(ax - 0.5) * (np.abs(ax - 0.5) > 0.4)
    way = sf.unit(B - A)
    pq = A[:, None] + (B - A)[:, None] * ax[..., None] + way[:, None] * grown[..., None]
    # The middle of a section lies on the curve; the face opens toward the toe: the top edge leans away from the hollow side (-normal).
    lean = np.tan(np.radians(spec["open"] * sf.step(p, 40, spec["tip"][0])))
    z = nz - bend(spec, pq[..., 0]) + pq[..., 1] * lean[:, None]
    tip = np.array(spec["tip"], float)
    at = np.concatenate([pq, z[..., None]], -1).transpose(1, 0, 2)
    a = np.r_[np.arange(12) / 12, 1]
    zones = []
    for _ in range(12):
        for i in range(len(t) - 1):
            m = (t[i] + t[i + 1]) / 2
            on = ends[0] < m < ends[3]
            zones.append("tape" if on else "shaftTrim" if goalie and 3.4 < m < 4.3 else "shaft")
    # Two halves, so that the texture's seams lie on the edges.
    for half, off in ((range(0, 6), 0), (range(6, 12), 20)):
        idx = [*half, (half[-1] + 1) % 12]
        v, f, c = sf.sheet(at[idx], np.array([a[i] for i in half] + [a[half[-1] + 1]]) + off, t, flip=True)
        b.add(name, v, f, c, zones[: len(f)], 1.0 if not goalie else 0.72)
        e = at[idx, -1]
        m = np.array([[*tip, float(-bend(spec, tip[0]))]])
        b.add(name, np.concatenate([e, m]), [[k + 1, k, 7] for k in range(6)], [c for k in range(6) for c in ((a[half[0]] + (k + 1) / 12 + off, t[-1]), (a[half[0]] + k / 12 + off, t[-1]), (0.25 + off, last + 0.2))], "shaft")


def both():
    """The player's and the goalie's right-hand stick as one body: they share the textures."""
    b = sf.Body()
    for prefix, spec in (("", PLAYER), ("goalie", GOALIE)):
        for make in (shaft, blade):
            first = len(b.verts)
            make(b, spec, prefix + make.__name__)
            for i in range(first, len(b.verts)):
                v = b.verts[i]
                if make is blade:  # (p, q, normal) to the bind pose's axes
                    v = np.stack([(v[:, 0] + v[:, 1]) * S, (v[:, 1] - v[:, 0]) * S, v[:, 2]], 1)
                b.verts[i] = HEEL + v / 1000 + (APART / 1000 if prefix else 0) * np.array([1, 0, 0])
    ob = b.object("sticks", 42)
    tools.only(ob)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.remove_doubles(threshold=0.0001)
    bpy.ops.object.mode_set(mode="OBJECT")
    # Cloth goes round the grip's corners without a crease.
    zones = [z.value for z in ob.data.attributes["zone"].data]
    grip = [k for p, z in zip(ob.data.polygons, zones) if z == tools.ZONE["grip"] for k in p.edge_keys]
    inside = {k for k, n in Counter(grip).items() if n == 2}
    for e in ob.data.edges:
        if e.key in inside:
            e.use_edge_sharp = False
    return ob, b


def helix(p, q, face, pitch, half):
    """Where in its winding the tape is at (p, q): it runs up one face and down the other."""
    return p - pitch * np.where(face > 0, (q + half) / (4 * half), 0.5 + (half - q) / (4 * half))


def cloth(s, pitch, thick):
    """A wound band: each turn climbs over the one before it and ends in a cut edge. Height, the dirt at the edge, the turn's own tone."""
    f = (s / pitch) % 1
    each = np.sin(np.floor(s / pitch) * 12.9898) * 43758.5453 % 1 - 0.5  # no two turns have quite the same tone
    return thick * (f**1.5 - sf.step(f, 0.92, 1.0)), np.exp(-(((f - 0.99) * pitch / 0.8) ** 2)), each


def paint(ob, b):
    r = sf.Raster(ob, SIZE)
    part = lambda *n: np.isin(r.part, [b.names.index(k) for k in n])
    zone = lambda n: r.zone == tools.ZONE[n]
    goalie = part("goalieshaft", "goalieshaftCap", "goalieblade")
    v = (r.at - HEEL - goalie[..., None] * np.array([APART / 1000, 0, 0])) * 1000
    x, k, z = np.moveaxis(v, -1, 0)
    p, q = (x - k) * S, (x + k) * S
    face = np.sign(r.normal[..., 2])
    flat = part("blade", "goalieblade")
    long = np.where(goalie, GOALIE["long"], PLAYER["long"])
    height, tone, rough = np.zeros_like(x), np.ones_like(x), np.full_like(x, 0.42)
    fine, soft, wide = sf.noise(r.at, 0.0014, 1, 2), sf.noise(r.at, 0.008, 2), sf.noise(r.at, 0.05, 3)

    # Carbon under a matt clear coat: a 2 by 2 twill of 3 mm tows, only just there; and small knocks along the edges.
    u, w = np.where(flat, x, r.a) / 3, k / 3
    over = (np.floor(u) + np.floor(w)) % 4 < 2
    bow = np.where(over, 1 - (2 * (u % 1) - 1) ** 2, 1 - (2 * (w % 1) - 1) ** 2)
    bare = zone("shaft")
    knocks = sf.step(sf.noise(r.at * [1, 0.12, 1], 0.0022, 7, 2) + 0.35 * wide, 0.95, 1.25)
    tone = np.where(bare, 0.90 + 0.05 * over + 0.03 * bow, tone)
    rough = np.where(bare, 0.36 + 0.035 * over + 0.04 * wide + 0.2 * knocks, rough)
    height += bare * (0.004 * bow - 0.03 * knocks)
    # The graphic is paint on top: even, a little glossier, rubbed through in thin scratches.
    trim = zone("shaftTrim")
    chips = sf.step(sf.noise(r.at * [1, 0.08, 1], 0.0011, 8, 2) + 0.45 * wide, 1.05, 1.5)
    tone = np.where(trim, 0.97 - 0.4 * chips + 0.02 * wide, tone)
    rough = np.where(trim, 0.30 + 0.2 * chips + 0.03 * wide, rough)
    height += trim * 0.05 * (1 - chips)

    # The grip: a cord of twisted tape under the cloth makes the spiral, cloth wound over it, dirty where the glove sits.
    grip = zone("grip") & part("shaft", "goalieshaft")
    turn = r.a / 88.0
    up = (long - k)
    h, line, each = cloth(up + turn * 17 + 0.4 * soft, 17, 0.8)
    cord = np.exp(-((((up - turn * 34) % 34 - 17) / 3.4) ** 2)) * sf.step(up, 26, 34) * (1 - sf.step(up, 120, 128))
    glove = sf.step(up, 20, 60) * (1 - sf.step(up, 105, 140))
    height += grip * (h + 1.5 * cord + 0.05 * fine)
    tone = np.where(grip, 0.80 + 0.13 * np.clip(cord + 0.4 * h, 0, 1) - 0.20 * line + 0.05 * each - glove * (0.10 + 0.10 * np.clip(soft + wide, -0.6, 1)) - 0.05 * cord * glove + 0.03 * fine, tone)
    rough = np.where(grip, 0.86 - 0.06 * glove - 0.05 * cord, rough)
    cap = part("shaftCap", "goalieshaftCap")
    d = np.hypot(x, z)
    fold = cloth(d + np.arctan2(z, x) / (2 * np.pi) * 7, 7, 0.25)
    height += cap * (fold[0] + 0.035 * fine)
    tone, rough = np.where(cap, 0.88 - 0.25 * fold[1] + 0.06 * soft, tone), np.where(cap, 0.86, rough)

    # The blade's tape, heel to toe: 24 mm cloth, 15 mm a turn, polished and marked by pucks, worn along the ice.
    tape = zone("tape")
    half = np.where(goalie, 45.0, 36.5)
    h, line, each = cloth(helix(p, q, face, 15, half) + 0.5 * soft, 15, 1.1)
    thread = 0.5 + 0.5 * np.sin(p * 2 * np.pi / 1.7) * np.sin(q * 2 * np.pi / 1.7)
    ice = 1 - sf.step(q + half, 1, 9)
    rng, marks = np.random.default_rng(11), np.zeros_like(x)
    for _ in range(60):  # Round smears where the puck's edge has rolled along the cloth. The hollow face (-1) gets most.
        f = -1 if rng.random() < 0.72 else 1
        c, size, t = (rng.normal(165, 55), rng.normal(-8, 13)), rng.uniform(5, 17), rng.uniform(-0.5, 0.5)
        e, g = (p - c[0]) * np.cos(t) + (q - c[1]) * np.sin(t), (q - c[1]) * np.cos(t) - (p - c[0]) * np.sin(t)
        g = g - 0.02 * e * e
        marks = np.maximum(marks, (face == f) * rng.uniform(0.3, 1) * np.exp(-((e / size) ** 2) - (g / rng.uniform(1.2, 4)) ** 2))
    marks = np.clip(marks * (0.75 + 0.5 * soft), 0, 1)
    height += tape * (h + 0.07 * thread + 0.08 * fine) * (1 - 0.4 * marks)
    tone = np.where(tape, 0.76 - 0.36 * line + 0.18 * np.clip(h, 0, 1) + 0.14 * each - 0.5 * marks - 0.18 * ice * (0.7 + soft) + 0.06 * fine + 0.05 * wide + 0.05 * thread, tone)
    rough = np.where(tape, 0.84 - 0.30 * marks - 0.16 * ice + 0.04 * fine, rough)

    small = lambda im: r.small(r.grow(im))
    ao = 1 - 0.5 * line * tape - 0.35 * line * grip
    tone = np.clip(tone, 0.08, 1)
    path = os.path.join(OUT, "stick")
    return dict(
        color=sf.picture(path + "_color.png", np.stack([small(tone)] * 3, -1)),
        normal=sf.picture(path + "_normal.png", r.bumps(height / 1000)),
        orm=sf.picture(path + "_orm.png", np.stack([small(ao), small(np.clip(rough, 0.2, 0.95)), np.zeros((SIZE, SIZE))], -1)),
    )


def bones(new):
    """The shaft bends over 40 cm around the flex joint; the last 5 cm above the heel pass to the blade."""
    v = np.array([v.co[:] for v in new.data.vertices]) - HEEL
    k = v[:, 1]
    upper = sf.step(k, FLEX - 0.2, FLEX + 0.2)
    foot = 1 - sf.step(np.where(v[:, 0] > 0.02, 0.0, k), 0.01, 0.06)
    tools.weigh(new, {"stick": upper, "stickLower": (1 - upper) * (1 - foot), "stickBlade": foot})
    tools.tint(new)


os.makedirs(OUT, exist_ok=True)
tools.fresh()
ob, b = both()
sf.unwrap(ob, b.density)
ob.data.materials.append(tools.material("stick", **paint(ob, b)))
for name, pieces, shift in (("stick", ("shaft", "shaftCap", "blade"), 0), ("goalieStick", ("goalieshaft", "goalieshaftCap", "goalieblade"), APART / 1000)):
    for side, sign in (("Right", 1), ("Left", -1)):
        new = sf.take(ob, b, name + side, pieces, lambda p: (p - [shift, 0, HEEL[2]]) * [1, 1, sign] + [0, 0, HEEL[2]])
        sf.cut(new)
        sf.finish(new)
        for each in (new, sf.denser(new, new.name + "HD")):
            bones(each)
bpy.data.objects.remove(ob)
tools.save("stick")
tools.counts()

if "--look" in sys.argv:
    o = bpy.data.objects
    toe = HEEL + np.array([0.09, -0.09, 0])
    for n, tag in (("stickRight", ""), ("stickRightHD", "HD-")):
        for each in o:
            each.hide_render = each.type == "MESH" and each.name != n
        tools.look(LOOK + tag + "blade.png", views=((0, -0.01, 1), (0.3, -0.1, 0.6)), at=toe, size=0.32, each=(1100, 900))
        tools.look(LOOK + tag + "grip.png", views=((0.5, 0.3, 0.8),), at=(0.75, 0.50, 0.02), size=0.16, each=(1600, 700))
    tools.look(LOOK + "trim.png", views=((-0.5, 0.1, 0.8),), at=(0.75, -0.06, 0.02), size=0.22, each=(1600, 700))
    tools.look(LOOK + "edge.png", views=((0.1, -0.1, 0.02), (-0.8, -0.8, 0.15)), at=toe, size=0.3, each=(1000, 500))
    o["goalieStickRightHD"].hide_render, o["stickRightHD"].location.x = False, -0.35
    tools.look(LOOK + "both.png", views=((0, -0.01, 1),), at=(0.75, -0.25, 0.02), size=1.75, each=(1000, 1400))
