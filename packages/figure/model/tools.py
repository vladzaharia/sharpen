"""What every part's script shares, inside Blender 5.3: a clean scene, pictures, zones, weights, baking, saving.

  blender -b --factory-startup -P <part>.py -- [args]     (scripts put this folder on sys.path themselves)
"""
import math, os, sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.environ.get("FIGURE_WORK", os.path.expanduser("~/hone-measure/run/figure-3d"))

# A face's zone says which color of the kit it takes. Zone 0 keeps the texture's own color.
ZONES = [
    "own", "helmet", "helmetTrim", "cage", "glove", "gloveTrim", "pants", "pantsTrim", "sock", "sockTrim", "skate", "skateTrim",
    "shaft", "shaftTrim", "tape", "grip", "pad", "padTrim", "black", "white", "steel", "strap", "jersey", "jerseyTrim", "skin", "holder",
]
ZONE = {n: i for i, n in enumerate(ZONES)}
# Only for pictures made here, and for the colors a plain viewer shows. sRGB hex.
LOOKS = {
    "own": "#ffffff", "helmet": "#16181b", "helmetTrim": "#0b0c0d", "cage": "#c9ced3", "glove": "#17191c", "gloveTrim": "#eceff1",
    "pants": "#121417", "pantsTrim": "#eceff1", "sock": "#3f8fd6", "sockTrim": "#eceff1", "skate": "#141518", "skateTrim": "#e9ecee",
    "shaft": "#1b1d20", "shaftTrim": "#3f8fd6", "tape": "#101113", "grip": "#f1f1ee", "pad": "#f2f3f3", "padTrim": "#3f8fd6",
    "black": "#0c0d0e", "white": "#f2f3f3", "steel": "#d5d9dc", "strap": "#1a1b1d", "jersey": "#4aa3df", "jerseyTrim": "#eceff1",
    "skin": "#c79a7c", "holder": "#f2f3f3",
}


def fresh():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"


def linear(hexa):
    rgb = [int(hexa[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb] + [1.0]


def mesh(name, verts, faces, uvs=None, collection=None):
    """A mesh object from lists or arrays. uvs: one [u, v] for each corner, in face order."""
    m = bpy.data.meshes.new(name)
    m.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(map(int, f)) for f in faces])
    if uvs is not None:
        layer = m.uv_layers.new(name="UVMap")
        layer.data.foreach_set("uv", np.asarray(uvs, np.float32).ravel())
    m.update()
    ob = bpy.data.objects.new(name, m)
    (collection or bpy.context.scene.collection).objects.link(ob)
    return ob


def only(ob):
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob


def smooth(ob, angle=None):
    only(ob)
    if angle is None:
        bpy.ops.object.shade_smooth()
    else:
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(angle))


def modify(ob, kind, apply=True, **settings):
    only(ob)
    mod = ob.modifiers.new(kind.title(), kind)
    for k, v in settings.items():
        setattr(mod, k, v)
    if apply:
        bpy.ops.object.modifier_apply(modifier=mod.name)
    return mod


def zone(ob, name, faces=None):
    """Gives faces (all, a list of numbers, or a test on the face's center) the zone."""
    m = ob.data
    layer = m.attributes.get("zone") or m.attributes.new("zone", "INT", "FACE")
    for p in m.polygons:
        if faces is None or (faces(p.center) if callable(faces) else p.index in faces):
            layer.data[p.index].value = ZONE[name]


def weigh(ob, weights):
    """weights: {bone: number, or an array with one value for each vertex}. Vertices keep at most 4 bones; the sum becomes 1."""
    n = len(ob.data.vertices)
    names = list(weights)
    w = np.stack([np.broadcast_to(np.asarray(weights[k], float), (n,)) for k in names], 1).copy()
    if w.shape[1] > 4:
        cut = np.sort(w, 1)[:, -4][:, None]
        w[w < cut] = 0
    w[w < 0.01] = 0
    w /= np.maximum(w.sum(1, keepdims=True), 1e-9)
    ob.vertex_groups.clear()
    for j, k in enumerate(names):
        g = ob.vertex_groups.new(name=k)
        for i in np.nonzero(w[:, j])[0]:
            g.add([int(i)], float(w[i, j]), "REPLACE")


def bind(ob, rig):
    m = ob.modifiers.new("Rig", "ARMATURE")
    m.object = rig
    ob.parent = rig


def image(path, plain=False):
    im = bpy.data.images.load(path, check_existing=True)
    if plain:
        im.colorspace_settings.name = "Non-Color"
    return im


def material(name, color=None, normal=None, orm=None, rough=0.6, metal=0.0, tint=True):
    """The part's look for pictures: textures by path, times the zone's color."""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    t = mat.node_tree
    t.nodes.clear()
    out, bsdf = t.nodes.new("ShaderNodeOutputMaterial"), t.nodes.new("ShaderNodeBsdfPrincipled")
    t.links.new(bsdf.outputs[0], out.inputs[0])
    bsdf.inputs["Roughness"].default_value, bsdf.inputs["Metallic"].default_value = rough, metal
    mix = t.nodes.new("ShaderNodeMix")
    mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
    mix.inputs[0].default_value = 1
    mix.inputs[6].default_value = mix.inputs[7].default_value = (1, 1, 1, 1)
    t.links.new(mix.outputs[2], bsdf.inputs["Base Color"])
    if tint:
        a = t.nodes.new("ShaderNodeVertexColor")
        a.layer_name = "Tint"
        t.links.new(a.outputs[0], mix.inputs[6])

    def tex(path, plain):
        n = t.nodes.new("ShaderNodeTexImage")
        n.image = image(path, plain)
        return n

    if color:
        t.links.new(tex(color, False).outputs[0], mix.inputs[7])
    if normal:
        n = t.nodes.new("ShaderNodeNormalMap")
        t.links.new(tex(normal, True).outputs[0], n.inputs["Color"])
        t.links.new(n.outputs[0], bsdf.inputs["Normal"])
    if orm:
        s = t.nodes.new("ShaderNodeSeparateColor")
        t.links.new(tex(orm, True).outputs[0], s.inputs[0])
        t.links.new(s.outputs[1], bsdf.inputs["Roughness"])
        t.links.new(s.outputs[2], bsdf.inputs["Metallic"])
    return mat


def tint(ob, looks=None):
    """Corner colors from the zones, so that pictures here and plain viewers show the kit."""
    looks = {**LOOKS, **(looks or {})}
    m = ob.data
    old = m.color_attributes.get("Tint")
    if old:
        m.color_attributes.remove(old)
    layer = m.color_attributes.new("Tint", "BYTE_COLOR", "CORNER")
    z = m.attributes.get("zone")
    for p in m.polygons:
        c = linear(looks[ZONES[z.data[p.index].value if z else 0]])
        for i in p.loop_indices:
            layer.data[i].color = c
    m.color_attributes.active_color = layer


def bake(low, highs, out, size=1024, cage=0.01, reach=0.0, samples=32, passes=("normal", "ao")):
    """High onto low, tangent space, OpenGL (green up). Writes <out>_normal.png and <out>_ao.png."""
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.samples = samples
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "METAL"
        prefs.get_devices()
        for dev in prefs.devices:
            dev.use = True
        s.cycles.device = "GPU"
    except Exception as e:
        print("bake on the CPU:", e)
    done = {}
    keep = list(low.data.materials)
    for kind in passes:
        im = bpy.data.images.new(f"bake-{kind}", size, size, float_buffer=kind == "normal")
        im.colorspace_settings.name = "Non-Color"
        mat = bpy.data.materials.new("bake")
        mat.use_nodes = True
        n = mat.node_tree.nodes.new("ShaderNodeTexImage")
        n.image = im
        mat.node_tree.nodes.active = n
        low.data.materials.clear()
        low.data.materials.append(mat)
        bpy.ops.object.select_all(action="DESELECT")
        for h in highs:
            h.select_set(True)
        low.select_set(True)
        bpy.context.view_layer.objects.active = low
        bpy.ops.object.bake(
            type="NORMAL" if kind == "normal" else "AO", use_selected_to_active=bool(highs), cage_extrusion=cage, max_ray_distance=reach, margin=max(4, size // 128)
        )
        path = f"{out}_{kind}.png"
        im.filepath_raw, im.file_format = path, "PNG"
        im.save()
        done[kind] = path
    low.data.materials.clear()
    for m in keep:
        low.data.materials.append(m)
    return done


def light(strength=1.0):
    """A quiet studio: a big soft key, a fill, a rim and a grey floor-to-wall."""
    s = bpy.context.scene
    w = bpy.data.worlds.new("Studio")
    s.world = w
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.6, 0.66, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 0.55 * strength
    for name, at, size, watts in (("Key", (2.2, -3.0, 3.6), 2.0, 260), ("Fill", (-3.2, -1.6, 2.0), 3.0, 90), ("Rim", (0.4, 3.4, 3.2), 1.6, 240)):
        l = bpy.data.lights.new(name, "AREA")
        l.energy, l.size = watts * strength, size
        o = bpy.data.objects.new(name, l)
        o.location = at
        o.rotation_euler = (Vector((0, 0, 0.9)) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
        s.collection.objects.link(o)


def look(path, views=("front", "side", "back", "three"), at=None, size=None, each=(640, 800), objects=None, clay=False, lens=70):
    """One picture with the views side by side. at: the middle; size: the height shown, in meters. Both are found when not given."""
    s = bpy.context.scene
    if not any(o.type == "LIGHT" for o in s.objects):
        light()
    s.render.engine = "BLENDER_EEVEE"
    s.view_settings.view_transform = "AgX"
    s.render.resolution_x, s.render.resolution_y = each
    s.render.film_transparent = False
    shown = objects or [o for o in s.objects if o.type == "MESH" and not o.hide_render]
    if at is None or size is None:
        dg = bpy.context.evaluated_depsgraph_get()
        pts = np.array([o.evaluated_get(dg).matrix_world @ Vector(c) for o in shown for c in o.evaluated_get(dg).bound_box])
        lo, hi = pts.min(0), pts.max(0)
        at = at if at is not None else (lo + hi) / 2
        size = size or float(max(hi[2] - lo[2], np.linalg.norm(hi[:2] - lo[:2]) * each[1] / each[0])) * 1.12
    cam = bpy.data.objects.new("Look", bpy.data.cameras.new("Look"))
    s.collection.objects.link(cam)
    s.camera = cam
    cam.data.lens, cam.data.sensor_fit, cam.data.sensor_height = lens, "VERTICAL", 24
    cam.data.clip_start = 0.01
    far = size / 2 / (12 / lens)
    ways = {"front": (0, -1, 0.12), "side": (1, 0, 0.12), "right": (-1, 0, 0.12), "back": (0, 1, 0.12), "three": (0.75, -0.95, 0.35), "threeback": (-0.7, 0.95, 0.4),
            "top": (0, -0.05, 1), "under": (0, -0.3, -1), "threeright": (-0.75, -0.95, 0.35)}
    keep = s.view_layers[0].material_override
    if clay:
        m = bpy.data.materials.new("Clay")
        m.use_nodes = True
        b = m.node_tree.nodes["Principled BSDF"]
        b.inputs["Base Color"].default_value, b.inputs["Roughness"].default_value = (0.42, 0.42, 0.43, 1), 0.55
        s.view_layers[0].material_override = m
    shots = []
    for v in views:
        d = Vector(ways[v] if isinstance(v, str) else v).normalized()
        cam.location = Vector(at) + d * far
        cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
        tmp = f"{path}.{len(shots)}.png"
        s.render.filepath = tmp
        bpy.ops.render.render(write_still=True)
        im = bpy.data.images.load(tmp)
        px = np.empty(len(im.pixels), np.float32)
        im.pixels.foreach_get(px)
        shots.append(px.reshape(im.size[1], im.size[0], 4))
        bpy.data.images.remove(im)
        os.remove(tmp)
    s.view_layers[0].material_override = keep
    all_ = np.concatenate(shots, 1)
    sheet = bpy.data.images.new("sheet", all_.shape[1], all_.shape[0])
    sheet.pixels.foreach_set(all_.ravel())
    sheet.filepath_raw, sheet.file_format = path, "PNG"
    sheet.save()
    bpy.data.images.remove(sheet)
    bpy.data.objects.remove(cam)
    print("LOOK", path)


def save(part):
    """The part as a .blend for the assembly."""
    os.makedirs(os.path.join(WORK, "parts"), exist_ok=True)
    p = os.path.join(WORK, "parts", part + ".blend")
    bpy.ops.wm.save_as_mainfile(filepath=p, compress=True)
    print("SAVED", p)


def counts(objects=None):
    n = 0
    for o in objects or [o for o in bpy.context.scene.objects if o.type == "MESH"]:
        o.data.calc_loop_triangles()
        n += len(o.data.loop_triangles)
        print(f"{o.name:24} {len(o.data.loop_triangles):7} triangles {len(o.data.vertices):7} vertices")
    print("all", n)
    return n
