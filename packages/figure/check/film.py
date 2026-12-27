"""Pictures of the film as a normal camera at the film camera's place would have taken them, and who stands in them.

  uv run --no-project --with numpy --with pillow --with scipy python film.py <record.json> <plate.npy> <film.mp4> <out folder> <[person@]seconds,...|many> [size]

record.json: one person (points by name, one entry a moment) with "camera" beside it in everybody.json's form, or everybody.json
itself; then "many" takes 24 moments in which somebody is seen well and stands alone, spread over all of them. For each second it
writes film-<n>.png, mask-<n>.png (who differs from the empty rink) and one views.json with the camera of each picture.
"""
import concurrent.futures as pool, json, math, subprocess, sys
import numpy as np
from PIL import Image
from scipy import ndimage as nd

record, plate, film, out, seconds = sys.argv[1:6]
SIZE = int(sys.argv[6]) if len(sys.argv) > 6 else 640
one, cam = json.load(open(record)), json.load(open(record.replace("one-skater", "everybody")))["camera"]
people = one.get("people") or [one]
W, H = 3840, 1920
a, b, c, d, e, f = (g(cam[k]) for k in ("yaw", "pitch", "roll") for g in (math.cos, math.sin))
TURN = np.array([[a, 0, b], [0, 1, 0], [-b, 0, a]]) @ np.array([[1, 0, 0], [0, c, -d], [0, d, c]]) @ np.array([[e, -f, 0], [f, e, 0], [0, 0, 1]])
AT = np.array(cam["at"])


def alone(count=24):
    """Moments with everything seen and nobody else within 9 feet: one a person first, then a second, and so on."""
    at = {(n, round(m["t"] * 5)): np.array(list(m["body"].values())).mean(0) for n, p in enumerate(people) for m in p["moments"] if m["body"]}
    good = {}
    for n, p in enumerate(people):
        for m in p["moments"][10:-10:3]:
            k = round(m["t"] * 5)
            if p["kind"] == "unknown" or not m["body"] or m["how"].count("s") < 13 or at[n, k][1] > 74:
                continue
            if all(np.linalg.norm((at[o, k] - at[n, k])[:2]) > 9 for o in range(len(people)) if o != n and (o, k) in at):
                good.setdefault(n, []).append((n, m["t"]))
    spread = [[g[len(g) * i // 4] for i in range(4)] for g in good.values() if len(g) >= 4]
    return [w[i] for i in range(4) for w in spread][:count]


def view(n, t):
    """A camera that looks at the person: ahead, right and up in feet on the rink (x along, y across, z up), and its half angle."""
    near = min((m for m in people[n]["moments"] if m["body"]), key=lambda m: abs(m["t"] - t))
    body = np.array(list(near["body"].values()))
    mid = (body.min(0) + body.max(0)) / 2
    ahead = mid - AT
    far = np.linalg.norm(ahead)
    ahead /= far
    right = np.cross(ahead, [0, 0, 1])
    right /= np.linalg.norm(right)
    return {"t": t, "person": n, "ahead": ahead.tolist(), "right": right.tolist(), "up": np.cross(right, ahead).tolist(), "half": 4.6 / far, "middle": mid.tolist()}


def straight(picture, v):
    s = np.linspace(-1, 1, SIZE) * math.tan(v["half"])
    x, y = np.meshgrid(s, -s)
    ray = np.array(v["ahead"]) + x[..., None] * np.array(v["right"]) + y[..., None] * np.array(v["up"])
    # The lens: x along the rink, down, then across (away from the camera), turned.
    q = np.stack([ray[..., 0], -ray[..., 2], ray[..., 1]], -1) @ TURN
    col = np.arctan2(q[..., 0], q[..., 2]) / cam["pixel"] + cam["column"]
    row = np.arctan2(q[..., 1], np.hypot(q[..., 0], q[..., 2])) / cam["pixel"] + cam["row"]
    return np.stack([nd.map_coordinates(picture[..., k], [row, col], order=1, mode="nearest") for k in range(3)], -1)


empty = np.load(plate).astype(np.float32)


def work(job):
    n, (who, t) = job
    v = view(who, t)
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t:.3f}", "-i", film, "-frames:v", "1", "-vf", f"scale={W}:{H}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True).stdout
    frame = np.frombuffer(raw, np.uint8).reshape(H, W, 3).astype(np.float32)
    shot, bare = straight(frame, v), straight(empty, v)
    # Shadows darken the ice evenly; people change its color or darken it a lot.
    off = shot - bare
    gray = off.mean(-1)
    color = np.abs(off - gray[..., None]).max(-1)
    who = (color > 13) | (np.abs(gray) > 42)
    who = nd.binary_opening(nd.binary_closing(who, iterations=2), iterations=1)
    who = nd.binary_fill_holes(who)
    Image.fromarray(shot.clip(0, 255).astype(np.uint8)).save(f"{out}/film-{n}.png")
    Image.fromarray((who * 255).astype(np.uint8)).save(f"{out}/mask-{n}.png")
    return v


with pool.ThreadPoolExecutor(6) as many:
    views = list(many.map(work, enumerate(alone() if seconds == "many" else [(int(seconds.split("@")[0]) if "@" in seconds else 0, float(s)) for s in seconds.split("@")[-1].split(",")])))
json.dump({"at": cam["at"], "views": views, "size": SIZE}, open(f"{out}/views.json", "w"))
print(len(views), "pictures in", out)
