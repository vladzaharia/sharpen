"""Pictures of the cartoon: standing, in stepped light with ink, and in hard poses.

  blender -t 5 -b --factory-startup -P cartoon_try.py -- [skater goalie head gear cel poses]
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bpy
import numpy as np
from mathutils import Matrix, Vector

import tools as T
from cartoon_form import FRAME, J
from rig import build_rig

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
LOOK = os.path.join(T.WORK, "look", "cartoon-")
SKATER = ["skin", "helmet", "cage", "leftGlove", "leftSkate", "sweater", "pants", "leftSock"]
GOALIE = ["skin", "mask", "leftPad", "leftCatcher", "rightBlocker", "leftGoalieSkate", "goalieSweater", "goaliePants", "leftSock"]
other = lambda n: "right" + n[4:]
swap = lambda b: b.replace("Left", "*").replace("Right", "Left").replace("*", "Right") if b.startswith("hem") else other(b) if b.startswith("left") else "left" + b[5:] if b.startswith("right") else b

bpy.ops.wm.open_mainfile(filepath=os.path.join(T.WORK, "parts", "cartoon.blend"))
rig, _ = build_rig()
obs = {o.name: o for o in bpy.context.scene.objects if o.type == "MESH"}
for n in ("leftSkate", "leftGoalieSkate", "leftPad"):
    print("LOWEST", n, round(min(v.co.z for v in obs[n].data.vertices), 4))
for n in [n for n in obs if n.startswith("left") and n != "leftCatcher"]:
    o = obs[n].copy()
    o.data = obs[n].data.copy()
    o.name = other(n)
    bpy.context.scene.collection.objects.link(o)
    o.data.transform(Matrix.Scale(-1, 4, (1, 0, 0)))
    o.data.flip_normals()
    for g in o.vertex_groups:
        g.name = "tmp-" + swap(g.name)
    for g in o.vertex_groups:
        g.name = g.name[4:]
    obs[o.name] = o
for o in obs.values():
    T.bind(o, rig)
T.tint(obs["mask"], {"helmet": "#eceef0"})
T.tint(obs["skin"], {"skin": next((a for a in ARGS if a.startswith("#")), "#c9977a")})


def number(name):
    """A kit painted by the numbers of sweater-uv.json, as the program does it: bands, and a ring where the number goes."""
    import json

    from cartoon_form import read, write

    folder = os.path.join(T.WORK, "parts", "cartoon")
    px = read(os.path.join(folder, name + "_color.png"))
    n = px.shape[0]
    v, u = np.mgrid[0:n, 0:n] / n + 0.5 / n
    kit = np.ones_like(px) * [0.13, 0.42, 0.74]
    white = np.array([0.95, 0.96, 0.97])
    for which, i in json.load(open(os.path.join(folder, "sweater-uv.json")))["islands"].items():
        u0, v0, u1, v1 = i["rect"]
        on = (u >= u0) & (u < u1) & (v >= v0) & (v < v1)
        m = n / i["texels_per_meter"]
        edge = i["cuff" if "Sleeve" in which else "hem"]
        up = (v - edge) * m
        band = ((up > 0.058) & (up < 0.10)) | ((up > 0.115) & (up < 0.13))
        kit[on & band] = white
        high = i["number_high"]
        x, y = (u - i["center"]) * m, (i["number"] - v) * m
        if which == "front":
            continue
        ring = np.hypot(x, y - high / 2)
        shape = (np.abs(ring - high * 0.40) < high * 0.10) if which != "back" else ((np.abs(np.hypot(np.abs(x) - 0.105, (y - high / 2) * 0.55) - 0.066) < 0.022))
        kit[on & shape] = white
    path = os.path.join(folder, "cache", name + ".png")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    write(path, kit * px)
    return path


for n in ("sweater", "goalieSweater"):
    m = T.image(os.path.join(T.WORK, "parts", "cartoon", n + "_normal.png"), True).filepath
    path = number(n)
    obs[n].data.materials[0] = T.material(n + "Kit", path, m, m.replace("normal", "orm"), tint=False)


def cel():
    """Stepped light and ink, as styles.ts draws it."""
    for mat in {o.data.materials[0] for o in obs.values()}:
        t = mat.node_tree
        out = next(x for x in t.nodes if x.type == "OUTPUT_MATERIAL")
        bsdf = next(x for x in t.nodes if x.type == "BSDF_PRINCIPLED")
        paint = bsdf.inputs["Base Color"].links[0].from_socket
        diffuse, to, ramp, mix, glow = [t.nodes.new(k) for k in ("ShaderNodeBsdfDiffuse", "ShaderNodeShaderToRGB", "ShaderNodeValToRGB", "ShaderNodeMix", "ShaderNodeEmission")]
        diffuse.inputs[0].default_value = (1, 1, 1, 1)
        if "weater" in mat.name:
            t.links.new(bsdf.inputs["Normal"].links[0].from_socket, diffuse.inputs["Normal"])
        ramp.color_ramp.interpolation = "CONSTANT"
        e = ramp.color_ramp.elements
        e[0].position, e[0].color = 0, (0.40, 0.42, 0.50, 1)
        e[1].position, e[1].color = 0.80, (1, 1, 1, 1)
        k = e.new(0.42)
        k.color = (0.72, 0.74, 0.80, 1)
        mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
        mix.inputs[0].default_value = 1
        t.links.new(diffuse.outputs[0], to.inputs[0])
        t.links.new(to.outputs[0], ramp.inputs[0])
        t.links.new(paint, mix.inputs[6])
        t.links.new(ramp.outputs[0], mix.inputs[7])
        t.links.new(mix.outputs[2], glow.inputs[0])
        t.links.new(glow.outputs[0], out.inputs[0])
    ink = bpy.data.materials.new("Ink")
    ink.use_nodes = True
    ink.node_tree.nodes.clear()
    o, e = ink.node_tree.nodes.new("ShaderNodeOutputMaterial"), ink.node_tree.nodes.new("ShaderNodeEmission")
    e.inputs[0].default_value = (0.004, 0.006, 0.008, 1)
    ink.node_tree.links.new(e.outputs[0], o.inputs[0])
    ink.use_backface_culling = True
    for ob in obs.values():
        ob.data.materials.append(ink)
        m = ob.modifiers.new("Ink", "SOLIDIFY")
        m.thickness, m.offset, m.use_flip_normals, m.material_offset, m.use_rim = 0.009, 1.0, True, 1, False


def show(names):
    names = names + [other(n) for n in names if n.startswith("left")]
    for n, o in obs.items():
        o.hide_render = n not in names


def turn(bone, axis, degrees):
    """Turns a bone about an axis of the room, through its own joint; everything on it follows."""
    pb = rig.pose.bones[bone]
    bpy.context.view_layer.update()
    m = pb.matrix.copy()
    at = m.to_translation()
    pb.matrix = Matrix.Translation(at) @ Matrix.Rotation(math.radians(degrees), 4, Vector(axis)) @ Matrix.Translation(-at) @ m
    bpy.context.view_layer.update()


def rest():
    for pb in rig.pose.bones:
        pb.matrix_basis.identity()
    bpy.context.view_layer.update()


X, Z, UPWARD = (1, 0, 0), (0, 0, 1), tuple(FRAME["trunk"]["along"])


def crouch():
    for s in ("left", "right"):
        turn(s + "UpperLeg", X, -28)
        turn(s + "LowerLeg", X, 44)
        turn(s + "Foot", X, -16)
    turn("spine", X, -8)


POSES = {
    "armsForward": lambda: [turn(s + "UpperArm", X, -50) for s in ("left", "right")],
    "armAcross": lambda: [turn("leftUpperArm", Z, -55), turn("leftLowerArm", Z, -30)],
    "upright": lambda: [turn("hips", X, -36), turn("leftUpperLeg", X, 36), turn("rightUpperLeg", X, 36), turn("neck", X, 14), turn("head", X, 12)],
    "twisted": lambda: [turn("spine", UPWARD, 13), turn("chest", UPWARD, 13), turn("upperChest", UPWARD, 14)],
    "crouch": crouch,
    "legBack": lambda: [turn("leftUpperLeg", X, 40), turn("leftLowerLeg", X, 5)],
}
each = lambda *a: not ARGS or any(k in ARGS for k in a)
if "cel" in ARGS:
    cel()
tag = "cel-" if "cel" in ARGS else ""
at, tall = (0, -0.06, 0.88), 1.85
if each("skater"):
    show(SKATER)
    T.look(LOOK + tag + "skater.png", ("front", "side", "back", "three", "threeback"), at=at, size=tall, each=(720, 860))
if each("goalie"):
    show(GOALIE)
    T.look(LOOK + tag + "goalie.png", ("front", "side", "back", "three", "threeright"), at=at, size=tall, each=(760, 860))
if each("head"):
    c = Vector(J["head"]) + Vector((0, 0, 0.12))
    for name, wear in (("cage", ["cage", "helmet"]), ("visor", ["strap", "helmet"]), ("mask", ["mask"])):
        show(["skin", "sweater", *wear])
        T.look(LOOK + tag + "head-" + name + ".png", ("front", "three", "side", "threeback"), at=c, size=0.60, each=(560, 560))
if each("gear"):
    show(["leftGlove", "sweater"])
    h = Vector(FRAME["leftHand"]["grip"])
    T.look(LOOK + tag + "glove.png", ("front", "side", "three", (-1, -0.3, 0.2)), at=h, size=0.42, each=(560, 560))
    show(["leftSkate", "leftSock"])
    T.look(LOOK + tag + "skate.png", ("front", "side", "three", "back"), at=(0.2, -0.08, 0.2), size=0.52, each=(560, 560))
    show(["stickRight"])
    T.look(LOOK + tag + "stick.png", ("top", (0.3, -1, 0.5)), at=(0.8, -0.8, 0.02), size=0.6, each=(900, 560))
    show(["leftPad", "leftGoalieSkate"])
    T.look(LOOK + tag + "pad.png", ("front", "side", "back", "three"), at=(0.2, -0.1, 0.42), size=1.0, each=(560, 760))
    show(["leftCatcher", "rightBlocker"])
    T.look(LOOK + tag + "hands.png", ("front", "back", "three", "threeright"), at=(0, -0.5, 0.75), size=0.62, each=(1000, 620))
for name, pose in POSES.items():
    if not each("poses", name):
        continue
    for kind, names in (("", SKATER), ("goalie-", GOALIE)):
        if kind and "goalie" not in ARGS and ARGS:
            continue
        rest()
        pose()
        show(names)
        T.look(LOOK + tag + "pose-" + kind + name + ".png", ("three", "side", "threeback", "front"), at=at, size=1.95, each=(640, 760))
