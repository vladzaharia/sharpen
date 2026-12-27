"""Puts the clothes on the padded body, brings it from standing into the bind pose, lets the cloth come to rest. Run by soft.py:

  uv run --no-project --with numpy --with numba python -I soft_sim.py <out folder> <fine> <garment or garment:pose>...
"""
import os, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np

from soft_body import between, body_for, pose_matrices, poses, reaching, standing
from soft_pattern import GARMENTS, Pants, Sock, ease
from soft_solver import simulate

USUAL = {"rub": 0.12, "steps": 30, "gravity": 4.0}
STEPS = ((0.6, 1.6), (1.6, 0.9), (2.6, 1.0))  # start and length of: into the bind pose, on to the far reach, and back


def way(t):
    """Standing while the cloth falls on; the bind pose; a far, twisted reach, which pulls the cloth over the pads; the bind pose again."""
    a, b, c = (ease((t - s) / l) for s, l in STEPS)
    pose = between(standing(), {}, a)
    return pose_matrices(between(pose, reaching(), b * (1 - c)))


def go_on(name, pose, fine, start):
    """From rest in the bind pose on into another pose."""
    goal = poses()[pose]
    return simulate(GARMENTS[name]().net(fine), body_for(name), lambda t: pose_matrices(between({}, goal, ease(t / 1.3))), 1.9, 0.4, start=start, say=f"{name} {pose}", **USUAL)


def run(name, fine):
    net = GARMENTS[name]().net(fine)
    pins, more = None, USUAL
    if name.endswith("ants"):
        held = np.unique(np.concatenate([net.points(s, np.arange(0, Pants.NP + 1), Pants.NJ) for s in ("left", "right")]))
        pins, more = (held, ["hips"] * len(held)), more | {"gap": 0.005, "thick": 0.010}
    if name == "sock":
        low = net.points("sock", np.arange(0, Sock.NR + 1), 0)
        top = net.points("sock", np.arange(0, Sock.NR + 1), Sock.NL)
        held = np.concatenate([np.unique(low), np.unique(top)])
        pins = held, ["leftLowerLeg"] * len(np.unique(low)) + ["leftUpperLeg"] * len(np.unique(top))
        more = more | {"gap": 0.003, "rub": 0.5}
    t = time.time()
    x = simulate(net, body_for(name), way, 5.0, 0.9, pins=pins, say=name, **more)
    print(f"{name}: {len(x)} points, {time.time() - t:.0f} s")
    return x


if __name__ == "__main__":
    out, fine = sys.argv[1], int(sys.argv[2])
    os.makedirs(out, exist_ok=True)
    for what in sys.argv[3:]:
        name, _, pose = what.partition(":")
        rest = os.path.join(out, f"{name}-{fine}.npy")
        if pose:
            np.save(os.path.join(out, f"{name}-{pose}-{fine}.npy"), go_on(name, pose, fine, np.load(rest)))
        else:
            np.save(rest, run(name, fine))
