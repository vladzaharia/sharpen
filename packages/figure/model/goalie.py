"""The goalie's own gear: mask, left leg pad, left catcher, right blocker, and the one set of textures they share.
Each also has a denser twin (<name>HD) with the same map.

  blender -t 5 -b --factory-startup -P goalie.py -- [form | draft] [pad mask catcher blocker] [close]
form: only the shapes, no textures. draft: textures at a quarter of the size. Both only take pictures and save nothing.
close: also the close pictures.
"""
import glob
import hashlib
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np

import goalie_blocker
import goalie_build as B
import goalie_catcher
import goalie_draw as D
import goalie_mask
import goalie_pad
import goalie_paint as P
import tools as T

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
LOOK = os.path.join(T.WORK, "look", "goalie-")
MODULES = {"pad": goalie_pad, "mask": goalie_mask, "catcher": goalie_catcher, "blocker": goalie_blocker}
KIT = {"helmet": "#e9ebec", "helmetTrim": "#3f8fd6"}
# What each picture shows: views and the height in meters. The gloves are seen along the palm, as the shooter does.
ROUND = {
    "pad": (("front", "side", "three", "threeback"), 0.80),
    "mask": (("front", "side", "three", "threeback"), 0.36),
    "catcher": (((-0.925, 0.381, 0.05), (0.925, -0.381, 0.05), (-0.75, -0.6, 0.3), (-0.3, 0.9, 0.4)), 0.50),
    "blocker": (((-0.925, -0.381, 0.05), (0.925, 0.381, 0.05), (-0.45, -0.9, 0.3), (0.3, 0.9, 0.5)), 0.46),
}
CLOSE = {
    "pad": [((0.21, -0.36, 0.50), "three", 0.26), ((0.19, -0.25, 0.20), (0.3, -1, 0.5), 0.26), ((0.2, -0.05, 0.45), "threeback", 0.40)],
    "mask": [((0, -0.40, 1.42), "three", 0.17), ((0, -0.42, 1.33), (0.15, -1, -0.15), 0.22), ((0.05, -0.27, 1.42), "threeback", 0.24)],
    "catcher": [((0.17, -0.56, 0.83), (-0.925, -0.1, 0.05), 0.24), ((0.30, -0.42, 0.80), (0.3, 0.9, 0.5), 0.26), ((0.20, -0.60, 0.80), (0.7, -0.7, 0.1), 0.30)],
    "blocker": [((-0.24, -0.55, 0.80), (-0.7, -0.75, 0.2), 0.20), ((-0.20, -0.52, 0.77), (0.8, 0.3, 0.2), 0.22), ((-0.20, -0.52, 0.77), (0.5, -0.8, 0.35), 0.26)],
}


def places(ob):
    """What a drawn object remembers for each vertex: own place, drawing place, piece."""
    n = len(ob.data.vertices)
    out = {}
    for k in ("own", "q"):
        a = np.empty(n * 3, np.float32)
        ob.data.attributes[k].data.foreach_get("vector", a)
        out[k] = a.reshape(-1, 3)
    out["piece"] = np.zeros(n, int)
    for p in ob.data.polygons:
        out["piece"][list(p.vertices)] = ob.data.attributes["piece"].data[p.index].value
    return out


def weigh(ob, module):
    at = places(ob)
    T.weigh(ob, module.weights(at["own"], at["q"], at["piece"], B.Part.pieces))


def shape(module):
    ob = module.make().finish(module.ORIGIN, module.AXES)
    weigh(ob, module)
    return ob


def twin(ob, module):
    hd = B.dense(ob, ob.name + "HD", getattr(module, "exact", None))
    weigh(hd, module)
    return hd


def shadows(obs, folder, size, samples):
    """How much of the sky each object sees, each alone. Kept while its form stays the same."""
    bpy.context.scene.world = bpy.context.scene.world or bpy.data.worlds.new("Sky")
    bpy.context.scene.world.light_settings.distance = 0.20
    out = {}
    for n, ob in obs.items():
        form = np.empty(len(ob.data.vertices) * 3, np.float32)
        ob.data.vertices.foreach_get("co", form)
        uv = np.empty(len(ob.data.loops) * 2, np.float32)
        ob.data.uv_layers["UVMap"].data.foreach_get("uv", uv)
        key = hashlib.sha1(form.tobytes() + uv.tobytes()).hexdigest()[:12]
        path = os.path.join(folder, f"{n}-{size}-{key}")
        if not os.path.exists(path + "_ao.png"):
            for old in glob.glob(os.path.join(folder, f"{n}-{size}-*")):
                os.remove(old)
            for o in obs.values():
                o.hide_render = o is not ob
            T.bake(ob, [], path, size=size, samples=samples, passes=("ao",))
        out[n] = P.load(path + "_ao.png")
    return out


def paint(obs, base, size):
    """The three textures for all objects."""
    ao = shadows(obs, os.path.join(T.WORK, "parts", "goalie", "cache"), size // 2, 64)
    sheet = P.Sheet(size)
    for n, ob in obs.items():
        r = P.raster(ob, size)
        d = D.draw(r, B.Part.pieces)
        nor = P.normals(r, d["h"], D.true_normal(r, B.Part.pieces, MODULES[n].AXES))
        open_ = P.sample(ao[n], r)
        shade = np.clip((0.12 + 0.88 * open_) * d["cavity"], 0, 1)
        sheet.fill(r, d["color"], nor, shade, np.clip(d["rough"], 0.08, 1), d["metal"])
        print("PAINTED", n, len(r["at"]))
    sheet.save(base)


def pictures(obs, hd):
    """Every object alone from all sides, close, and all together as they stand."""
    every = [*obs.values(), *hd.values()]

    def show(*shown):
        for o in every:
            o.hide_render = o not in shown

    for n, ob in obs.items():
        show(ob)
        views, size = ROUND[n]
        T.look(f"{LOOK}{n}.png", views, objects=[ob], each=(560, 700), size=size)
        if "close" in ARGS:
            show(hd[n])
            for k, (at, view, size) in enumerate(CLOSE[n]):
                T.look(f"{LOOK}{n}-close{k + 1}.png", (view,), at=at, size=size, each=(1100, 1000))
    if len(obs) == len(MODULES):
        other = obs["pad"].copy()
        other.scale.x = -1
        other.hide_render = False
        bpy.context.scene.collection.objects.link(other)
        show(*obs.values(), other)
        T.look(f"{LOOK}together.png", ("front", "three", "side"), at=(0, -0.3, 0.80), size=1.75, each=(700, 800))
        T.look(f"{LOOK}far.png", ((0.2, -1, 0.15),), at=(0, -0.3, 0.9), size=6 * 0.45, each=(700, 480), lens=53)


if __name__ == "__main__":
    names = [n for n in MODULES if n in ARGS] or list(MODULES)
    T.fresh()
    obs = {n: shape(MODULES[n]) for n in names}
    B.pack(list(obs.values()))
    hd = {n: twin(ob, MODULES[n]) for n, ob in obs.items()}
    T.counts()
    trial = "form" in ARGS or "draft" in ARGS or len(obs) < len(MODULES)
    base = os.path.join(T.WORK, "parts", "goalie", "cache/goalie" if trial else "goalie")
    if "form" in ARGS:
        mat = T.material("Gear", rough=0.45)
    else:
        paint(obs, base, 1024 if "draft" in ARGS else 4096)
        mat = T.material("Gear", base + "_color.png", base + "_normal.png", base + "_orm.png")
    for ob in [*obs.values(), *hd.values()]:
        T.tint(ob, KIT)
        ob.data.materials.append(mat)
        for k in ("own", "q", "piece", "island"):
            ob.data.attributes.remove(ob.data.attributes[k])
    if not trial:
        T.save("goalie")
    pictures(obs, hd)
