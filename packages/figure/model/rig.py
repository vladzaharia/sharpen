"""The one skeleton everybody shares: joints, frames, bones. Run it to write rig.json; import it inside Blender for build_rig().

Meters. Blender's axes: z up, the figure faces -Y, its LEFT side is +X. (glTF: +Y up, faces +Z, left is +X.)
Lengths are those of the film's skeletons, so a stance fits without stretching: hips 2x.11, thigh .45, shank .44,
trunk .47, neck .10 above it, crown .29 above the neck point, shoulders 2x.20, upper arm .30, forearm .27, ankle .12 above the ice.
"""
import json, math, os

HERE = os.path.dirname(os.path.abspath(__file__))


def add(a, b, k=1.0):
    return [a[i] + b[i] * k for i in range(3)]


def sub(a, b):
    return add(a, b, -1.0)


def dot(a, b):
    return sum(x * y for x, y in zip(a, b))


def cross(a, b):
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


def unit(a):
    n = math.sqrt(dot(a, a))
    return [x / n for x in a]


def square(a, to):
    """What of a lies square to the unit vector `to`, as a unit vector."""
    return unit(add(a, to, -dot(a, to)))


def rig():
    d = math.radians
    J = {}
    # Legs: shank 30 degrees ahead of upright, thigh 45 back. A quiet hockey stance, halfway between standing and deep.
    ankle = [0.19, 0.0, 0.12]
    thigh = math.sqrt(0.45**2 - 0.08**2)
    knee = [0.19, -0.44 * math.sin(d(30)), 0.12 + 0.44 * math.cos(d(30))]
    hip = [0.11, knee[1] + thigh * math.sin(d(45)), knee[2] + thigh * math.cos(d(45))]
    mid = [0.0, hip[1], hip[2]]
    up = [0.0, -math.sin(d(40)), math.cos(d(40))]  # the trunk's own up
    fwd = [0.0, -math.cos(d(40)), -math.sin(d(40))]  # out of the chest
    thorax = add(mid, up, 0.47)
    nape = add(thorax, up, 0.10)  # the film's "neck"
    nod = [0.0, -math.sin(d(12)), math.cos(d(12))]
    crown = add(nape, nod, 0.29)  # the film's "head": top of the head
    J["hips"] = mid
    J["spine"] = add(mid, up, 0.10)
    J["chest"] = add(mid, up, 0.23)
    J["upperChest"] = add(mid, up, 0.36)
    J["neck"] = add(thorax, up, 0.03)
    J["head"] = add(add(nape, nod, 0.075), [0, 1, 0], 0.012)
    J["headTop"] = crown
    shoulder = add(add(thorax, [1, 0, 0], 0.20), up, -0.02)
    elbow = add(shoulder, unit([0.50, -0.10, -0.86]), 0.30)
    f = unit([-0.35, -0.85, -0.40])
    wrist = add(elbow, f, 0.27)
    J["leftShoulder"] = add(add(thorax, [1, 0, 0], 0.035), up, -0.03)
    J["leftUpperArm"], J["leftLowerArm"], J["leftHand"] = shoulder, elbow, wrist
    J["leftUpperLeg"], J["leftLowerLeg"], J["leftFoot"] = hip, knee, ankle
    # The closed hand: thumb side up the grip, palm to the middle.
    thumb = square([0, 0, 1], f)
    palm = unit(cross(f, thumb))
    palm = palm if palm[0] < 0 else [-x for x in palm]
    grip = add(add(wrist, f, 0.085), palm, 0.012)
    toe = unit([math.sin(d(8)), -math.cos(d(8)), 0])
    frames = {
        "leftHand": {"at": wrist, "along": f, "thumb": thumb, "palm": palm, "grip": grip},
        "leftFoot": {"at": ankle, "along": toe, "up": [0, 0, 1], "under": [ankle[0], ankle[1], 0.0]},
        "head": {"at": J["head"], "along": nod, "ahead": square([0, -1, 0], nod), "crown": crown},
        "trunk": {"at": mid, "along": up, "ahead": fwd, "thorax": thorax, "nape": nape},
    }
    # Fingers bend around the grip: four fingers as one, in two joints, and a thumb.
    J["leftFingers1"] = add(add(wrist, f, 0.105), palm, -0.012)
    J["leftFingers2"] = add(add(wrist, f, 0.128), palm, 0.022)
    J["leftThumb"] = add(add(add(wrist, f, 0.045), thumb, 0.035), palm, 0.012)
    tails = {
        "leftFingers2": add(add(wrist, f, 0.095), palm, 0.045),
        "leftThumb": add(add(add(wrist, f, 0.105), thumb, 0.048), palm, 0.035),
        "leftHand": J["leftFingers1"],
        "leftFoot": add(ankle, toe, 0.19),
        "head": crown,
    }
    for k in [k for k in J if k.startswith("left")]:
        J["right" + k[4:]] = [-J[k][0], *J[k][1:]]
    for k in [k for k in tails if k.startswith("left")]:
        tails["right" + k[4:]] = [-tails[k][0], *tails[k][1:]]
    for k in ("leftHand", "leftFoot"):
        frames["right" + k[4:]] = {n: [-v[0], *v[1:]] for n, v in frames[k].items()}
    # The sweater's hem hangs on eight small bones around the waist, each free to swing. The runtime moves them.
    parents = {
        "root": None, "hips": "root", "spine": "hips", "chest": "spine", "upperChest": "chest", "neck": "upperChest", "head": "neck",
        "stick": "root", "stickLower": "stick", "stickBlade": "stickLower",
    }
    J["root"] = [0.0, 0.0, 0.0]
    for s in ("left", "right"):
        parents |= {
            s + "Shoulder": "upperChest", s + "UpperArm": s + "Shoulder", s + "LowerArm": s + "UpperArm", s + "Hand": s + "LowerArm",
            s + "Fingers1": s + "Hand", s + "Fingers2": s + "Fingers1", s + "Thumb": s + "Hand",
            s + "UpperLeg": "hips", s + "LowerLeg": s + "UpperLeg", s + "Foot": s + "LowerLeg",
        }
    base = add(mid, up, 0.13)  # the waist ring the hem hangs from
    for i, n in enumerate(["hemFront", "hemFrontLeft", "hemLeft", "hemBackLeft", "hemBack", "hemBackRight", "hemRight", "hemFrontRight"]):
        a = i * math.pi / 4
        out = add([math.sin(a) * 0.20, 0, 0], fwd, math.cos(a) * 0.15)
        J[n] = add(base, out)
        # They hang along the trunk, a little toward the ground.
        tails[n] = add(J[n], unit(add([-x for x in up], [0, 0, -1], 0.6)), 0.25)
        parents[n] = "spine"
    # The stick lies on the ice beside the figure in the bind pose: butt, a joint in the lower third for flex, heel, toe.
    # Its frame: along the shaft, and "up" the side of the blade away from the ice.
    J["stick"], J["stickLower"], J["stickBlade"] = [0.75, 0.6, 0.02], [0.75, -0.25, 0.02], [0.75, -0.842, 0.02]
    tails["stickBlade"] = [0.75 + 0.205, -0.842 - 0.205, 0.02]
    lengths = {"thigh": 0.45, "shank": 0.44, "upperArm": 0.30, "forearm": 0.27, "trunk": 0.47, "nape": 0.10, "crown": 0.29,
               "hip": 0.11, "shoulder": 0.20, "ankle": 0.12, "shaft": 1.442, "blade": 0.29}
    child = {"root": "hips", "hips": "spine", "spine": "chest", "chest": "upperChest", "upperChest": "neck", "neck": "head", "stick": "stickLower", "stickLower": "stickBlade"}
    for s in ("left", "right"):
        child |= {s + a: s + b for a, b in (("Shoulder", "UpperArm"), ("UpperArm", "LowerArm"), ("LowerArm", "Hand"), ("Fingers1", "Fingers2"), ("UpperLeg", "LowerLeg"), ("LowerLeg", "Foot"))}
    bones = [{"name": n, "parent": p, "head": J[n], "tail": tails.get(n) or J[child[n]]} for n, p in parents.items()]
    return {"unit": "meters", "axes": "z up, faces -y, left is +x", "lengths": lengths, "bones": bones, "joints": J, "frames": frames}


def build_rig(name="Rig"):
    """The armature, inside Blender. Every bone deforms except root."""
    import bpy
    from mathutils import Vector

    r = rig()
    arm = bpy.data.armatures.new(name)
    ob = bpy.data.objects.new(name, arm)
    bpy.context.scene.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    for b in r["bones"]:
        e = arm.edit_bones.new(b["name"])
        e.head, e.tail = Vector(b["head"]), Vector(b["tail"])
        if (e.tail - e.head).length < 1e-4:
            e.tail = e.head + Vector((0, 0, 0.05))
        e.use_deform = b["name"] != "root"
        if b["parent"]:
            e.parent = arm.edit_bones[b["parent"]]
    bpy.ops.object.mode_set(mode="OBJECT")
    return ob, r


if __name__ == "__main__":
    out = rig()
    rounded = json.loads(json.dumps(out), parse_float=lambda x: round(float(x), 5))
    with open(os.path.join(HERE, "rig.json"), "w") as f:
        json.dump(rounded, f, indent=1)
    for n, p in rounded["joints"].items():
        print(f"{n:16}", p)
