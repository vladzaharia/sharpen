"""All parts into skater.glb and goalie.glb: mirrors what comes in pairs, packs the textures, makes the far levels, adds the
skeleton, a stance to stand in and the moves of moves.json.

  blender -b --factory-startup -P assemble.py -- <out folder> <style> [skater|goalie] [--draft]

Styles: real, fine (the dense twins, big textures), cartoon, bones. --draft: stand-ins for parts that are not there yet.
"""
import json, math, os, re, sys

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import tools
from rig import build_rig, rig as rig_of
from tools import WORK, ZONE, ZONES

args = sys.argv[sys.argv.index("--") + 1 :]
OUT, STYLE, DRAFT = args[0], args[1], "--draft" in args
PARTS = os.path.join(WORK, "parts")

# Where each part's textures go: a square of the sheet, u and v of its lower left corner and its side.
SHEET = 4096 if STYLE == "fine" else 2048
CLOTH, SKIN = (4096, 2048) if STYLE == "fine" else (1024, 512)
OTHER = STYLE not in ("real", "fine")
SKATER_TILES = {"head": (0.0, 0.5, 0.5), "glove": (0.5, 0.5, 0.5), "skate": (0.0, 0.0, 0.5), "pants": (0.5, 0.25, 0.25), "sock": (0.75, 0.25, 0.25), "stick": (0.5, 0.0, 0.25)}
GOALIE_TILES = {"goalie": (0.0, 0.0, 0.5), "skate": (0.0, 0.5, 0.5), "pants": (0.5, 0.75, 0.25), "sock": (0.75, 0.75, 0.25), "stick": (0.5, 0.5, 0.25)}
# object: (part file, texture folder and name, mesh it goes into, triangles kept at the second and the third level)
SKATER = {
    "skin": ("head", "head/skin", "skin", 0.4, 0.12), "helmet": ("head", "head/head", "gear", 0.4, 0.1), "cage": ("head", "head/head", "cage", 0.35, 0.12),
    "visor": ("head", "head/head", "visor", 0.5, 0.25), "strap": ("head", "head/head", "strap", 0.4, 0.15),
    "leftGlove": ("glove", "glove/glove", "gear", 0.3, 0.07), "leftSkate": ("skate", "skate/skate", "gear", 0.3, 0.07),
    "sweater": ("soft", "soft/sweater", "sweater", 0.35, 0.1), "pants": ("soft", "soft/pants", "gear", 0.4, 0.12), "leftSock": ("soft", "soft/sock", "gear", 0.4, 0.12),
    "stickRight": ("stick", "stick/stick", "stickRight", 0.4, 0.15), "stickLeft": ("stick", "stick/stick", "stickLeft", 0.4, 0.15),
}
GOALIE = {
    "skin": ("head", "head/skin", "skin", 0.4, 0.12), "mask": ("goalie", "goalie/goalie", "gear", 0.35, 0.1), "leftPad": ("goalie", "goalie/goalie", "gear", 0.35, 0.1),
    "leftCatcher": ("goalie", "goalie/goalie", "gear", 0.35, 0.1), "rightBlocker": ("goalie", "goalie/goalie", "gear", 0.35, 0.1),
    "leftGoalieSkate": ("skate", "skate/skate", "gear", 0.3, 0.08), "goalieSweater": ("soft", "soft/goalieSweater", "sweater", 0.35, 0.1),
    "goaliePants": ("soft", "soft/pants", "gear", 0.4, 0.12), "leftSock": ("soft", "soft/sock", "gear", 0.4, 0.12),
    "goalieStickRight": ("stick", "stick/stick", "stickRight", 0.4, 0.15), "goalieStickLeft": ("stick", "stick/stick", "stickLeft", 0.4, 0.15),
}
# The other styles come whole from one file, with one sheet for all gear, or none.
if OTHER:
    for table in (SKATER, GOALIE):
        for name, (_, tex, into, second, third) in list(table.items()):
            tex = f"{STYLE}/" + {"skin": "skin", "sweater": "sweater"}.get(into, STYLE)
            table[name] = (STYLE, tex, into, max(second, 0.45), max(third, 0.2))
    GOALIE["goalieSweater"] = (STYLE, f"{STYLE}/goalieSweater", "sweater", 0.45, 0.2)
    SKATER_TILES = GOALIE_TILES = {STYLE: (0.0, 0.0, 1.0)}
    SHEET = 1024
ONE_ONLY = {"leftCatcher"}  # not mirrored: the other hand has its own


def stand_in(name):
    """A plain shape along the bones the part covers, until the part is there."""
    J = rig_of()["joints"]
    of = {
        "skin": [("neck", "head", 0.05)], "helmet": [("head", "headTop", 0.12)], "mask": [("head", "headTop", 0.13)], "leftGlove": [("leftHand", "leftFingers2", 0.05)],
        "leftSkate": [("leftFoot", "leftFoot", 0.07)], "leftGoalieSkate": [("leftFoot", "leftFoot", 0.08)], "pants": [("hips", "leftLowerLeg", 0.12), ("hips", "rightLowerLeg", 0.12)],
        "leftSock": [("leftLowerLeg", "leftFoot", 0.07)], "sweater": [("hips", "neck", 0.18), ("leftUpperArm", "leftLowerArm", 0.09), ("leftLowerArm", "leftHand", 0.07), ("rightUpperArm", "rightLowerArm", 0.09), ("rightLowerArm", "rightHand", 0.07)],
        "leftPad": [("leftLowerLeg", "leftFoot", 0.13)], "leftCatcher": [("leftHand", "leftFingers2", 0.12)], "rightBlocker": [("rightHand", "rightFingers2", 0.12)],
    }
    of["goalieSweater"], of["goaliePants"] = of["sweater"], of["pants"]
    if "tick" in name:
        spans = [("stick", "stickLower", 0.014), ("stickLower", "stickBlade", 0.014)]
    else:
        spans = of.get(name, [("head", "headTop", 0.1)])
    made = []
    for a, b, r in spans:
        A, B = Vector(J[a]), Vector(J[b])
        d = (B - A) if a != b else Vector((0, -0.2, 0))
        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=1, location=(A + B) / 2 if a != b else A + d * 0.3)
        o = bpy.context.object
        o.scale = (r, r, d.length / 2 + r * 0.6)
        o.rotation_euler = d.to_track_quat("Z", "Y").to_euler()
        tools.only(o)
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        tools.weigh(o, {("leftFoot" if "kate" in name else a): 1.0})
        made.append(o)
    tools.only(made[0])
    for o in made:
        o.select_set(True)
    if len(made) > 1:
        bpy.ops.object.join()
    ob = bpy.context.object
    ob.name = name
    zone = {"helmet": "helmet", "mask": "helmet", "leftGlove": "glove", "pants": "pants", "goaliePants": "pants", "leftSock": "sock", "leftSkate": "skate", "leftGoalieSkate": "skate", "skin": "skin", "leftPad": "pad", "leftCatcher": "padTrim", "rightBlocker": "pad"}
    tools.zone(ob, zone.get(name, "shaft" if "tick" in name else "own"))
    return ob


def bring(names):
    """The objects wanted, from their files."""
    found = {}
    files = {}
    for n, (part, *_rest) in names.items():
        files.setdefault(part, []).append(n)
    for part, wanted in files.items():
        path = os.path.join(PARTS, part + ".blend")
        have = []
        if os.path.exists(path):
            with bpy.data.libraries.load(path, link=False) as (src, dst):
                twin = {n: n + "HD" if STYLE == "fine" and n + "HD" in src.objects else n for n in wanted}
                have = [n for n in wanted if twin[n] in src.objects]
                dst.objects = [twin[n] for n in have]
            for n, o in zip(have, dst.objects):
                o.name = n
                bpy.context.scene.collection.objects.link(o)
                o.parent = None
                for m in [m for m in o.modifiers if m.type == "ARMATURE"]:
                    o.modifiers.remove(m)
                tools.only(o)
                bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
                found[n] = o
        for n in wanted:
            if n in found:
                continue
            if n in ("visor", "strap", "cage", "helmet") and OTHER:
                continue
            if not DRAFT:
                raise SystemExit(f"{n} is missing in {path}")
            print("STAND-IN", n)
            found[n] = stand_in(n)
    return found


def larger(ob, by):
    """Head and helmet as large as a real helmet is (28 by 22.5 cm), growing from the joint of the head; the neck stays."""
    group = ob.vertex_groups.get("head")
    if not group:
        return
    at = Vector(rig_of()["joints"]["head"])
    for v in ob.data.vertices:
        w = next((g.weight for g in v.groups if g.group == group.index), 0)
        v.co += (v.co - at) * w * by


def other(name):
    return "right" + name[4:] if name.startswith("left") else "left" + name[5:] if name.startswith("right") else name


def swapped(bone):
    if bone.startswith("hem"):
        return bone.replace("Left", "*").replace("Right", "Left").replace("*", "Right")
    return other(bone)


def corner_keys(mesh):
    """One number for each corner of a face: its face and its point."""
    n = len(mesh.loops)
    points, sizes = np.zeros(n, np.int64), np.zeros(len(mesh.polygons), np.int64)
    mesh.loops.foreach_get("vertex_index", points)
    mesh.polygons.foreach_get("loop_total", sizes)
    return np.repeat(np.arange(len(sizes)), sizes) * len(mesh.vertices) + points


def by_corner(mesh):
    normals = np.zeros(len(mesh.loops) * 3)
    mesh.corner_normals.foreach_get("vector", normals)
    keys = corner_keys(mesh)
    order = np.argsort(keys)
    return keys[order], normals.reshape(-1, 3)[order]


def mirror(ob):
    """The same thing for the other side."""
    twin = ob.copy()
    twin.data = ob.data.copy()
    twin.name = other(ob.name)
    bpy.context.scene.collection.objects.link(twin)
    own = twin.data.has_custom_normals
    before = by_corner(twin.data) if own else None
    twin.data.transform(Matrix.Scale(-1, 4, (1, 0, 0)))
    twin.data.flip_normals()
    if own:
        # They are kept in terms of the edges around, which now go the other way.
        keys, normals = before
        now = corner_keys(twin.data)
        twin.data.normals_split_custom_set((normals[np.searchsorted(keys, now)] * (-1, 1, 1)).tolist())
    for g in twin.vertex_groups:
        g.name = "tmp-" + swapped(g.name)
    for g in twin.vertex_groups:
        g.name = g.name[4:]
    return twin


def pixels(path, size, fill):
    """A texture as an array, brought to size; a plain one when it is not there."""
    if not os.path.exists(path):
        return np.ones((size, size, 4), np.float32) * np.array([*fill, 1], np.float32)
    im = bpy.data.images.load(path, check_existing=False)
    im.colorspace_settings.name = "Non-Color"
    if im.size[0] != size or im.size[1] != size:
        im.scale(size, size)
    px = np.empty(size * size * 4, np.float32)
    im.pixels.foreach_get(px)
    bpy.data.images.remove(im)
    px = px.reshape(size, size, 4)
    return open_air(px) if path.endswith("_orm.png") else px


FILL = {"color": (1, 1, 1), "normal": (0.5, 0.5, 1), "orm": (1, 0.6, 0)}


def open_air(px):
    """Occlusion that kills all light is wrong for thin things: a runner in its holder, the wires of a cage. Metal lives on
    what it mirrors, so it keeps most of it; nothing goes darker than a third."""
    px[..., 0] = np.maximum(px[..., 0], np.where(px[..., 2] > 0.5, 0.85, 0.34))
    return px


def write(name, px):
    h, w = px.shape[:2]
    im = bpy.data.images.new(name, w, h)
    im.colorspace_settings.name = "Non-Color"
    im.pixels.foreach_set(px.ravel())
    path = os.path.join(OUT, "tmp", STYLE, name + ".png")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.filepath_raw, im.file_format = path, "PNG"
    im.save()
    bpy.data.images.remove(im)
    return path


def sheet(kind, tiles):
    """One set of textures for all gear."""
    done = {}
    for what, fill in FILL.items():
        px = np.ones((SHEET, SHEET, 4), np.float32) * np.array([*fill, 1], np.float32)
        for tex, (u, v, s) in tiles.items():
            folder = {"pants": "soft/pants", "sock": "soft/sock"}.get(tex, f"{tex}/{tex}")
            n, x, y = round(s * SHEET), round(u * SHEET), round(v * SHEET)
            px[y : y + n, x : x + n] = pixels(os.path.join(PARTS, f"{folder}_{what}.png"), n, fill)
        done[what] = write(f"{kind}-gear-{what}", px)
    return done


def simple_material(name, maps, alpha=None):
    """A material the glTF exporter understands; corner colors are multiplied in by every glTF viewer."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    t = mat.node_tree
    b = t.nodes["Principled BSDF"]

    def tex(path, plain):
        n = t.nodes.new("ShaderNodeTexImage")
        n.image = bpy.data.images.load(path, check_existing=True)
        n.image.colorspace_settings.name = "Non-Color" if plain else "sRGB"
        return n

    if maps:
        t.links.new(tex(maps["color"], False).outputs[0], b.inputs["Base Color"])
        s = t.nodes.new("ShaderNodeSeparateColor")
        t.links.new(tex(maps["orm"], True).outputs[0], s.inputs[0])
        t.links.new(s.outputs[1], b.inputs["Roughness"])
        t.links.new(s.outputs[2], b.inputs["Metallic"])
        n = t.nodes.new("ShaderNodeNormalMap")
        t.links.new(tex(maps["normal"], True).outputs[0], n.inputs["Color"])
        t.links.new(n.outputs[0], b.inputs["Normal"])
        # The exporter reads the shade of the corners from a group with this name.
        group = bpy.data.node_groups.get("glTF Material Output") or bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        if not group.interface.items_tree:
            group.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
        g = t.nodes.new("ShaderNodeGroup")
        g.node_tree = group
        t.links.new(s.outputs[0], g.inputs["Occlusion"])
    if alpha is not None:
        b.inputs["Alpha"].default_value = alpha
        b.inputs["Roughness"].default_value = 0.04
        b.inputs["Base Color"].default_value = (0.75, 0.8, 0.85, 1)
        mat.surface_render_method = "BLENDED"
    return mat


def finish(kind, names, tiles, gltf_name):
    tools.fresh()
    armature, rig = build_rig()
    found = bring(names)
    if not OTHER:
        for n in {"skin", "helmet", "cage", "visor", "strap", "mask"} & found.keys():
            larger(found[n], 0.07 if kind == "skater" else 0.03)
    for n in list(found):
        if n.startswith("left") and n not in ONE_ONLY:
            twin = mirror(found[n])
            found[twin.name] = twin
            names = {**names, twin.name: names[n]}
    gear = simple_material("Gear", sheet(kind, tiles))

    def own(tex, size):
        return {w: write(f"{kind}-{tex.split('/')[1]}-{w}", pixels(os.path.join(PARTS, f"{tex}_{w}.png"), size, f)) for w, f in FILL.items()}

    dress = names.get("sweater" if kind == "skater" else "goalieSweater")
    cloth = simple_material("Cloth", own(dress[1], CLOTH)) if dress else None
    skin = simple_material("Skin", own(names["skin"][1], SKIN)) if "skin" in names else None
    glass = simple_material("Visor", None, 0.16)
    groups = {}
    for n, ob in found.items():
        part, tex, into, second, third = names[n]
        tools.tint(ob)
        # The zone of a face, readable in every engine: u of the second UVs, in 32nds.
        z = ob.data.attributes.get("zone")
        layer = ob.data.uv_layers.new(name="Zone")
        ob.data.uv_layers.active_index = 0
        first = ob.data.uv_layers[0]
        first.name = "UVMap"
        tile = tiles.get({"soft/pants": "pants", "soft/sock": "sock"}.get(tex, tex.split("/")[1])) if into not in ("skin", "sweater", "visor") else None
        uv = np.empty(len(ob.data.loops) * 2, np.float32)
        first.data.foreach_get("uv", uv)
        uv = uv.reshape(-1, 2)
        if tile:
            uv = np.clip(uv, 0, 1) * tile[2] + np.array(tile[:2])
            first.data.foreach_set("uv", uv.astype(np.float32).ravel())
        zones = np.empty(len(ob.data.loops) * 2, np.float32)
        for p in ob.data.polygons:
            v = z.data[p.index].value if z else 0
            for i in p.loop_indices:
                zones[2 * i], zones[2 * i + 1] = (v + 0.5) / 32, 0.5
        layer.data.foreach_set("uv", zones)
        for a in [a.name for a in ob.data.attributes if a.name == "zone"]:
            ob.data.attributes.remove(ob.data.attributes[a])
        ob.data.materials.clear()
        ob.data.materials.append({"skin": skin, "sweater": cloth, "visor": glass}.get(into, gear))
        for level, keep in enumerate((1.0, second, third)):
            one = ob if level == 0 else ob.copy()
            if level:
                one.data = ob.data.copy()
                bpy.context.scene.collection.objects.link(one)
                tools.modify(one, "DECIMATE", ratio=keep, use_collapse_triangulate=True)
            groups.setdefault((into, level), []).append(one)
    total = {}
    for (into, level), obs in groups.items():
        tools.only(obs[0])
        for o in obs:
            o.select_set(True)
        if len(obs) > 1:
            bpy.ops.object.join()
        ob = bpy.context.object
        ob.name = ob.data.name = f"{into}_{level}"
        ob.data.color_attributes.active_color = ob.data.color_attributes["Tint"]
        ob.data.color_attributes.render_color_index = ob.data.color_attributes.active_color_index
        # At most four bones a corner, and never none.
        tools.only(ob)
        bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
        bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
        tools.bind(ob, armature)
        ob.data.calc_loop_triangles()
        total[level] = total.get(level, 0) + len(ob.data.loop_triangles)
        print(f"  {ob.name:14} {len(ob.data.loop_triangles):6} triangles")
    print(kind, "triangles by level", total)
    # What the program needs to know, kept in the file itself: the joints, and each bone's own place in glTF's axes.
    turn = Matrix.Rotation(-math.pi / 2, 4, "X")
    bind = {b.name: [round(v, 6) for col in (turn @ b.matrix_local).transposed() for v in col] for b in armature.data.bones}
    scene = bpy.context.scene
    scene["rig"] = json.dumps({k: rig[k] for k in ("lengths", "bones", "joints", "frames")})
    scene["bind"] = json.dumps(bind)
    moves(armature, kind)
    path = os.path.join(OUT, gltf_name)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", export_yup=True, export_apply=False, export_skins=True, export_def_bones=False, export_rest_position_armature=False,
        export_animations=True, export_animation_mode="ACTIONS", export_extras=True, export_vertex_color="ACTIVE", export_all_vertex_colors=False, export_image_format="AUTO", export_optimize_animation_size=True,
    )
    print("WROTE", path, os.path.getsize(path) // 1000, "KB")


def moves(armature, kind):
    """Moves worked out by the page's own solver (moves.json: by name, frames a second and each bone's place and turn from
    the bind, glTF axes), as animations any viewer can play. The first frame of the first is how the file stands."""
    path = os.path.join(WORK, f"moves-{kind}.json")
    if not os.path.exists(path):
        return
    data = json.load(open(path))
    back = Matrix.Rotation(math.pi / 2, 4, "X")
    order = [b.name for b in armature.data.bones]
    armature.animation_data_create()
    for name, move in data.items():
        action = bpy.data.actions.new(name)
        armature.animation_data.action = action
        for f, frame in enumerate(move["frames"]):
            bpy.context.scene.frame_set(f)
            world = {}
            for b in order:
                at, q = frame[b][:3], frame[b][3:]
                rest = armature.data.bones[b].matrix_local
                turned = (back.to_3x3() @ Quaternion((q[3], *q[:3])).to_matrix() @ back.to_3x3().inverted()) @ rest.to_3x3()
                m = turned.to_4x4()
                m.translation = back @ Vector(at)
                world[b] = m
            for b in order:
                pb = armature.pose.bones[b]
                pb.rotation_mode = "QUATERNION"
                parent = armature.data.bones[b].parent
                rest = armature.data.bones[b].matrix_local
                if parent:
                    local = (parent.matrix_local.inverted() @ rest).inverted() @ (world[parent.name].inverted() @ world[b])
                else:
                    local = rest.inverted() @ world[b]
                loc, rot, _ = local.decompose()
                if f and pb.rotation_quaternion.dot(rot) < 0:
                    rot.negate()
                pb.location, pb.rotation_quaternion = loc, rot
                pb.keyframe_insert("location", frame=f)
                pb.keyframe_insert("rotation_quaternion", frame=f)
        bpy.context.scene.render.fps = move["rate"]
        track = armature.animation_data.nla_tracks.new()
        track.name = name
        track.strips.new(name, 0, action)
        armature.animation_data.action = None


os.makedirs(OUT, exist_ok=True)
if STYLE == "bones":
    middle = {n: ("bones", "bones/bones", "bones", 0.4, 0.15) for n in ("skull", "spine", "ribs", "pelvis", "leftClavicle", "leftHumerus", "leftForearm", "leftHandBones", "leftFemur", "leftKneecap", "leftShin", "leftFootBones")}
    middle |= {n: ("bones", "bones/bones", "joints", 0.5, 0.3) for n in ("leftJoints", "midJoints")}
    SHEET = 64
    finish("skater", middle, {"bones": (0.0, 0.0, 1.0)}, "bones.glb")
    raise SystemExit
which = [a for a in args[2:] if not a.startswith("--")]
if not which or "skater" in which:
    finish("skater", SKATER, SKATER_TILES, f"{STYLE}-skater.glb")
if not which or "goalie" in which:
    finish("goalie", GOALIE, GOALIE_TILES, f"{STYLE}-goalie.glb")
