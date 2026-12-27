"""The puck: 76.2 x 25.4 mm of vulcanized rubber, lying on the ice at the origin. blender -t 5 -b --factory-startup -P puck.py"""
import os, sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import surface as sf
import tools

R, H, EDGE, AROUND, SIZE = 0.0381, 0.0254, 0.0016, 40, 512
sf.FINE = 2
OUT = os.path.join(tools.WORK, "parts", "puck")


def body():
    a = np.arange(AROUND) / AROUND * 2 * np.pi
    ring = lambda r, z: np.stack([r * np.cos(a), r * np.sin(a), np.full(AROUND, z)], 1)
    bend = np.radians([0, 45, 90])
    # From the flat below, over the worn edge, up the side, to the flat above. The edge is a little rounder than a new one.
    prof = [(R - EDGE + EDGE * np.sin(t), EDGE - EDGE * np.cos(t)) for t in bend]
    prof += [(r, H - z) for r, z in prof[::-1]]
    v = np.concatenate([ring(r, z) for r, z in prof])
    faces, uvs = [list(range(AROUND))[::-1], [5 * AROUND + i for i in range(AROUND)]], []
    # UVs by hand at 3.2 texels a millimeter: two discs above, the side in two strips below.
    k = 3.2e3 / SIZE
    disc = lambda p, x: (x + p[0] * k, 0.745 + p[1] * k)
    uvs += [disc((-v[i][0], v[i][1]), 0.252) for i in faces[0]] + [disc(v[i], 0.748) for i in faces[1]]
    run = np.r_[0, np.cumsum([np.hypot(b[0] - c[0], b[1] - c[1]) for b, c in zip(prof[1:], prof[:-1])])]
    for i in range(AROUND):
        half = i >= AROUND // 2
        for j in range(5):
            q = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]
            faces.append([m * AROUND + n % AROUND for n, m in q])
            uvs += [(0.02 + (n - half * AROUND // 2) / (AROUND // 2) * 0.96, (0.025 if half else 0.262) + run[m] * 0.96 / (np.pi * R)) for n, m in q]
    b = sf.Body()
    b.add("puck", v, faces, None, "own")
    ob = b.object("puck", 60)
    ob.data.uv_layers.new(name="UVMap").data.foreach_set("uv", np.asarray(uvs, np.float32).ravel())
    return ob


def scratches(r, count, long, seed, face):
    """Fine curved scratches on the flats, as depth 0 to 1."""
    rng = np.random.default_rng(seed)
    out = np.zeros((r.n, r.n))
    x, y = r.at[..., 0], r.at[..., 1]
    for _ in range(count):
        c, t, w = rng.uniform(-R, R, 2), rng.uniform(0, np.pi), rng.uniform(0.00008, 0.0003)
        n, bow = rng.exponential(long), rng.uniform(-6, 6)
        u, v = (x - c[0]) * np.cos(t) + (y - c[1]) * np.sin(t), -(x - c[0]) * np.sin(t) + (y - c[1]) * np.cos(t)
        d = np.abs(v - bow * u * u)
        out = np.maximum(out, np.exp(-((d / w) ** 2)) * sf.step(n - np.abs(u), 0, n * 0.4 + 1e-4) * rng.uniform(0.3, 1))
    return out * face


def paint(ob):
    r = sf.Raster(ob, SIZE)
    x, y, z = np.moveaxis(r.at, -1, 0)
    rad, turn = np.hypot(x, y), np.arctan2(y, x) * R
    side = sf.step(rad, R - 0.0006, R - 0.0002)
    # The knurl: two sets of crossed grooves, 45 degrees, 3 mm apart, leaving small flat-topped diamonds between plain borders.
    pitch = 2 * np.pi * R / 80
    saw = lambda s: np.abs((s / pitch) % 1 - 0.5) * 2
    gap = np.minimum(1 - saw(turn + z), 1 - saw(turn - z))
    band = sf.step(z, 0.0030, 0.0036) * sf.step(H - z, 0.0030, 0.0036)
    knurl = side * band * (sf.step(gap, 0.08, 0.42) - 1) * 0.00055
    top, low = r.normal[..., 2] > 0.9, r.normal[..., 2] < -0.9
    rng = np.random.default_rng(4)
    cuts = np.maximum(scratches(r, 90, 0.010, 1, top), scratches(r, 90, 0.010, 2, low))
    wide = sf.noise(r.at, 0.03, 3)
    grain = sf.noise(r.at, 0.0012, 5, 2)
    edge = np.exp(-(((rad - R + 0.0006) / 0.0011) ** 2)) * np.maximum(np.exp(-((z / 0.0016) ** 2)), np.exp(-(((H - z) / 0.0016) ** 2)))
    nicks = np.zeros_like(x)
    for _ in range(26):  # Small bites out of the edge, from posts and boards.
        a, up = rng.uniform(-np.pi, np.pi) * R, rng.random() < 0.5
        nicks = np.maximum(nicks, np.exp(-(((turn - a) / rng.uniform(0.0004, 0.0011)) ** 2)) * edge * ((z > H / 2) == up))
    ring = np.exp(-(((rad - 0.0335) / 0.00025) ** 2)) * (top | low)  # the mould's faint line on the flats
    height = knurl - cuts * 0.00005 - nicks * 0.00022 + grain * 0.000012 - ring * 0.00008
    frost = np.clip(sf.noise(r.at, 0.012, 9) - 0.25, 0, 1)  # ice dust that stays in low places
    tone = 0.017 + 0.004 * wide + 0.035 * cuts + 0.010 * edge + 0.02 * nicks + 0.012 * frost * (1 - side) - 0.007 * (knurl < -0.0002)
    color = np.stack([tone, tone * 1.01, tone * 1.04], -1)
    rough = 0.64 + 0.07 * wide + 0.12 * cuts - 0.08 * edge * (1 - nicks) + 0.05 * grain + 0.1 * side
    ao = 1 + np.minimum(knurl / 0.00055, 0) * 0.45 - 0.2 * nicks
    small = lambda im: r.small(r.grow(im))
    srgb = lambda c: np.where(c < 0.0031308, c * 12.92, 1.055 * np.maximum(c, 1e-9) ** (1 / 2.4) - 0.055)
    p = os.path.join(OUT, "puck")
    return dict(
        color=sf.picture(p + "_color.png", srgb(small(color))),
        normal=sf.picture(p + "_normal.png", r.bumps(height)),
        orm=sf.picture(p + "_orm.png", np.stack([small(ao), small(np.clip(rough, 0.3, 0.95)), np.zeros((SIZE, SIZE))], -1)),
    )


os.makedirs(OUT, exist_ok=True)
tools.fresh()
puck = body()
puck.data.materials.append(tools.material("puck", **paint(puck)))
sf.cut(puck)
sf.finish(puck)
tools.tint(puck)
tools.save("puck")
tools.counts()
if "--look" in sys.argv:
    pic = os.path.join(tools.WORK, "look", "puck-")
    tools.look(pic + "views.png", views=("side", "three", "top"), at=(0, 0, H / 2), size=0.1, each=(800, 640))
    tools.look(pic + "near.png", views=((0.9, -0.5, 0.25),), at=(0.02, -0.01, H / 2), size=0.045, each=(1400, 900))
