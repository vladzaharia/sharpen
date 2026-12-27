"""The padded body under the cloth: rounded cones and boxes on the rig's bones, and the poses it can take. Numbers only, no Blender.

Points are given in the bind pose. A pose is {bone: rotation} in the bind pose's own axes, about the bone's head.
"""
import numpy as np

import rig as R

RIG = R.rig()
J = {k: np.array(v, float) for k, v in RIG["joints"].items()}
PARENT = {b["name"]: b["parent"] for b in RIG["bones"]}
BONES = [b["name"] for b in RIG["bones"]]
UP, AHEAD = np.array(RIG["frames"]["trunk"]["along"]), np.array(RIG["frames"]["trunk"]["ahead"])
SIDES = ("left", "right")


def unit(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


def turn(axis, degrees):
    a, t = unit(axis), np.radians(degrees)
    K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + np.sin(t) * K + (1 - np.cos(t)) * K @ K


def bring(a, b):
    """The shortest turn from direction a to direction b."""
    a, b = unit(a), unit(b)
    c = np.cross(a, b)
    if np.linalg.norm(c) < 1e-9:
        return np.eye(3)
    return turn(c, np.degrees(np.arctan2(np.linalg.norm(c), a @ b)))


def part(Q, k):
    """The share k of a turn."""
    t = np.degrees(np.arccos(np.clip((np.trace(Q) - 1) / 2, -1, 1)))
    if t < 1e-6:
        return np.eye(3)
    return turn([Q[2, 1] - Q[1, 2], Q[0, 2] - Q[2, 0], Q[1, 0] - Q[0, 1]], t * k)


def pose_matrices(pose):
    """{bone: 4x4} from the bind pose to the pose."""
    out = {}
    for b in BONES:
        T = np.eye(4)
        if b in pose:
            Q = pose[b]
            T[:3, :3], T[:3, 3] = Q, J[b] - Q @ J[b]
        out[b] = (out[PARENT[b]] if PARENT[b] else np.eye(4)) @ T
    return out


def standing():
    """Upright, arms straight out, legs straight down: how the clothes are put on."""
    pose = {"hips": turn([1, 0, 0], -40)}
    H = pose["hips"]
    for s, k in (("left", 1), ("right", -1)):
        thigh, shank = J[s + "LowerLeg"] - J[s + "UpperLeg"], J[s + "Foot"] - J[s + "LowerLeg"]
        pose[s + "UpperLeg"] = bring(thigh, H.T @ [0.09 * k, 0.02, -0.44])
        pose[s + "LowerLeg"] = bring(shank, (H @ pose[s + "UpperLeg"]).T @ [0.05 * k, 0.03, -0.44])
        arm, fore = J[s + "LowerArm"] - J[s + "UpperArm"], J[s + "Hand"] - J[s + "LowerArm"]
        pose[s + "UpperArm"] = bring(arm, H.T @ [k, -0.05, -0.22])
        pose[s + "LowerArm"] = bring(fore, (H @ pose[s + "UpperArm"]).T @ [k, -0.25, -0.22])
    return pose


def reaching():
    """Deeper, twisted and with the arms far ahead: from here the cloth comes back into the bind pose with slack, and falls into folds."""
    twist = turn(UP, 9)
    pose = {"hips": turn([1, 0, 0], 4), "spine": turn([1, 0, 0], 6) @ twist, "chest": twist}
    for s in SIDES:
        pose[s + "UpperArm"] = turn([1, 0, 0], -38)  # up and ahead
        pose[s + "LowerArm"] = turn([1, 0, 0], 22)
    return pose


def poses():
    """Where a player's arms, trunk and legs go: the cloth is simulated there too, and the weights are fitted to it."""
    x, tilt = [1, 0, 0], [0, 1, 0]

    def one(s, k):
        o = "right" if s == "left" else "left"
        return {
            # One arm across the body, the other drawn back and out, the trunk turned.
            "spine": turn(UP, 13 * k), "chest": turn(UP, 13 * k),
            s + "UpperArm": turn(UP, -40 * k) @ turn(x, -22), s + "LowerArm": turn(UP, -25 * k),
            o + "UpperArm": turn(x, 32) @ turn(tilt, 24 * k), o + "LowerArm": turn(x, 15),
        }

    back = {b: turn(x, -13) for b in ("spine", "chest", "upperChest")}
    reach = {s + "UpperArm": turn(x, -50) for s in SIDES} | {s + "LowerArm": turn(x, 25) for s in SIDES}
    low = {s + "UpperArm": turn(x, 28) @ turn(UP, -18 * k) for s, k in (("left", 1), ("right", -1))}
    legs_up = {s + "UpperLeg": turn(x, -35) for s in SIDES} | {s + "LowerLeg": turn(x, 35) for s in SIDES}
    turned = {s: {b: Q @ back.get(b, np.eye(3)) for b, Q in one(s, k).items()} for s, k in (("left", 1), ("right", -1))}
    return {
        "reach": reach,
        "upright": back,
        "low": back | low,
        "left": one("left", 1),
        "right": one("right", -1),
        "leftUp": back | turned["left"],
        "rightUp": back | turned["right"],
        "crouch": legs_up,
    }


def between(a, b, k):
    """From pose a to pose b, by the share k."""
    out = {}
    for n in set(a) | set(b):
        A, B = a.get(n, np.eye(3)), b.get(n, np.eye(3))
        out[n] = A @ part(A.T @ B, k)
    return out


CONE, BOX = 0, 1


class Body:
    """Rows of numbers for the solver: kind, bone, smoothness, and 13 values.

    cone: end a (3), end b (3), radius a, radius b.   box: middle (3), half sizes along x, y and x cross y (3) without the rounding, rounding, x axis (3), y axis (3).
    """

    def __init__(self):
        self.kind, self.bone, self.blend, self.data = [], [], [], []

    def _add(self, kind, bone, blend, values):
        self.kind.append(kind)
        self.bone.append(BONES.index(bone))
        self.blend.append(blend)
        self.data.append(list(values) + [0.0] * (13 - len(values)))

    def cone(self, bone, a, b, ra, rb, blend=0.03):
        self._add(CONE, bone, blend, [*a, *b, ra, rb])

    def box(self, bone, at, half, around, x=(1, 0, 0), y=UP, blend=0.03):
        self._add(BOX, bone, blend, [*at, *(np.array(half) - around), around, *unit(x), *unit(y)])

    def arrays(self):
        return np.array(self.kind), np.array(self.bone), np.array(self.blend, float), np.array(self.data, float)


def trunk(x, up, ahead):
    """A point by its place in the trunk's frame, from the middle between the hips."""
    return J["hips"] + np.array([x, 0, 0]) + UP * up + AHEAD * ahead


def legs(b, wide=0.0, shell=0.0):
    """Girdle and thigh pads. shell: how much farther out, for what lies over the pants."""
    b.box("hips", trunk(0, 0.03, 0.0), (0.168 + wide + shell, 0.13 + shell, 0.106 + wide / 2 + shell), 0.10 + shell)
    b.box("hips", trunk(0, 0.0, -0.045), (0.140 + wide + shell, 0.085, 0.068 + shell), 0.065 + shell)
    for s in SIDES:
        hip, knee = J[s + "UpperLeg"], J[s + "LowerLeg"]
        d = unit(knee - hip)
        side = np.array([1.0 if s == "left" else -1.0, 0, 0])
        front = unit(np.cross(np.cross(d, [0, -1, 0]), d))
        out = unit(np.cross(front, d)) * np.sign(np.cross(front, d) @ side)
        w = wide / 2 + shell
        b.cone(s + "UpperLeg", hip + d * 0.04 + out * 0.01 + front * 0.012, hip + d * 0.36, 0.084 + w, 0.085 + w, 0.05)
        # The thigh's plate in front and the hip's at the side: what makes the shell boxy.
        b.box(s + "UpperLeg", hip + d * 0.21 + front * 0.045 + out * 0.005, (0.080 + w, 0.13, 0.046 + w), 0.04 + shell, x=out, y=d)
        b.box(s + "UpperLeg", hip + d * 0.16 + out * 0.055, (0.040 + w, 0.13, 0.072 + w), 0.035 + shell, x=out, y=d)


def shin(b):
    for s in SIDES:
        knee, ankle, hip = J[s + "LowerLeg"], J[s + "Foot"], J[s + "UpperLeg"]
        d = unit(ankle - knee)
        x = np.array([1.0, 0, 0])
        x = unit(x - d * (x @ d))
        front = np.cross(x, d)
        front = front if front[1] < 0 else -front
        bone = s + "LowerLeg"
        at = lambda along, ahead, side=0.0: knee + d * along + front * ahead + x * side
        b.cone(bone, at(-0.005, 0.022), at(0.05, 0.026), 0.068, 0.060, 0.02)  # the knee's cap
        b.cone(bone, at(0.07, 0.030), at(0.31, 0.022), 0.047, 0.038, 0.03)  # the plate's ridge
        b.box(bone, at(0.17, 0.012), (0.062, 0.14, 0.040), 0.032, x=x, y=d, blend=0.03)  # its wings
        b.cone(bone, at(0.09, -0.030), at(0.20, -0.024), 0.056, 0.050, 0.04)  # the calf
        b.cone(bone, at(0.20, -0.010), at(0.36, -0.002), 0.050, 0.041, 0.04)
        up = unit(hip - knee)
        b.cone(s + "UpperLeg", knee + up * 0.03, knee + up * 0.2, 0.066, 0.078, 0.03)


def upper(b, goalie=False):
    """Shoulder pads, chest and back plate, elbow pads, the glove's cuff."""
    g = 1.0 if goalie else 0.0
    b.box("upperChest", trunk(0, 0.375, 0.012 + 0.02 * g), (0.178 + 0.03 * g, 0.115, 0.122 + 0.03 * g), 0.085)
    b.box("chest", trunk(0, 0.25, 0.010 + 0.02 * g), (0.165 + 0.035 * g, 0.14, 0.120 + 0.035 * g), 0.085, blend=0.05)
    b.box("spine", trunk(0, 0.13, -0.008 + 0.02 * g), (0.152 + 0.035 * g, 0.10, 0.112 + 0.03 * g), 0.085, blend=0.05)
    b.box("upperChest", trunk(0, 0.503, -0.010), (0.100, 0.034, 0.084), 0.032, blend=0.05)  # the neck guard
    b.cone("neck", trunk(0, 0.46, -0.014), trunk(0, 0.56, -0.036), 0.072, 0.063, 0.02)
    for s, k in (("left", 1), ("right", -1)):
        sh, el, wr = J[s + "UpperArm"], J[s + "LowerArm"], J[s + "Hand"]
        a, f, out = unit(el - sh), unit(wr - el), np.array([k, 0.0, 0.0])
        b.cone(s + "Shoulder", trunk(0.09 * k, 0.490, -0.005), sh + UP * 0.030 + out * 0.012, 0.066 + 0.012 * g, 0.082 + 0.02 * g, 0.03)
        b.cone(s + "UpperArm", sh + UP * 0.024 + out * 0.012, sh + a * 0.12 + out * 0.004, 0.082 + 0.022 * g, 0.063 + 0.025 * g, 0.03)
        b.cone(s + "UpperArm", sh + a * 0.10, el, 0.060 + 0.02 * g, 0.058 + 0.02 * g, 0.03)
        b.cone(s + "LowerArm", el - f * 0.005 + a * 0.008, el + f * 0.05, 0.066 + 0.016 * g, 0.060 + 0.016 * g, 0.02)
        b.cone(s + "LowerArm", el + f * 0.04, wr - f * 0.08, 0.058 + 0.016 * g, 0.050 + 0.016 * g, 0.03)
        b.cone(s + "LowerArm", wr - f * 0.09, wr - f * 0.01, 0.0655, 0.058, 0.004)  # the glove's cuff
        b.cone(s + "Hand", wr + f * 0.02, wr + f * 0.10, 0.060, 0.060, 0.02)


def body_for(what):
    b = Body()
    goalie = what.startswith("goalie")
    wide = 0.035 if goalie else 0.0
    if what.endswith("ants"):
        legs(b, wide)
        for s in SIDES:
            knee, up = J[s + "LowerLeg"], unit(J[s + "UpperLeg"] - J[s + "LowerLeg"])
            b.cone(s + "UpperLeg", knee + up * 0.04, knee + up * 0.2, 0.084, 0.086, 0.03)
        shin(b)
        b.box("spine", trunk(0, 0.13, 0.004), (0.152 + wide, 0.10, 0.104 + wide / 2), 0.085, blend=0.05)
    elif what.endswith("ock"):
        shin(b)
    else:
        upper(b, goalie)
        legs(b, wide, shell=0.014)
        # The pants' fly and the cup: they keep the hem from slipping in between the thighs.
        b.box("hips", trunk(0, -0.055, 0.105), (0.125, 0.075, 0.060), 0.055, blend=0.06)
    return b
