"""The skeleton inside the figure: bones, and a smooth cap in each joint for the program to color. Writes parts/bones.blend.

  blender -t 5 -b --factory-startup --disable-autoexec -P bones.py -- [grain in mm, 1.2] [again] [still] [HD]

bones_form.py makes the forms outside Blender and keeps them in parts/bones/cache; "again" makes them anew. Here they become light and
get weights, zones and UVs. Each object has a denser twin, <object>HD. "still": no pictures; "HD": pictures of the twins.
"""
import json, os, subprocess, sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import rig as R
import tools as T

ARGS = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
GRAIN = next((a for a in ARGS if a[0].isdigit()), "1.2")
CACHE = os.path.join(T.WORK, "parts", "bones", "cache")
FORMS = os.path.join(CACHE, f"forms-{GRAIN}.npz")
LOOK = os.path.join(T.WORK, "look", "bones-")
BONE = {"white": "#e9e2d3", "padTrim": "#2f8fe0"}  # for the pictures here


def sculpted():
    if "again" in ARGS or not os.path.exists(FORMS):
        os.makedirs(CACHE, exist_ok=True)
        with open(os.path.join(CACHE, "rig.json"), "w") as f:
            json.dump(R.rig(), f)
        run = ["uv", "run", "--no-project", "--with", "numpy", "--with", "scikit-image", "python", "-I", os.path.join(HERE, "bones_form.py")]
        subprocess.run([*run, FORMS, os.path.join(CACHE, "rig.json"), GRAIN], check=True)
    d = np.load(FORMS)
    for i, p in enumerate(json.loads(str(d["pieces"]))):
        yield p, d[f"v{i}"].astype(float), np.split(d[f"f{i}"], np.cumsum(d[f"n{i}"])[:-1])


def lighter(ob, triangles, half):
    """Collapses edges down to the number of triangles. Of a bone on the middle plane there is half; it gets the other here."""
    b = bmesh.new()
    b.from_mesh(ob.data)
    bmesh.ops.remove_doubles(b, verts=b.verts, dist=2e-6)
    b.to_mesh(ob.data)
    b.free()
    ratio = triangles / len(ob.data.polygons) / (2 if half else 1)
    if ratio < 1:
        T.modify(ob, "DECIMATE", ratio=ratio, use_collapse_triangulate=True)
    if half:
        b = bmesh.new()
        b.from_mesh(ob.data)
        for v in b.verts:
            if v.is_boundary or v.co.x < 0:
                v.co.x = 0
        bmesh.ops.dissolve_degenerate(b, edges=b.edges, dist=1e-5)
        bmesh.ops.delete(b, geom=[f for f in b.faces if all(v.co.x == 0 for v in f.verts)], context="FACES")  # would lie on its own mirror
        b.to_mesh(ob.data)
        b.free()
        T.modify(ob, "MIRROR", use_axis=(True, False, False), merge_threshold=1e-5)


def build(level):
    """All objects at one level: the pieces, joined by name."""
    parts = {}
    for p, v, f in sculpted():
        if p.get("level", level) != level:
            continue
        ob = T.mesh(p["object"], v, f)
        if "low" in p:
            lighter(ob, p["low"] * (4 if level == "high" else 1), p["half"])
        T.smooth(ob)
        T.weigh(ob, p["weights"])
        T.zone(ob, "padTrim" if "Joints" in p["object"] else "white")
        parts.setdefault(p["object"], []).append(ob)
    out = []
    for name, obs in parts.items():
        T.only(obs[0])
        for o in obs:
            o.select_set(True)
        if len(obs) > 1:
            bpy.ops.object.join()
        obs[0].name = obs[0].data.name = name + ("HD" if level == "high" else "")
        out.append(obs[0])
        b = bmesh.new()
        b.from_mesh(obs[0].data)
        if any(e.is_boundary for e in b.edges):
            print("OPEN", name, sum(e.is_boundary for e in b.edges), "edges")
        b.free()
    # One UV map over all of them.
    T.only(out[0])
    for o in out:
        o.select_set(True)
        o.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.2, island_margin=0.002, scale_to_bounds=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    return out


def mirrored(obs):
    """The right side, for the pictures."""
    out = []
    for o in [o for o in obs if o.name.startswith("left")]:
        c = o.copy()
        c.data = o.data.copy()
        c.name = "right" + o.name[4:]
        bpy.context.scene.collection.objects.link(c)
        c.data.transform(Matrix.Scale(-1, 4, (1, 0, 0)))
        c.data.flip_normals()
        for g in c.vertex_groups:
            g.name = g.name.replace("left", "right")
        out.append(c)
    return out


def pose(rig, turns):
    """turns: {bone: [(axis in the bind pose's own directions, degrees)]}, about the bone's head."""
    for b in rig.pose.bones:
        b.matrix_basis = Matrix()
        for axis, deg in turns.get(b.name, []):
            rest = b.bone.matrix_local.to_3x3()
            b.matrix_basis = (rest.inverted() @ Matrix.Rotation(np.radians(deg), 3, Vector(axis)) @ rest).to_4x4() @ b.matrix_basis
    bpy.context.view_layer.update()


def pictures(obs, tag):
    all_ = obs + mirrored(obs)
    for o in all_:
        T.tint(o, BONE)
        o.data.materials.clear()
        o.data.materials.append(T.material("Bone", rough=0.5))
    rig, r = R.build_rig()
    rig.hide_render = True
    for o in all_:
        T.bind(o, rig)
    x, up = (1, 0, 0), r["frames"]["trunk"]["along"]
    trunk = ("spine", "chest", "upperChest")
    poses = {
        "bind": {},
        "crouch": {"hips": [(x, 14)], **{s + b: [(x, a)] for s in ("left", "right") for b, a in (("UpperLeg", -44), ("LowerLeg", 42), ("Foot", -12))}, "neck": [(x, -12)], "head": [(x, -12)]},
        "twist": {b: [(up, 40 / 3), (x, 40 / 3)] for b in trunk},
        "stride": {"leftUpperLeg": [(x, 40)], "leftLowerLeg": [(x, -25)], "leftUpperArm": [(x, -50)], "rightUpperArm": [(x, -50)], "neck": [(x, -10)], "head": [(x, -15)]},
    }
    for name, turns in poses.items():
        pose(rig, turns)
        T.look(f"{LOOK}{tag}{name}.png", ("front", "side", "back", "three"), each=(620, 800), objects=all_)
    pose(rig, {})
    J = {k: Vector(v) for k, v in r["joints"].items()}
    near = lambda name, at, size, views=("front", "side", "back", "three"): T.look(f"{LOOK}{tag}{name}.png", views, at=at, size=size, each=(620, 700))
    near("skull", J["head"] + Vector((0, -0.02, 0.09)), 0.32)
    near("trunk", (J["chest"] + J["upperChest"]) / 2, 0.62)
    near("pelvis", J["hips"] + Vector((0, 0, 0.02)), 0.36)
    near("knee", J["leftLowerLeg"], 0.26)
    near("arm", (J["leftLowerArm"] + J["leftHand"]) / 2, 0.36)
    near("hand", J["leftHand"] + Vector((-0.03, -0.06, -0.02)), 0.17, ("front", "side", "right", "three"))
    near("foot", J["leftFoot"] + Vector((0.01, -0.07, -0.02)), 0.27, ("front", "side", "right", "three"))


T.fresh()
near = build("low")
T.counts(near)
far = build("high")
T.counts(far)
T.save("bones")
hidden, shown = (near, far) if "HD" in ARGS else (far, near)
if "still" not in ARGS:
    for o in hidden:
        bpy.data.objects.remove(o)
    pictures(shown, "HD-" if "HD" in ARGS else "")
