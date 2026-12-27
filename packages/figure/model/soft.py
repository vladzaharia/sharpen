"""Sweater, pants and sock, the player's and the goalie's: cut as patterns, dropped as cloth on a padded body, baked onto light meshes.

  blender -t 5 -b --factory-startup -P soft.py -- [size of the sweater's maps, 1024] [player: without the goalie]

soft_body: the padded body and its poses. soft_pattern: the cuts. soft_solver, soft_sim: the cloth. soft_mesh: meshes and weights. soft_maps: textures.
"""
import os, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
import numpy as np

import soft_maps as S
import soft_mesh as F
import tools
from soft_body import UP, poses, trunk
from soft_pattern import GARMENTS, ease

OUT = os.path.join(tools.WORK, "parts", "soft")
CACHE = os.path.join(OUT, "cache")


def at_rest(*names):
    """The simulated cloth: a garment, or garment:pose. What is not there yet is made, all of it side by side."""
    path = lambda n: os.path.join(CACHE, f"{n.replace(':', '-')}-{F.FINE}.npy")
    runs = []
    for name in names:
        if os.path.exists(path(name)):
            continue
        run = ["uv", "run", "--no-project", "--with", "numpy", "--with", "numba", "python", "-I", os.path.join(HERE, "soft_sim.py"), CACHE, str(F.FINE), name]
        runs.append(subprocess.Popen(run, env={**os.environ, "NUMBA_CACHE_DIR": os.path.join(CACHE, "numba"), "PYTHONDONTWRITEBYTECODE": "1"}))
    if any([r.wait() for r in runs]):
        raise SystemExit("the cloth could not be simulated")
    return [np.load(path(n)) for n in names]


def add(ob, points, quads, uvs, zone, weights):
    """More faces for a finished object, with their own zone and weights."""
    more = tools.mesh("more", points, quads, uvs)
    tools.smooth(more)
    tools.zone(more, zone)
    tools.weigh(more, weights)
    more.data.materials.append(ob.data.materials[0])
    tools.only(ob)
    more.select_set(True)
    bpy.ops.object.join()


def undershirt(sweater, layout, rings=3):
    """Black cloth from inside the collar to the neck, so that nobody looks into the sweater."""
    net = sweater.nets[F.FINE]
    g = sweater.garment
    wide = (g.NU - 2 * g.SH) * F.FINE
    loop = np.concatenate([net.points(k, np.arange(wide) / F.FINE, 0) for k in ("collarFront", "collarBack")])
    outer = sweater.x[loop]
    n = F.normals(net, F.soften(net, sweater.x, 6))[loop]
    outer = outer - n * 0.008
    middle = trunk(0, 0.515, 0.004)
    away = outer - middle
    away -= np.outer(away @ UP, UP)
    away /= np.linalg.norm(away, axis=1, keepdims=True)
    neck = middle + away * 0.046
    points = np.concatenate([outer + (neck - outer) * ease(t) + np.outer(np.full(len(loop), 0.016 * np.sin(t * np.pi)), UP) for t in np.linspace(0, 1, rings + 1)])
    c = len(loop)
    i = np.arange(c)
    quads = np.concatenate([np.stack([i + r * c, (i + 1) % c + r * c, (i + 1) % c + (r + 1) * c, i + (r + 1) * c], 1) for r in range(rings)])
    a = i / c * 2 * np.pi
    s, at = layout["shirt"]
    flat = np.concatenate([np.stack([np.cos(a), np.sin(a)], 1) * (0.17 - 0.12 * t) * s for t in np.linspace(0, 1, rings + 1)]) + at
    share = F.neck_share(points)
    return points, quads, flat[quads].reshape(-1, 2), {"upperChest": 1 - share, "neck": share}


def dress(cloth, name, slot, zones):
    """The nearest mesh with its zones, weights and material slot."""
    ob, panels = cloth.mesh(name, 1, 2)
    zones(ob, cloth, 1, panels)
    tools.weigh(ob, cloth.shares(1))
    ob.data.materials.append(bpy.data.materials.get(slot) or bpy.data.materials.new(slot))
    ob.data.materials[0].use_backface_culling = False
    return ob


def fine(cloth):
    ob, _ = cloth.mesh("high", F.FINE, 0)
    ob.modifiers.new("S", "SUBSURF")
    m = ob.modifiers["S"]
    m.levels, m.uv_smooth = 2, "NONE"
    tools.only(ob)
    bpy.ops.object.modifier_apply(modifier="S")
    tools.smooth(ob)
    return ob


def sweater_zones(ob, cloth, k, panels):
    tools.zone(ob, "jersey")
    tools.zone(ob, "jerseyTrim", set(np.nonzero([p.startswith("collar") for p in panels])[0].tolist()))


def pants_zones(ob, cloth, k, panels):
    tools.zone(ob, "pants")
    c = cloth.cells(k)[:, 0]
    mid = cloth.garment.NP / 2
    tools.zone(ob, "pantsTrim", set(np.nonzero((c >= mid - 1) & (c < mid + 1))[0].tolist()))


def sock_zones(ob, cloth, k, panels):
    tools.zone(ob, "sock")
    r = cloth.cells(k)[:, 1]
    on = np.zeros(len(r), bool)
    for a, b in cloth.garment.BANDS:
        on |= (r >= a) & (r < b)
    tools.zone(ob, "sockTrim", set(np.nonzero(on)[0].tolist()))


def main(size, goalie):
    os.makedirs(CACHE, exist_ok=True)
    tools.fresh()
    cut = {n: make() for n, make in GARMENTS.items()}
    lay = {"sweater": S.sweater_layout(cut["sweater"]), "goalieSweater": S.sweater_layout(cut["goalieSweater"]), "pants": S.pants_layout(cut["pants"]), "sock": S.sock_layout(cut["sock"])}
    S.write_layout(os.path.join(OUT, "sweater-uv.json"), cut["sweater"])
    names = ["sweater", "goalieSweater"][: 1 + goalie]
    rest = dict(zip([*names, "pants", "sock"], at_rest(*names, "pants", "sock")))
    bent = list(poses())
    top = {}
    for n in names:
        top[n] = F.Cloth("sweater", cut[n], rest[n], lay[n])
        net = top[n].nets[F.FINE]
        top[n].x = F.round_collar(net, cut[n], F.calm(net, rest[n], 40))
        top[n].posed = dict(zip(bent, at_rest(*[f"{n}:{p}" for p in bent])))
        top[n].weights = F.sweater_weights(top[n])
        F.straighten(top[n])
    pants = F.Cloth("pants", cut["pants"], rest["pants"], lay["pants"])
    pants.x = F.calm(pants.nets[F.FINE], pants.x, 60)
    sock = F.Cloth("sock", cut["sock"], rest["sock"], lay["sock"])
    sock.weights = F.sock_weights(sock)
    F.slim_top(sock)
    jobs = [
        ("sweater", top["sweater"], "sweater", "Cloth", sweater_zones, S.sweater_seams, size),
        ("pants", pants, "pants", "Gear", pants_zones, S.pants_seams, size),
        ("leftSock", sock, "sock", "Gear", sock_zones, S.sock_seams, size),
    ]
    if goalie:
        # The goalie's pants are the player's over thicker pads, so that they share their maps.
        net = pants.nets[F.FINE]
        wider = F.soften(net, pants.x + F.normals(net, F.soften(net, pants.x, 8)) * 0.026, 1)
        keeper = F.Cloth("pants", cut["pants"], wider, lay["pants"])
        F.tuck(keeper, top["goalieSweater"], top["goalieSweater"].weights)
        jobs += [
            ("goalieSweater", top["goalieSweater"], "goalieSweater", "Cloth", sweater_zones, S.sweater_seams, size),
            ("goaliePants", keeper, None, "Gear", pants_zones, None, 0),
        ]
    F.tuck(pants, top["sweater"], top["sweater"].weights)
    for name, cloth, files, slot, zones, seams, px in jobs:
        low = dress(cloth, name, slot, zones)
        if files:
            high = fine(cloth)
            s = next(iter(cloth.layout.values()))[0]
            S.maps(low, high, os.path.join(OUT, files), px, seams, cloth.layout, cloth.garment, s * px, S.LOOK[cloth.kind])
            bpy.data.objects.remove(high)
        if cloth.kind == "pants":
            over = top["sweater" if name == "pants" else "goalieSweater"]
            points, quads, uvs, weights = undershirt(over, cloth.layout)
            add(low, points, quads, uvs, "black", weights)
        print("MADE", name)
    tools.counts()
    tools.save("soft")


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    main(int(args[0]) if args else 1024, "player" not in args)
