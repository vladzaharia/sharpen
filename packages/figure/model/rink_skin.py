"""The look of a real rink, taken from its film: ice, boards, hall, and the numbers that go with them.

  uv run --no-project --with numpy --with scipy --with opencv-python-headless python rink_skin.py <film.mp4> <camera.json> <out folder> [work folder]

The camera is solved already and stands still: feet, x along the rink, y across from the camera's side, z up, equal-angle picture.
Writes ice.webp, boards.webp, arena.webp and skin.json, laid out for the surfaces of rink.glb. They hold the arena's own logos:
keep them with the film, never in the repository. `python rink_skin.py plain <out folder>` draws the plain skin without any film.
"""
import json, math, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np
from scipy import ndimage

LENGTH, WIDTH, CORNER = 200.0, 85.0, 28.0
ICE = (4096, 1741)
# The boards' picture: three rows. Two hold what a camera at the near side sees (from the near corner around the far side), one the near side.
STRIP_W, STRIP_ROW, STRIP_Z = 8192, 160, 3.5
# The hall's walls stand this far out. One camera cannot tell a near small wall from a far big one, so these are a fair guess, not a measurement.
HALL = {"far": 100.0, "left": -27.0, "right": 227.0, "near": -14.0, "height": 32.0}
HALL_PX = 16
KICK = 0.52  # top of the kick plate
WHITE = np.array([233, 236, 238], np.float32) / 255  # clean ice, RGB
# Paint seen through the ice, as a share of the clean ice beside it: what a film shows, a third stronger so that it reads without one.
PAINT = {"red": [0.965, 0.90, 0.905], "blue": [0.91, 0.90, 0.97], "crease": [0.86, 0.91, 0.97]}
PLAIN = {
    "red": [0.80, 0.16, 0.20], "blue": [0.13, 0.27, 0.66], "board": [0.955, 0.96, 0.965],
    "kick": [0.93, 0.74, 0.10], "rail": [0.76, 0.10, 0.17],
}


# ---------------------------------------------------------------- the film
def plate(film, frames=49):
    """The rink with nobody in it: the middle value of frames spread over the film."""
    ask = ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height:format=duration", "-of", "json", film]
    d = json.loads(subprocess.run(ask, capture_output=True, check=True).stdout)
    w, h, long = d["streams"][0]["width"], d["streams"][0]["height"], float(d["format"]["duration"])

    def one(i):
        t = long * (i + 0.3) / frames
        r = subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-threads", "2", "-ss", f"{t:.2f}", "-i", film, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "bgr24", "-"], capture_output=True)
        return np.frombuffer(r.stdout, np.uint8).reshape(h, w, 3) if len(r.stdout) == w * h * 3 else None

    with ThreadPoolExecutor(8) as pool:
        got = [f for f in pool.map(one, range(frames)) if f is not None]
        if len(got) < 9:
            raise SystemExit("The film gives too few frames.")
        mid = len(got) // 2
        out = np.empty((h, w, 3), np.uint8)

        def band(y):
            out[y : y + 32] = np.partition(np.stack([f[y : y + 32] for f in got]), mid, axis=0)[mid]

        list(pool.map(band, range(0, h, 32)))
    return out


class Camera:
    def __init__(self, path):
        d = json.load(open(path))
        c = self.c = d.get("camera", d)
        self.rink = d.get("rink", {})
        self.at = np.array(c["at"], float)
        a, b, k, s, e, f = [g(c[n]) for n in ("yaw", "pitch", "roll") for g in (math.cos, math.sin)]
        self.turn = np.array([[a, 0, b], [0, 1, 0], [-b, 0, a]]) @ np.array([[1, 0, 0], [0, k, -s], [0, s, k]]) @ np.array([[e, -f, 0], [f, e, 0], [0, 0, 1]])

    def pixels(self, p):
        p = np.asarray(p, float)
        q = np.stack([p[..., 0] - self.at[0], self.at[2] - p[..., 2], p[..., 1] - self.at[1]], -1) @ self.turn
        u, v, w = q[..., 0], q[..., 1], q[..., 2]
        c = self.c
        return np.stack([np.arctan2(u, w) / c["pixel"] + c["column"], np.arctan2(v, np.hypot(u, w)) / c["pixel"] + c["row"]], -1)

    def ray(self, col, row):
        c = self.c
        a, b = (col - c["column"]) * c["pixel"], (row - c["row"]) * c["pixel"]
        q = self.turn @ np.array([math.sin(a) * math.cos(b), math.sin(b), math.cos(a) * math.cos(b)])
        return np.array([q[0], q[2], -q[1]])

    def take(self, picture, p, how=cv2.INTER_CUBIC):
        uv = self.pixels(p).astype(np.float32)
        return cv2.remap(picture, uv[..., 0], uv[..., 1], how, borderMode=cv2.BORDER_CONSTANT)


def rgb(bgr8):
    return bgr8[..., ::-1].astype(np.float32) / 255


def write(path, image, quality):
    im = (np.clip(image, 0, 1) * 255 + 0.5).astype(np.uint8)[..., ::-1]
    cv2.imwrite(path, im, [cv2.IMWRITE_WEBP_QUALITY, quality] if path.endswith("webp") else [])
    print(f"{os.path.basename(path):14} {im.shape[1]} x {im.shape[0]}  {os.path.getsize(path) / 1024:.0f} KB")


def step(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- the painted markings
class Paint:
    """Covers of shapes on the ice, drawn at twice the picture's size and shrunk, so that edges are smooth."""

    def __init__(self, size=ICE):
        self.size, self.k = size, size[0] * 2 / LENGTH

    def cover(self, draw):
        m = np.zeros((round(WIDTH * self.k), self.size[0] * 2), np.uint8)
        draw(m)
        return cv2.resize(m, self.size, interpolation=cv2.INTER_AREA).astype(np.float32) / 255

    def xy(self, x, y):
        return round(x * self.k * 256), round((WIDTH - y) * self.k * 256)

    def rect(self, m, x0, x1, y0, y1, v=255):
        a, b = self.xy(x0, y1), self.xy(x1, y0)
        cv2.fillPoly(m, [np.array([a, (b[0], a[1]), b, (a[0], b[1])], np.int32)], v, cv2.LINE_AA, 8)

    def disc(self, m, x, y, r, v=255):
        cv2.circle(m, self.xy(x, y), round(r * self.k * 256), v, -1, cv2.LINE_AA, 8)

    def ring(self, m, x, y, r, w=1 / 6):
        o = np.zeros_like(m)
        self.disc(o, x, y, r + w / 2)
        self.disc(o, x, y, r - w / 2, 0)
        np.maximum(m, o, out=m)


def markings(rink):
    """What a rink may have. Each: name, color, and either a line (x, width), a ring (x, y, r), a dot (x, y, r) or bars (x0, x1, y0, y1)."""
    gl, gr = [g[0] for g in rink.get("goals", [[11, 42.5], [189, 42.5]])]
    bl, br = rink.get("blue", [74.5, 125.5])
    m = [dict(name="goal line", color="red", line=[g, 1 / 6]) for g in (gl, gr)]
    m += [dict(name="blue line", color="blue", line=[b, 1.0]) for b in (bl, br)]
    m += [dict(name="center line", color="red", line=[LENGTH / 2, 1.0])]
    m += [dict(name="center circle", color="blue", ring=[LENGTH / 2, WIDTH / 2, 15.0]), dict(name="officials' circle", color="red", ring=[LENGTH / 2, 0.0, 10.0])]
    for g, way in ((gl, 1), (gr, -1)):
        m.append(dict(name="crease", color="red", crease=[g, way]))
        for y in (20.5, 64.5):
            x = g + 20 * way
            m.append(dict(name="end circle", color="red", ring=[x, y, 15.0]))
            m.append(dict(name="end dot", color="red", dot=[x, y, 1.0]))
            legs, hashes = [], []
            for sx in (-1, 1):
                for sy in (-1, 1):
                    legs.append([x + sx * 2, x + sx * 6, y + sy * 0.75, y + sy * (0.75 + 1 / 6)])
                    legs.append([x + sx * 2, x + sx * (2 + 1 / 6), y + sy * 0.75, y + sy * 3.75])
                    hashes.append([x + sx * 2, x + sx * (2 + 1 / 6), y + sy * 15, y + sy * 17])
            m += [dict(name="end dot marks", color="red", bars=legs), dict(name="hash marks", color="red", bars=hashes)]
    for x in (bl + 5, br - 5):
        m += [dict(name="neutral dot", color="red", dot=[x, y, 1.0]) for y in (20.5, 64.5)]
    return m


def w_wide(m):
    return "line" in m and m["line"][1] >= 1


def draw(p, mark, m, grow=0.0):
    if "line" in mark:
        x, w = mark["line"]
        p.rect(m, x - w / 2 - grow, x + w / 2 + grow, 0, WIDTH)
        if mark["name"] == "center line" and not grow:
            every, first = mark.get("breaks", [4.0, 0.5])
            for y in np.arange(first, WIDTH, every):
                p.rect(m, x - 0.29, x + 0.29, y - 1, y + 1, 0)
    if "ring" in mark:
        p.ring(m, *mark["ring"], 1 / 6 + 2 * grow)
    if "dot" in mark:
        x, y, r = mark["dot"]
        p.disc(m, x, y, r + grow)
        if not grow:  # an end or neutral dot is a disc between two white bites, with its red edge kept
            o = np.zeros_like(m)
            p.disc(o, x, y, r - 1 / 6)
            for s in (-1, 1):
                b = np.zeros_like(m)
                p.rect(b, x + s * 0.66, x + s * 1.0, y - 1, y + 1)
                m[(b > 127) & (o > 127)] = 0 if mark.get("bites", True) else 255
    if "bars" in mark:
        for x0, x1, y0, y1 in mark["bars"]:
            p.rect(m, min(x0, x1) - grow, max(x0, x1) + grow, min(y0, y1) - grow, max(y0, y1) + grow)
    if "crease" in mark:
        g, way = mark["crease"]
        o = np.zeros_like(m)
        p.ring(o, g, WIDTH / 2, 6 - 1 / 12, 1 / 6 + 2 * grow)
        p.rect(o, *((0, g) if way > 0 else (g, LENGTH)), 0, WIDTH, 0)
        np.maximum(m, o, out=m)


def by_the_book(found, book):
    """The places to draw. A camera off by an inch or two is not a rink painted askew: what lies within half a foot of the book's place goes there,
    so that lines meet, circles are round and the goals stand on their line. Only what is truly elsewhere keeps its measured place."""
    out = []
    for m in found:
        m = json.loads(json.dumps(m))
        for b in book:
            if b["name"] != m["name"]:
                continue
            for k in ("line", "ring", "dot", "crease", "bars"):
                if k in m and np.abs(np.array(m[k], float) - np.array(b[k], float)).max() < 0.6:
                    m[k] = b[k]
        out.append(m)
    return out


def crease_fill(p, mark, m, grow=0.0):
    g, way = mark["crease"]
    p.disc(m, g, WIDTH / 2, 6 - 1 / 6 + grow)
    p.rect(m, *((0, g - grow) if way > 0 else (g + grow, LENGTH)), 0, WIDTH, 0)
    p.rect(m, 0, LENGTH, 0, WIDTH / 2 - 4 - grow, 0)
    p.rect(m, 0, LENGTH, WIDTH / 2 + 4 + grow, WIDTH, 0)


def lay(ice, marks, paint):
    """The markings over a picture of the ice. Paint lies under an inch of ice: its color is a share of the ice's own, its edges a little soft."""
    p = Paint((ice.shape[1], ice.shape[0]))
    under = np.ones_like(ice)

    def put(c, color):
        nonlocal under
        c = cv2.GaussianBlur(c, (0, 0), 0.75)[..., None]
        under = under * (1 - c) + np.array(color, np.float32) * c

    for mark in marks:
        if "crease" in mark:
            put(p.cover(lambda m: crease_fill(p, mark, m)), paint["crease"])
    for color in ("blue", "red"):  # red over blue, as painted
        def every(m):
            for mark in marks:
                if mark["color"] == color:
                    o = np.zeros_like(m)
                    draw(p, mark, o)
                    np.maximum(m, o, out=m)
        put(p.cover(every), paint[color])
    return ice * under


def wear(seed=11):
    """What skates and the resurfacer leave, as a share of the ice's brightness around 0, and how much of it is cut up (0 to 1). ICE sized."""
    w, h = ICE
    k = w / LENGTH
    rnd = np.random.default_rng(seed)

    def clouds(feet):
        n = 4
        g = ndimage.gaussian_filter(rnd.standard_normal((h // n + 1, w // n)).astype(np.float32), feet * k / n)
        return cv2.resize(g / g.std(), (w, h), interpolation=cv2.INTER_CUBIC)

    x, y = np.meshgrid((np.arange(w) + 0.5) / k, WIDTH - (np.arange(h) + 0.5) / k)
    # the resurfacer goes round along the boards, then in lanes up and down, each a little over the last
    dx, dy = np.maximum(CORNER - np.minimum(x, LENGTH - x), 0), np.maximum(CORNER - np.minimum(y, WIDTH - y), 0)
    edge = np.where((dx > 0) & (dy > 0), CORNER - np.hypot(dx, dy), np.minimum(np.minimum(x, LENGTH - x), np.minimum(y, WIDTH - y))) + 0.5 * clouds(12)
    lane = np.where(edge < 13, edge / 6.5, 2 + (y + 0.5 * clouds(15)) / 6.2)
    n = np.floor(lane).astype(int)
    shade = np.random.default_rng(seed + 1).normal(0, 0.007, 64).astype(np.float32)[np.clip(n, 0, 63)]
    seam = np.exp(-(((lane - n - 0.5) * 2 / 0.12 - np.sign(lane - n - 0.5) / 0.12) ** 2)) * 0.011
    bands = cv2.GaussianBlur(shade - seam.astype(np.float32), (0, 0), 5) * (0.75 + 0.25 * clouds(8))
    # busy places: before the goals, round the dots, along the benches
    busy = 0.9 * np.exp(-(((x - 18) / 12) ** 2 + ((y - 42.5) / 15) ** 2)) + 0.9 * np.exp(-(((x - 182) / 12) ** 2 + ((y - 42.5) / 15) ** 2))
    for cx in (31, 80, 120, 169):
        for cy in (20.5, 64.5):
            busy = busy + 0.6 * np.exp(-((x - cx) ** 2 + (y - cy) ** 2) / 60)
    busy = busy + 0.5 * np.exp(-(((x - 100) / 45) ** 2 + ((y - 3) / 5) ** 2)) + 0.3
    cut = np.zeros((h, w), np.float32)
    for part in range(3):
        m = np.zeros((h, w), np.uint8)
        for _ in range(520):
            while True:
                px, py = rnd.uniform(0, LENGTH), rnd.uniform(0, WIDTH)
                if rnd.random() < busy[min(h - 1, int((WIDTH - py) * k)), min(w - 1, int(px * k))]:
                    break
            a, bend, long = rnd.normal(0, 0.8) + (math.pi if rnd.random() < 0.5 else 0), rnd.normal(0, 0.06), rnd.uniform(3, 26)
            t = np.linspace(0, long, 24)
            q = a + bend * t
            P = np.stack([px + np.cumsum(np.cos(q)) * t[1], WIDTH - py - np.cumsum(np.sin(q)) * t[1]], 1) * k
            cv2.polylines(m, [np.int32(P * 16)], False, int(rnd.uniform(50, 230)), 1, cv2.LINE_AA, 4)
        cut = cut + m.astype(np.float32) / 255
    scuffed = np.clip(0.42 + 0.17 * clouds(3) + 0.13 * clouds(0.8) + 0.3 * (busy - 0.6), 0, 1)
    tone = bands - 0.03 * (scuffed - 0.4) + 0.006 * clouds(9) - 0.018 * np.minimum(cut, 1.5) * (0.5 + scuffed)
    return tone.astype(np.float32), np.clip(0.55 * scuffed + 0.35 * np.minimum(cut, 1), 0, 1).astype(np.float32)


# ---------------------------------------------------------------- the ice from film
class Ice:
    def __init__(self, cam, picture, goals):
        self.cam, (w, h) = cam, ICE
        self.k = w / LENGTH
        x, y = (np.arange(w * 2) + 0.5) / (2 * self.k), WIDTH - (np.arange(h * 2) + 0.5) / (2 * self.k)
        X, Y = np.meshgrid(x, y)
        self.flat = rgb(cv2.resize(cam.take(picture, np.stack([X, Y, 0 * X], -1)), (w, h), interpolation=cv2.INTER_AREA))
        self.x, self.y = np.meshgrid((np.arange(w) + 0.5) / self.k, WIDTH - (np.arange(h) + 0.5) / self.k)
        self.hidden = self.find_hidden(goals)
        self.even()

    def find_hidden(self, goals):
        """Where the near boards, posts, the edges of glass, a goal, or the smear of the far kick plate cover the ice."""
        at, x, y, f = self.cam.at, self.x, self.y, self.flat
        t = np.clip(-at[1] / np.maximum(y - at[1], 1e-6), 0, 1)
        out = at[2] * (1 - t) < 9.2  # behind the near boards, glass and posts
        # Behind the goal lines the look is so flat that lettering in the ice cannot be read: clean ice is better than a smudge.
        out |= (x < goals[0][0] - 1.5) | (x > goals[1][0] + 1.5)
        corner = np.hypot(np.maximum(CORNER - np.minimum(x, LENGTH - x), 0), np.maximum(CORNER - np.minimum(y, WIDTH - y), 0))
        self.off = corner > CORNER
        out |= self.off | (WIDTH - y < 2)
        for (gx, gy) in goals:
            way = 1 if gx < LENGTH / 2 else -1
            box = np.array([[gx + way * a, gy + b, c] for a in (0.35, -4.1) for b in (-3.9, 3.9) for c in (0, 4.3)])
            s = at[2] / (at[2] - box[:, 2])
            foot = at[:2] + (box[:, :2] - at[:2]) * s[:, None]
            hull = cv2.convexHull(np.float32(np.stack([foot[:, 0] * self.k, (WIDTH - foot[:, 1]) * self.k], 1))).astype(np.int32)
            m = np.zeros(out.shape, np.uint8)
            cv2.fillConvexPoly(m, hull, 1)
            out |= m.astype(bool)
        return out

    def even(self):
        """Divides the lamps' light out, so that clean ice is 1 everywhere, and finds the lamps' glare."""
        s = 0.1
        small = cv2.resize(self.flat, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
        ok = 1 - cv2.resize(self.hidden.astype(np.float32), (small.shape[1], small.shape[0]), interpolation=cv2.INTER_AREA)
        ok = (ok > 0.99).astype(np.float32)
        light = np.zeros_like(small)
        for c in range(3):
            v = np.where(ok > 0, small[..., c], 0)
            top = ndimage.percentile_filter(v, 80, size=51)
            w = cv2.GaussianBlur(ok, (0, 0), 10) + 1e-4
            light[..., c] = cv2.GaussianBlur(top * ok, (0, 0), 10) / w
        light = np.maximum(light, 0.2)
        self.light = cv2.resize(light, ICE, interpolation=cv2.INTER_CUBIC)
        r = self.flat / self.light
        blur = cv2.GaussianBlur(r.min(2), (0, 0), 3)
        local = cv2.resize(ndimage.median_filter(cv2.resize(blur, None, fx=0.2, fy=0.2, interpolation=cv2.INTER_AREA), 31), ICE)
        self.glare = cv2.dilate(((blur - local > 0.055) & ~self.hidden).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))) > 0
        self.ratio = r
        # the kick plate's yellow, smeared and mirrored toward the camera
        corner = np.hypot(np.maximum(CORNER - np.minimum(self.x, LENGTH - self.x), 0), np.maximum(CORNER - np.minimum(self.y, WIDTH - self.y), 0))
        edge = (WIDTH - self.y < 7) | (corner > CORNER - 11)
        self.edge = (corner > CORNER - 11) | (np.abs(self.x - LENGTH / 2) > LENGTH / 2 - 14)
        soft = cv2.GaussianBlur(r, (0, 0), 3)
        smear = (edge & (soft[..., 1] - soft[..., 2] > 0.018)).astype(np.uint8)
        self.hidden |= cv2.dilate(smear, np.ones((31, 31), np.uint8)).astype(bool)
        self.bad = self.hidden | self.glare

    def profile(self, wide, a, b):
        """Middle of the darker band in a stack of cuts (rows: places along the mark; columns: across it), and how strong it is."""
        base = np.median(np.concatenate([wide[:, : len(a) // 6], wide[:, -(len(a) // 6) :]], 1), 1, keepdims=True)
        d = np.clip(base - wide, 0, None)
        peak = d[:, np.abs(a) < b].max(1)
        d = np.where((d > 0.35 * peak[:, None]) & (np.abs(a) < b), d, 0)
        return (d * a).sum(1) / np.maximum(d.sum(1), 1e-6), peak

    def sample(self, x, y, channel):
        q = np.where(self.bad, np.nan, self.ratio[..., channel] if channel is not None else self.ratio.mean(2)).astype(np.float32) if not hasattr(self, "q%s" % channel) else getattr(self, "q%s" % channel)
        setattr(self, "q%s" % channel, q)
        return cv2.remap(q, (x * self.k - 0.5).astype(np.float32), ((WIDTH - y) * self.k - 0.5).astype(np.float32), cv2.INTER_LINEAR, borderValue=float("nan"))

    def measure(self, marks):
        """Finds each marking in the film near its book place: how far it is off, its color, and whether it is there at all."""
        a = np.arange(-1.4, 1.4001, 0.03)
        off, there = {}, []
        for m in marks:
            ch = 0 if m["color"] == "blue" else 1
            if "line" in m or "ring" in m:
                if "line" in m:
                    x0, w = m["line"]
                    if w >= 1:
                        a2, lim = np.arange(-2.4, 2.4001, 0.04), 1.2
                    else:
                        a2, lim = a, 0.7
                    along = np.arange(1, WIDTH - 1, 0.1)
                    cuts = self.sample(x0 + a2[None] + 0 * along[:, None], along[:, None] + 0 * a2[None], ch)
                    group = 30
                else:
                    cx, cy, r = m["ring"]
                    a2, lim = a, 0.7
                    along = np.arange(0, 360, 0.5)
                    t = np.radians(along)[:, None]
                    cuts = self.sample(cx + (r + a2[None]) * np.cos(t), cy + (r + a2[None]) * np.sin(t), ch)
                    group = 10
                n = len(along) // group
                cuts = cuts[: n * group].reshape(n, group, -1)
                full = np.isfinite(cuts).all(2).sum(1) > group / 2
                with np.errstate(all="ignore"):
                    import warnings
                    warnings.simplefilter("ignore")
                    mean = np.nanmean(cuts, 1)
                mid = along[: n * group].reshape(n, group).mean(1)
                mean, mid = mean[full], mid[full]
                if not len(mid):
                    there.append(None)
                    continue
                o, peak = self.profile(mean, a2, lim)
                good = peak > (0.035 if w_wide(m) else 0.02)
                share = good.mean()
                there.append(share)
                m["seen"] = round(float(share), 2)
                if share < 0.4:
                    continue
                if "line" in m:
                    o_, w_ = o[good], peak[good]
                    shift = float(np.clip(np.median(o_), -0.5, 0.5))
                    m["line"][0] += shift
                    rest = o_
                else:
                    A = np.stack([np.cos(np.radians(mid[good])), np.sin(np.radians(mid[good])), np.ones(good.sum())], 1)
                    b = o[good]
                    keep = np.abs(b - np.median(b)) < 0.35
                    fit = np.linalg.lstsq(np.vstack([A[keep], 0.5 * np.eye(3)]), np.concatenate([b[keep], np.zeros(3)]), rcond=None)[0]
                    m["ring"] = [m["ring"][i] + float(np.clip(fit[i], -0.4, 0.4)) for i in range(3)]
                    rest = b[keep]
                off.setdefault(m["name"], []).extend(np.abs(rest) * 12)
            elif "dot" in m:
                x, y, r = m["dot"]
                u = np.arange(-2.2, 2.21, 0.05)
                U, V = np.meshgrid(u, u)
                c = np.nan_to_num(self.sample(x + U, y + V, 1), nan=1)
                ring = np.hypot(U, V)
                d = np.clip(np.median(c[(ring > 1.5)]) - c, 0, None) * (ring < 1.7)
                there.append(1.0 if d[ring < 0.6].mean() > 0.03 else 0.0)
                m["seen"] = there[-1]
                if there[-1]:
                    d = np.where(d > 0.4 * d[ring < 0.6].mean(), d, 0)
                    dx, dy = (d * U).sum() / d.sum(), (d * V).sum() / d.sum()
                    m["dot"][0] += float(np.clip(dx, -0.4, 0.4))
                    m["dot"][1] += float(np.clip(dy, -0.4, 0.4))
                    off.setdefault(m["name"], []).append(math.hypot(dx, dy) * 12)
                    side = c[(np.abs(np.abs(U - dx) - 0.76) < 0.07) & (np.abs(V - dy) < 0.4)].mean()
                    m["bites"] = bool(side > 1 - 0.5 * (1 - c[ring < 0.5].mean()))
            else:
                there.append(1.0)
        real = {m["name"] for m, t in zip(marks, there) if t is not None and t >= 0.4}
        kept = [m for m in marks if m["name"] in real]  # a rink has all marks of a kind, or none
        # marks that belong to a dot go with it
        dots = [m for m in kept if m["name"] == "end dot"]
        for m in kept:
            if "bars" in m:
                b = np.array(m["bars"])
                c = [b[:, :2].mean(), b[:, 2:].mean()]
                near = min(dots, key=lambda d: math.hypot(d["dot"][0] - c[0], d["dot"][1] - c[1]), default=None)
                if near:
                    b[:, :2] += near["dot"][0] - c[0]
                    b[:, 2:] += near["dot"][1] - c[1]
                    circle = min((q["ring"] for q in kept if q["name"] == "end circle"), key=lambda q: math.hypot(q[0] - c[0], q[1] - c[1]), default=None)
                    if m["name"] == "hash marks" and circle:
                        b[:, 2:] += np.sign(b[:, 2:] - near["dot"][1]) * (circle[2] - 15) + circle[1] - near["dot"][1]
                    m["bars"] = b.tolist()
            if "crease" in m:
                m["crease"][0] = min((l["line"][0] for l in kept if l["name"] == "goal line"), key=lambda v: abs(v - m["crease"][0]), default=m["crease"][0])
        for m in kept:
            if m["name"] == "center line":
                m["breaks"] = self.breaks(m["line"][0])
        every = np.concatenate([np.array(v) for v in off.values()])
        report = {n: dict(middle=round(float(np.median(v)), 2), worst95=round(float(np.percentile(v, 95)), 2), places=len(v)) for n, v in off.items()}
        report["all"] = dict(middle=round(float(np.median(every)), 2), worst95=round(float(np.percentile(every, 95)), 2), places=len(every))
        return kept, report

    def breaks(self, x):
        """The white breaks in the center line: how often they come and where the first is."""
        y = np.arange(1, WIDTH - 2, 0.05)
        a = np.arange(-0.2, 0.21, 0.05)
        v = self.sample(x + a[None] + 0 * y[:, None], y[:, None] + 0 * a[None], 1)
        v = np.nanmean(v, 1)
        ok = np.isfinite(v)
        v = v - ndimage.median_filter(np.nan_to_num(v, nan=np.nanmedian(v)), 221)
        best = (-1, 4.0, 0.5)
        for every in np.arange(2.5, 7.0, 0.02):
            for first in np.arange(0, every, 0.1):
                t = np.abs((y - first + every / 2) % every - every / 2) < 1
                got = v[ok & t].mean() - v[ok & ~t].mean() if (ok & t).any() and (ok & ~t).any() else -1
                if got > best[0]:
                    best = (got, every, first)
        return [round(float(best[1]), 3), round(float(best[2]), 3)]

    def extras(self, marks):
        """Red lines straight across the rink that no book names, such as this rink's lines for games on a third of the ice."""
        k = self.k
        v = np.where(self.bad, 1, self.ratio.mean(2))
        rows = cv2.resize(cv2.blur(v, (3, 1)), (ICE[0], int(WIDTH * 2)), interpolation=cv2.INTER_AREA)
        g = int(0.45 * k)
        rows = np.min([np.roll(rows, e, 1) for e in (g, -g, 2 * g, -2 * g, 3 * g, -3 * g)], 0) - rows  # darker than both sides, and alone: no letter
        known = [m["line"][0] for m in marks if "line" in m]
        found = []
        strong = rows > 0.018
        score = np.zeros(ICE[0])
        runs = {}
        for c in range(ICE[0]):
            x = (c + 0.5) / k
            if x < 14 or x > LENGTH - 14 or min(abs(x - q) for q in known) < 1.5:
                continue
            col = ndimage.binary_closing(strong[:, c], iterations=3)
            lab, n = ndimage.label(col)
            r = [(s[0].start, s[0].stop) for s in ndimage.find_objects(lab) if s[0].stop - s[0].start >= 16]
            if r:
                score[c], runs[c] = sum((rows[a:b, c]).sum() for a, b in r), r
        while score.max() > 0.6:
            c = int(score.argmax())
            x = (c + 0.5) / k
            for a, b in runs[c]:
                found.append([x - 1 / 12, x + 1 / 12, WIDTH - b / 2, WIDTH - a / 2])
            score[max(0, c - 30) : c + 31] = 0
        found = [f for f in found if f[3] - f[2] < 40]
        return dict(name="other lines", color="red", bars=found) if found else None

    def colors(self, marks):
        """The paints' colors as a share of the ice right beside them: the middle of many places, each a stretch of a broad line or a dot."""
        clear = np.where(self.bad[..., None], np.nan, self.flat)
        got = {"red": [], "blue": [], "crease": []}

        def at(x, y):
            i, j = np.clip((x * self.k).astype(int), 0, ICE[0] - 1), np.clip(((WIDTH - y) * self.k).astype(int), 0, ICE[1] - 1)
            return clear[j, i].reshape(-1, 3)

        def add(name, a, b):
            a, b = a[np.isfinite(a).all(1)], b[np.isfinite(b).all(1)]
            if len(a) > 30 and len(b) > 30:
                got[name].append(np.median(a, 0) / np.median(b, 0))

        for m in marks:
            if w_wide(m):
                x, w = m["line"]
                inside = np.arange(-0.3, 0.31, 0.05) if m["name"] != "center line" else np.array([-0.4, 0.4])
                for y0 in range(8, int(WIDTH) - 5, 6):
                    y = np.arange(y0, y0 + 6, 0.05)[:, None]
                    add(m["color"], at(x + inside, y + 0 * inside), at(x + np.r_[-1.8:-1.1:0.05, 1.1:1.8:0.05], y + 0 * np.r_[-1.8:-1.1:0.05, 1.1:1.8:0.05]))
            elif "dot" in m:
                x, y, r = m["dot"]
                X, Y = np.meshgrid(np.arange(-2.4, 2.41, 0.05), np.arange(-2.4, 2.41, 0.05))
                d = np.hypot(X, Y)
                add(m["color"], at(x + X[d < 0.6], y + Y[d < 0.6]), at(x + X[d > 1.5], y + Y[d > 1.5]))
            elif "crease" in m:
                g, way = m["crease"]
                X, Y = np.meshgrid(np.arange(1, 4.5, 0.05), np.arange(-3, 3, 0.05))
                add("crease", at(g + way * X, WIDTH / 2 + Y), at(g + way * (X + 6.6), WIDTH / 2 + Y))
        return {n: [round(float(c), 3) for c in np.clip(np.median(v, 0), 0, 1)] if v else PAINT[n] for n, v in got.items()}

    def clean(self, marks):
        """The ice with only its logos and lettering left: glare, covered places and the soft old lines are filled from around them."""
        p = Paint()

        def old(m):
            for mark in marks:
                o = np.zeros_like(m)
                draw(p, mark, o, 0.3)
                if "crease" in mark:
                    p.disc(o, mark["crease"][0], WIDTH / 2, 7)
                np.maximum(m, o, out=m)

        lines = p.cover(old) > 0.02
        r = np.where(self.hidden[..., None], 1.0, self.ratio)
        # what is left to fill: small holes from their edges, wide ones with clean ice
        hole = (lines | self.glare) & ~self.hidden
        im = (np.clip(r, 0, 1.1) / 1.1 * 255).astype(np.uint8)
        im = cv2.inpaint(im, hole.astype(np.uint8), 4, cv2.INPAINT_TELEA).astype(np.float32) / 255 * 1.1
        # the far side is seen flat, so it is soft across the rink: sharpen there more, along y
        far = np.clip((self.y - 25) / 60, 0, 1)[..., None]
        soft = cv2.GaussianBlur(im, (0, 0), sigmaX=1.0, sigmaY=5)
        im = im + (im - soft) * (0.35 + 1.1 * far)
        # clean ice is made even; where there is paint, everything stays and gets its depth back
        quiet = cv2.bilateralFilter(np.clip(im, 0, 1.2).astype(np.float32), 9, 0.06, 4)
        d = 1 - cv2.GaussianBlur(quiet, (0, 0), 3)
        strength = np.maximum(d.mean(2), 1.5 * (d.max(2) - d.min(2)))
        core = cv2.morphologyEx((strength > 0.055).astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)) > 0
        core &= ~cv2.dilate(self.hidden.astype(np.uint8), np.ones((9, 9), np.uint8)).astype(bool)
        lab, n = ndimage.label(cv2.dilate(core.astype(np.uint8), np.ones((21, 21), np.uint8)))
        size = np.bincount(lab.ravel(), core.ravel(), n + 1)
        big = np.zeros(n + 1, bool)
        for i in np.nonzero(size > 4 * self.k**2)[0]:  # less than that is dirt and scratches; so is what is pale, above all near the ends
            at = lab == i
            if i:
                mid, top = np.percentile(strength[at & core], (50, 90))
                big[i] = mid + 0.3 * top > (0.115 if self.edge[at].mean() > 0.5 else 0.0935)
        area = cv2.dilate(big[lab].astype(np.uint8), np.ones((9, 9), np.uint8)).astype(np.float32)
        paint = cv2.GaussianBlur(area * ~self.hidden, (0, 0), 5)[..., None]
        deep = np.clip(1 - np.clip(1 - quiet - 0.012, 0, None) * 1.2, 0.05, 1)
        shown = cv2.GaussianBlur(np.where(self.hidden, 0, 1).astype(np.float32), (0, 0), 25)[..., None]
        faint = 1 - np.clip(1 - quiet, -0.03, 0.05) * 0.8 * step(shown, 0.5, 1)
        return (faint * (1 - paint) + deep * paint) * WHITE


# ---------------------------------------------------------------- the boards
def around(s, length=LENGTH, width=WIDTH, r=CORNER):
    """The board line in feet from (r, 0), by the left end, the far side, the right end, and back along the near side."""
    s = np.asarray(s, float)
    q = math.pi * r / 2
    x, y, c = np.zeros_like(s), np.zeros_like(s), 0.0
    parts = [
        (q, lambda t: (r - r * np.sin(t / r), r - r * np.cos(t / r))), (width - 2 * r, lambda t: (0 * t, r + t)),
        (q, lambda t: (r - r * np.cos(t / r), width - r + r * np.sin(t / r))), (length - 2 * r, lambda t: (r + t, width + 0 * t)),
        (q, lambda t: (length - r + r * np.sin(t / r), width - r + r * np.cos(t / r))), (width - 2 * r, lambda t: (length + 0 * t, width - r - t)),
        (q, lambda t: (length - r + r * np.cos(t / r), r - r * np.sin(t / r))), (length - 2 * r, lambda t: (length - r - t, 0 * t)),
    ]
    for long, f in parts:
        m = (s >= c) & (s <= c + long + 1e-9)
        x[m], y[m] = f(s[m] - c)
        c += long
    return x, y


SEEN = math.pi * CORNER * 2 + 2 * (WIDTH - 2 * CORNER) + LENGTH - 2 * CORNER  # both ends and the far side
WHOLE = SEEN + LENGTH - 2 * CORNER
STRIP_K = STRIP_W / (SEEN / 2)


class Boards:
    def __init__(self, cam, picture, goals, goal_lines):
        self.goal_lines, self.picture, self.goals = goal_lines, picture, goals
        self.cam, self.k = cam, STRIP_K
        self.s = (np.arange(STRIP_W * 2) + 0.5) / self.k
        self.x, self.y = around(self.s)
        self.full = self.strip(picture, -0.5, 12, 24)
        self.heights()

    def strip(self, picture, z0, z1, k):
        z = z1 - (np.arange(round((z1 - z0) * k)) + 0.5) / k
        shape = (len(z), len(self.s))
        return rgb(self.cam.take(picture, np.stack([np.broadcast_to(self.x, shape), np.broadcast_to(self.y, shape), np.broadcast_to(z[:, None], shape)], -1)))

    def heights(self):
        """Kick plate, boards, glass and posts from the far side, where the camera sees them best."""
        z = 12 - (np.arange(self.full.shape[0]) + 0.5) / 24
        far = (np.abs(self.x - LENGTH / 2) < 45) & (self.y > WIDTH - 0.01)
        p = np.median(self.full[:, far], 1)
        yellow = p[:, 0] - p[:, 2]
        band = yellow > 0.5 * yellow[(z < 1.5) & (z > -0.4)].max()
        band &= (z < 1.5)
        self.kick = [float(z[band].min()), float(z[band].max())]
        zone = (z > 2.4) & (z < 5)
        lum = p.mean(1)
        drop = -np.gradient(ndimage.gaussian_filter1d(lum, 1.5)) * -1
        self.top = float(z[zone][np.argmax(drop[zone])]) if zone.any() else 3.33
        zone = (z > self.top + 1) & (z < self.top + 4)
        line = ndimage.gaussian_filter1d(self.full[zone].mean(2).mean(0), 3)
        line = line - ndimage.median_filter(line, int(3 * self.k) | 1)
        peaks = [i for i in range(40, len(line) - 40) if line[i] > 0.05 and line[i] == line[i - 40 : i + 41].max()]
        self.posts = [round(float(self.s[i]), 2) for i in peaks]
        cols = [i for i in peaks if far[i]]
        up = np.median(self.full[:, cols], 1).mean(1) if len(cols) > 4 else lum
        side = np.median(self.full[:, [min(i + int(self.k), len(self.s) - 1) for i in cols]], 1).mean(1) if len(cols) > 4 else lum * 0
        contrast = up - side
        good = np.median(contrast[zone])
        above = z[(z > self.top + 2) & (contrast > good * 0.5)]
        run = [v for v in sorted(above)]
        self.glass = run[0] if run else self.top + 5
        for v in run:
            if v - self.glass < 0.2:
                self.glass = v
        self.glass = float(self.glass)

    def seen(self):
        """The part of the board line the camera sees: where the kick plate shows its color."""
        z = 12 - (np.arange(self.full.shape[0]) + 0.5) / 24
        v = np.median(self.full[(z > self.kick[0] + 0.1) & (z < self.kick[1] - 0.05)], 0)
        ok = ndimage.binary_closing(ndimage.median_filter((v[:, 0] - v[:, 2] > 0.18).astype(np.uint8), 41), iterations=int(self.k * 1.0))
        ok |= self.behind_goal()
        lab, _ = ndimage.label(ndimage.binary_closing(ok, iterations=40))
        size = np.bincount(lab.ravel())
        size[0] = 0
        i = np.nonzero(lab == size.argmax())[0]
        return i[0] + int(0.25 * self.k), i[-1] - int(0.25 * self.k)

    def behind_goal(self, rows=None):
        """Which of the boards' picture a goal covers: [rows, columns] for the heights in rows, or any height for each column."""
        out = np.zeros((3 if rows is None else len(rows), len(self.s)), bool)
        for g in self.goals:
            way = 1 if g[0] < LENGTH / 2 else -1
            m = np.zeros(self.picture.shape[:2], np.uint8)
            for part in ([[0, b, c] for b in (-3.3, 3.3) for c in (0, 4.25)], [[way * a, b, c] for a in (0.2, -3.8) for b in (-3.8, 3.8) for c in (0, 0.75)],
                         [[way * a, b, c] for a in (0, -1.9) for b in (-3.3, 3.3) for c in (0.5, 4.2)]):
                px = self.cam.pixels(np.array(part) + [g[0], g[1], 0])
                cv2.fillConvexPoly(m, cv2.convexHull(px.astype(np.float32)).astype(np.int32), 1)
            m = cv2.dilate(m, np.ones((7, 7), np.uint8))
            near = np.abs(self.x - g[0]) < 25
            for i, h in enumerate((0.6, 1.8, 3.1) if rows is None else rows):
                uv = self.cam.pixels(np.stack([self.x, self.y, 0 * self.x + h], -1)).astype(np.float32)
                out[i] |= near & (cv2.remap(m, uv[None, :, 0], uv[None, :, 1], cv2.INTER_NEAREST)[0] > 0)
        return out.any(0) if rows is None else out

    def picture_of(self):
        """The ads, evenly lit and freed of goals, as [rows, columns, rgb], z from STRIP_Z down to 0."""
        k = STRIP_ROW / STRIP_Z
        raw = self.strip(self.picture, 0, STRIP_Z, k)
        z = STRIP_Z - (np.arange(STRIP_ROW) + 0.5) / k
        a, b = self.seen()
        field = (z > self.kick[1] + 0.12) & (z < self.top - 0.28)
        wide = int(8 * self.k) | 1
        light = np.stack([ndimage.gaussian_filter1d(ndimage.percentile_filter(np.percentile(raw[field, a:b, c], 80, axis=0), 70, size=wide // 8), wide / 6) for c in range(3)], -1)
        im = np.ones_like(raw)
        im[:, a:b] = raw[:, a:b] / np.maximum(light, 0.15)
        # the film has a third of this picture's points: round off its steps first, then draw the edges tight
        im = cv2.GaussianBlur(im, (0, 0), sigmaX=2.0, sigmaY=1.5)
        soft = cv2.GaussianBlur(im, (0, 0), 4.5)
        im = np.clip(im + 1.7 * (im - soft), 0, 1.05)
        # lines on the boards: a column of one strong color from the kick plate to the rail
        mid = np.median(im[field], 0)
        even = np.abs(im[field] - mid).mean((0, 2))
        strong = (mid.max(1) - mid.min(1) > 0.28) & (even < 0.1)
        strong[: a + 4] = strong[b - 4 :] = False
        cover = self.behind_goal(z)
        hole = cover[field].any(0)
        lines = []
        lab, n = ndimage.label(ndimage.binary_closing(strong & ~hole, iterations=3))
        for (sl,) in ndimage.find_objects(lab):
            w = (sl.stop - sl.start) / self.k
            if 0.06 < w < 1.6:
                w = 1.0 if w > 0.6 else 1 / 6
                c = np.clip(np.median(mid[sl], 0), 0, 1) ** 1.35
                lines.append(dict(at=round((sl.start + sl.stop) / 2 / self.k, 2), width=round(w, 3), color="red" if c[0] > c[2] else "blue", rgb=[round(float(v), 3) for v in np.clip(c, 0, 1)]))
        im = self.fill(im, field, cover, a, b)
        # the goal lines go up the boards as well, too thin to find without knowing where
        dark = 1 - im[field].mean((0, 2))
        for x in self.goal_lines:
            turn = CORNER * math.acos((CORNER - x) / CORNER) if x < LENGTH / 2 else CORNER * math.asin((x - LENGTH + CORNER) / CORNER)
            q = math.pi * CORNER / 2
            for s in ((q + WIDTH - 2 * CORNER + turn, q - turn) if x < LENGTH / 2 else (q + WIDTH - 2 * CORNER + q + LENGTH - 2 * CORNER + turn, SEEN - turn)):
                i = int(s * self.k)
                w = int(0.7 * self.k)
                j = i - w + int(dark[i - w : i + w].argmax())
                if dark[j] > 0.12:
                    lines.append(dict(at=round(j / self.k, 2), width=round(1 / 6, 3), color="red"))
        for l in lines:
            i0, i1 = [int((l["at"] + e * (l["width"] / 2 + 0.22)) * self.k) for e in (-1, 1)]
            im[:, i0:i1] = 1
        # white boards are white; ink gets its depth back
        d = 1 - im
        ink = step(np.maximum(d.mean(2) * 1.15, 1.1 * (d.max(2) - d.min(2))), 0.10, 0.26)[..., None]
        board = np.array(PLAIN["board"], np.float32)
        im = (1 - ink) * board + ink * np.clip(im, 0, 1) ** 1.25 * board
        im[:, :a] = im[:, b:] = board
        kick = raw[(z > self.kick[0] + 0.1) & (z < self.kick[1] - 0.08)][:, a:b]
        c = np.median(kick.reshape(-1, 3), 0) / np.median(light, 0)
        colors = {"kick": np.clip(c, 0, 1), "rail": self.rail()}
        im[~(z < self.top - 0.2)] = board
        im[z < self.kick[1] + 0.17] = board
        self.shown = [round(a / self.k, 2), round(b / self.k, 2)]
        return im, lines, {n: [round(float(v), 3) for v in c] for n, c in colors.items()}

    def rail(self):
        z = np.arange(self.top - 0.15, self.top + 0.16, 0.05)
        i = np.arange(0, len(self.s), 20)
        P = np.stack(np.broadcast_arrays(self.x[i][None], self.y[i][None], z[:, None]), -1)
        v = rgb(self.cam.take(self.picture, P)).reshape(-1, 3)
        near = np.stack(np.broadcast_arrays(np.linspace(20, 180, 400)[None], np.linspace(-0.4, 0, 9)[:, None], self.top), -1)
        v = np.concatenate([v, rgb(self.cam.take(self.picture, near)).reshape(-1, 3)])
        red = v[:, 0] - v[:, 1:].max(1)
        return np.median(v[red > 0.3], 0) if (red > 0.3).sum() > 30 else np.array(PLAIN["rail"])

    def fill(self, im, field, cover, a, b):
        """What a goal hides of an ad is taken from the same ad elsewhere on the boards, when there is one; else the board is left white."""
        g = cv2.GaussianBlur(im[field].mean(2), (0, 0), 2)
        c = cover[field]
        free = 1 - c.mean(0)
        blank = np.where(c, 0, 1 - g).max(0) < 0.16
        k = self.k
        out = im.copy()
        out[cover] = 1
        lab, _ = ndimage.label(ndimage.binary_closing(free < 1, iterations=20))
        for (sl,) in ndimage.find_objects(lab):
            h0, h1 = sl.start, sl.stop
            done = np.zeros(h1 - h0, bool)
            for side in (-1, 1):
                # the ink cut by the goal: from the last clear gap up to where nothing more can be seen
                step_, edge = -side, h0 if side < 0 else h1 - 1
                e = edge
                while free[e] > 0.4 and h0 <= e < h1:
                    e += step_
                f, gap = edge, 0
                while gap < 0.45 * k and abs(f - edge) < 4 * k:
                    f += side
                    gap = gap + 1 if blank[f] else 0
                lo, hi = min(e, f), max(e, f) + 1
                if (~blank[lo:hi]).sum() < 0.25 * k:
                    continue
                t, m = g[4:-4, lo:hi].astype(np.float32), (~c[4:-4, lo:hi]).astype(np.float32)
                r = np.nan_to_num(cv2.matchTemplate(g[:, a:b].astype(np.float32), t, cv2.TM_CCOEFF_NORMED, mask=m), nan=0, posinf=0, neginf=0)
                col = r.max(0)
                bad = np.convolve(free[a:b] < 1, np.ones(hi - lo), "valid") > 0
                col[bad[: len(col)]] = 0
                n = int(col.argmax())
                if col[n] < 0.7:
                    print(f"boards: no twin for the ad beside the goal at {lo / k:.0f} to {hi / k:.0f} ft ({col[n]:.2f})")
                    out[:, lo:hi] = 1  # half an ad looks wrong
                    continue
                src, n = np.roll(im, 4 - int(r[:, n].argmax()), 0), n + a - lo
                print(f"boards: the ad at {lo / k:.0f} to {hi / k:.0f} ft is whole {n / k:+.0f} ft from there ({col[n + lo - a]:.2f})")
                white, i = 0, edge
                while h0 <= i < h1 and not done[i - h0] and a <= i + n < b and free[i + n] == 1:
                    white = white + 1 if blank[i + n] else 0
                    if white > 0.7 * k and not lo <= i < hi:
                        break
                    out[:, i] = np.where(cover[:, i, None], src[:, i + n], im[:, i])
                    done[i - h0], i = True, i + step_
        return out


def board_sheet(im, lines, colors, kick, seams=True):
    """The three rows. im: what the camera saw, or None for plain boards. lines: places along the board line."""
    board = np.array(PLAIN["board"], np.float32)
    k, h = STRIP_K, STRIP_ROW
    long = np.broadcast_to(board, (h, STRIP_W * 3, 3)).copy()
    if im is not None:
        long[:, : STRIP_W * 2] = im
    z = STRIP_Z - (np.arange(h) + 0.5) * STRIP_Z / h
    if seams:
        for s in np.arange(4, WHOLE, 8.0):
            i = int(s * k)
            long[:, i : i + 2] *= 0.86
    long[z < kick] = colors["kick"]
    edge = (z >= kick) & (z < kick + 0.03)
    long[edge] *= 0.8
    for l in lines:
        c = np.array(l.get("rgb", PLAIN[l["color"]]), np.float32)
        i0, i1 = round((l["at"] - l["width"] / 2) * k), round((l["at"] + l["width"] / 2) * k)
        long[z >= (0 if l["width"] > 0.5 else kick), i0:i1] = c
    return np.concatenate([long[:, i * STRIP_W : (i + 1) * STRIP_W] for i in range(3)])


def near_lines(marks):
    """The same lines on the near side, which the film does not show."""
    s = lambda x: SEEN + (LENGTH - CORNER - x)
    out = [dict(at=round(s(m["line"][0]), 2), width=1.0, color=m["color"]) for m in marks if m["name"] in ("blue line", "center line")]
    return out


# ---------------------------------------------------------------- the hall
def net_top(cam, picture):
    """Height of the rope that holds the net over the far glass, if there is one."""
    z = np.arange(10, 30, 0.05)
    x = np.arange(30, 170, 0.2)
    X, Z = np.meshgrid(x, z)
    v = rgb(cam.take(picture, np.stack([X, 0 * X + WIDTH, Z], -1))).mean(2)
    v = v - np.minimum(np.roll(v, 8, 0), np.roll(v, -8, 0))
    v = ndimage.gaussian_filter1d(np.median(ndimage.maximum_filter1d(v, 9, axis=0), 1), 2)[20:-20]
    peak = [i for i in range(10, len(v) - 10) if v[i] == v[i - 10 : i + 11].max() and v[i] > max(0.03, 0.4 * v.max())]
    return round(float(z[20:-20][peak[0]]), 1) if peak else None


def hall(cam, picture, boards, lamps, rope):
    """The far wall and both ends as flat pictures: the row above holds the far wall, the row below the left and the right end (each from near to far)."""
    k, H = HALL_PX, HALL["height"]
    rows = int(H * k)
    # posts, rails and lights in front of the walls, as a cover in the film's picture
    mask = np.zeros(picture.shape[:2], np.uint8)
    for s in boards.posts:
        x, y = around(np.array([s]))
        uv = cam.pixels(np.stack([np.repeat(x, 12), np.repeat(y, 12), np.linspace(boards.top - 0.2, boards.glass + 0.2, 12)], -1))
        cv2.polylines(mask, [uv.astype(np.int32)], False, 255, 7)
    s = boards.s[::40]
    x, y = around(s)
    for h, w in [(boards.glass + 0.1, 13), (boards.top, 5)] + ([(rope, 9)] if rope else []):
        uv = cam.pixels(np.stack([x, y, 0 * x + h], -1))
        for p, q in zip(uv[:-1], uv[1:]):
            cv2.line(mask, tuple(int(v) for v in p), tuple(int(v) for v in q), 255, w)
    for l in lamps:
        u = cam.pixels(np.array(l))
        cv2.circle(mask, (int(u[0]), int(u[1]) - 8), 24, 255, -1)
    small = cv2.inpaint(picture, mask, 5, cv2.INPAINT_TELEA)

    def wall(P, z):
        im = rgb(cam.take(small, P))
        im = cv2.bilateralFilter(cv2.medianBlur((im * 255).astype(np.uint8), 3), 7, 28, 3).astype(np.float32) / 255
        # below the boards' top nothing is seen: carry the lowest seen row down
        base = cam.at[2]
        t = (WIDTH - cam.at[1]) / (HALL["far"] - cam.at[1])
        low = base + (boards.top + 0.35 - base) / t
        i = int((H - low) * k)
        im[i:] = cv2.GaussianBlur(im[i - 4 : i].mean(0, keepdims=True), (0, 0), sigmaX=6, sigmaY=0.1)
        return im

    z = H - (np.arange(rows) + 0.5) / k
    x = np.arange(HALL["left"], HALL["right"], 1 / k) + 0.5 / k
    X, Z = np.meshgrid(x, z)
    far = wall(np.stack([X, 0 * X + HALL["far"], Z], -1), z)
    ends = []
    y = np.arange(0, HALL["far"], 1 / k) + 0.5 / k
    Y, Z = np.meshgrid(y, z)
    for side in ("left", "right"):
        im = wall(np.stack([0 * Y + HALL[side], Y, Z], -1), z)
        cut = int(8.4 * k)  # the near net hangs before this part
        im[:, :cut] = cv2.GaussianBlur(np.median(im[:, cut : cut + 5], 1, keepdims=True).repeat(cut, 1), (0, 0), 2)
        ends.append(im)
    # Above the trusses' feet the film shows the roof's steel and not the wall: the wall goes on up in its own colors, then the white panels.
    top, white = int((H - 23.6) * k), int((H - 24.4) * k)
    sheet = np.full((rows * 2, far.shape[1], 3), 0.35, np.float32)
    for im in [far, *ends]:
        im[:top] = cv2.GaussianBlur(np.median(im[top : top + int(1.5 * k)], 0, keepdims=True), (0, 0), sigmaX=8, sigmaY=0.1)
        im[:white] = (0.80, 0.81, 0.81)
    sheet[:rows] = far
    sheet[rows:, : len(y)] = ends[0]
    sheet[rows:, -len(y) :] = ends[1]
    return sheet, [round(float(v), 3) for v in np.median(far[top + 40 : top + 200].reshape(-1, 3), 0)]


def lamps(cam, picture):
    """The lamps' places. Each lamp is seen twice, itself and in the ice; both looks have one bearing, and their two slopes give its height."""
    g = picture.min(2).astype(np.float32)
    high = g - cv2.GaussianBlur(g, (0, 0), 40)

    def spots(m, least):
        lab, _ = ndimage.label(m)
        out = []
        for i, sl in enumerate(ndimage.find_objects(lab)):
            at = lab[sl] == i + 1
            if at.sum() >= least:
                r, c = np.nonzero(at)
                w = np.maximum(high[sl][at], 1e-3)
                d = cam.ray(sl[1].start + (c * w).sum() / w.sum(), sl[0].start + (r * w).sum() / w.sum())
                out.append((math.atan2(d[0], d[1]), d[2] / math.hypot(d[0], d[1])))
        return out

    up = [s for s in spots(g > 235, 25) if s[1] > 0.02]
    down = [s for s in spots(cv2.GaussianBlur(high, (0, 0), 6) > 14, 60) if s[1] < -0.1]
    z = cam.at[2]
    heights = []
    for a, t in up:
        for b, q in down:
            if abs(a - b) < math.radians(0.3) and -q > t + 0.05:
                h = z * (t - q) / (-q - t)
                if 16 < h < 60:
                    heights.append(h)
    if len(heights) < 2:
        return [], None
    # the height most pairs agree on
    h = max(heights, key=lambda v: sum(abs(v - o) < 1 for o in heights))
    h = float(np.median([o for o in heights if abs(o - h) < 1]))
    found = []
    for a, t in up:
        r = (h - z) / t
        x, y = cam.at[0] + r * math.sin(a), cam.at[1] + r * math.cos(a)
        if -40 < x < LENGTH + 40 and -20 < y < WIDTH + 20 and all(math.hypot(x - o[0], y - o[1]) > 8 for o in found):
            found.append([round(x, 1), round(y, 1), round(h, 1)])
    return sorted(found), round(h, 2)


# ---------------------------------------------------------------- the plain skin and the surfaces every skin shares
def plain_hall():
    """A quiet hall in the same layout as the film's: dark walls, pillars, tall windows, no lettering."""
    k = 4
    rows, wide = int(HALL["height"] * k), int((HALL["right"] - HALL["left"]) * k)
    f = 4
    im = np.zeros((rows * 2 * f, wide * f, 3), np.float32)
    im[:] = (0.27, 0.285, 0.32)
    q = k * f

    def box(row, x0, x1, z0, z1, c):
        top = row * rows * f
        im[int(top + (HALL["height"] - z1) * q) : int(top + (HALL["height"] - z0) * q), max(0, int(x0 * q)) : int(x1 * q)] = c

    long = HALL["right"] - HALL["left"]
    for row, x0, x1 in ((0, 0, long), (1, 0, 100), (1, long - 100, long)):
        box(row, x0, x1, 0, 1.2, (0.17, 0.18, 0.2))
        n = round((x1 - x0) / 21.2)
        w = (x1 - x0) / n
        for i in range(n):
            a, b = x0 + i * w + 2.6, x0 + (i + 1) * w - 2.6
            for z0, z1 in ((3.4, 9.4), (11.5, 21.5)):
                box(row, a, b, z0, z1, (0.13, 0.14, 0.16))
                p = (b - a - 0.4) / 5
                for j in range(5):
                    box(row, a + 0.4 + j * p, a + (j + 1) * p, z0 + 0.35, z1 - 0.35, (0.36, 0.43, 0.46) if z0 > 10 else (0.30, 0.36, 0.39))
        box(row, x0, x1, 24.4, HALL["height"], (0.80, 0.81, 0.81))
    return cv2.resize(im, (wide * 2, rows * 4), interpolation=cv2.INTER_AREA)


def surfaces(out):
    """Tiles without edges: skate cuts for the ice (normals), the hall's net, the goal's net, the roof's sheet."""
    rnd = np.random.default_rng(7)
    n = 1024

    def noise(size, seed):
        g = np.random.default_rng(seed).standard_normal((n, n)).astype(np.float32)
        g = ndimage.gaussian_filter(g, size, mode="wrap")
        return g / g.std()

    cut, scuff = np.zeros((2 * n, 2 * n), np.uint8), np.zeros((2 * n, 2 * n), np.uint8)
    k = 2 * n / 16  # the tile is 16 ft wide

    def stroke(img, x, y, a, bend, long, value, w=1):
        t = np.linspace(0, long, max(8, int(long * 5)))
        q = a + bend * t
        X, Y = x + np.cumsum(np.cos(q)) * (t[1] - t[0]), y + np.cumsum(np.sin(q)) * (t[1] - t[0])
        P = np.stack([X, Y], 1) * k
        for i in range(math.floor(P[:, 0].min() / (2 * n)), math.floor(P[:, 0].max() / (2 * n)) + 1):
            for j in range(math.floor(P[:, 1].min() / (2 * n)), math.floor(P[:, 1].max() / (2 * n)) + 1):
                o = np.zeros_like(img)
                cv2.polylines(o, [np.int32((P - [i * 2 * n, j * 2 * n]) * 16)], False, int(value), w, cv2.LINE_AA, 4)
                np.maximum(img, o, out=img)

    for _ in range(210):  # glides: long, slightly bent, often with the other skate beside
        x, y, a, b, l, v = rnd.uniform(0, 16), rnd.uniform(0, 16), rnd.uniform(0, 2 * np.pi), rnd.normal(0, 0.09), rnd.uniform(2, 11), rnd.uniform(60, 255)
        stroke(cut, x, y, a, b, l, v)
        if rnd.random() < 0.4:
            stroke(cut, x + rnd.normal(0, 0.6), y + rnd.normal(0, 0.6), a + rnd.normal(0, 0.05), b, l * 0.8, v * 0.8)
    for _ in range(60):  # turns
        stroke(cut, *rnd.uniform(0, 16, 2), rnd.uniform(0, 2 * np.pi), rnd.choice([-1, 1]) * rnd.uniform(0.25, 0.9), rnd.uniform(1.5, 4), rnd.uniform(90, 255))
    for _ in range(16):  # stops: many short cuts side by side
        x, y, a = rnd.uniform(0, 16), rnd.uniform(0, 16), rnd.uniform(0, 2 * np.pi)
        for i in range(12):
            d = rnd.normal(0, 0.16)
            stroke(scuff, x - d * math.sin(a), y + d * math.cos(a), a + rnd.normal(0, 0.03), 0, rnd.uniform(0.3, 1.0), rnd.uniform(60, 200))
    cut, scuff = [cv2.resize(v, (n, n), interpolation=cv2.INTER_AREA).astype(np.float32) / 255 for v in (cut, scuff)]
    height = -1.0 * cut - 0.7 * scuff + 0.035 * noise(1.2, 1) + 0.12 * noise(7, 2) + 0.9 * noise(40, 3)
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * 0.55
    dy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * 0.55
    v = np.stack([-dx, dy, np.ones_like(dx)], -1)
    v /= np.linalg.norm(v, axis=-1, keepdims=True)
    write(os.path.join(out, "ice-normal.webp"), v * 0.5 + 0.5, 72)

    def mesh_tile(name, size, cells, line, color, knots):
        """White cord on nothing, cells on their corner."""
        f = 4
        y, x = np.mgrid[0 : size * f, 0 : size * f] / (size * f) * cells
        d = np.maximum(np.abs((x + y) % 1 - 0.5), np.abs((x - y) % 1 - 0.5))
        a = step(d, 0.5 - line - 0.03, 0.5 - line)
        if knots:
            u, w = (x + y + 0.5) % 1 - 0.5, (x - y + 0.5) % 1 - 0.5
            a = np.maximum(a, 1 - step(np.hypot(u, w), line * 1.9, line * 1.9 + 0.05))
        a = cv2.resize(a.astype(np.float32), (size, size), interpolation=cv2.INTER_AREA)
        im = np.dstack([np.full((size, size, 3), color, np.float32), a])
        path = os.path.join(out, name)
        cv2.imwrite(path, (im * 255 + 0.5).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 101])
        print(f"{name:14} {size} x {size}  {os.path.getsize(path) / 1024:.0f} KB")

    mesh_tile("goal-net.webp", 256, 8, 0.075, 0.97, True)  # the tile is a foot wide
    mesh_tile("net.webp", 256, 8, 0.032, 0.78, False)  # the tile is 16 inches wide
    x = (np.arange(64) + 0.5) / 64
    rib = 0.86 + 0.03 * np.tanh(6 * np.sin(2 * np.pi * x)) - 0.06 * np.exp(-(((x - 0.02) % 1 - 0.0) ** 2) / 0.003) - 0.02 * np.exp(-((x - 0.5) ** 2) / 0.003)
    write(os.path.join(out, "roof.webp"), np.repeat(np.repeat(rib[:, None], 64, 1)[..., None], 3, 2) * np.array([1, 1, 0.995]), 80)


def plain(out):
    os.makedirs(out, exist_ok=True)
    marks = markings({})
    tone, scuffed = wear()
    write(os.path.join(out, "ice.webp"), lay(WHITE * (1 + tone[..., None]), marks, PAINT), 90)
    # the same wear in the ice's roughness: polished lanes, dull where it is cut up
    rough = cv2.resize(np.clip(0.2 + 0.3 * scuffed - 1.5 * tone, 0.08, 0.8), None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
    write(os.path.join(out, "ice-rough.webp"), np.stack([np.ones_like(rough), rough, np.zeros_like(rough)], -1), 62)
    s = lambda x: math.pi * CORNER + WIDTH - 2 * CORNER + x - CORNER
    lines = [dict(at=s(100), width=1.0, color="red"), dict(at=s(74.5), width=1.0, color="blue"), dict(at=s(125.5), width=1.0, color="blue")] + near_lines(marks)
    turn = CORNER * math.asin((CORNER - 11) / CORNER)
    far = math.pi * CORNER / 2 + WIDTH - 2 * CORNER + CORNER * math.acos((CORNER - 11) / CORNER)
    lines += [dict(at=v, width=1 / 6, color="red") for v in (turn, far, SEEN - turn, SEEN - far)]
    write(os.path.join(out, "boards.webp"), board_sheet(None, lines, PLAIN, KICK), 82)
    write(os.path.join(out, "arena.webp"), plain_hall(), 78)
    surfaces(out)


def main(film, camera, out, work=None):
    work = work or out.rstrip("/") + "-work"
    os.makedirs(out, exist_ok=True)
    os.makedirs(work, exist_ok=True)
    kept = os.path.join(work, "plate.png")
    if not os.path.exists(kept):
        cv2.imwrite(kept, plate(film))
    picture = cv2.imread(kept)
    cam = Camera(camera)
    goals = cam.rink.get("goals", [[11, 42.5], [189, 42.5]])

    ice = Ice(cam, picture, goals)
    marks, residual = ice.measure(markings(cam.rink))
    boards = Boards(cam, picture, goals, [m["line"][0] for m in marks if m["name"] == "goal line"])
    im, lines, own = boards.picture_of()
    more = ice.extras(marks)
    if more:
        marks.append(more)
    paint = ice.colors(marks)
    drawn = by_the_book(marks, markings(cam.rink))
    base = ice.clean(marks) * (1 + 0.7 * wear()[0][..., None])
    write(os.path.join(out, "ice.webp"), lay(base, drawn, paint), 92)
    colors = own
    write(os.path.join(out, "boards.webp"), board_sheet(im, lines + near_lines(drawn), colors, boards.kick[1], seams=False), 84)

    places, height = lamps(cam, picture)
    rope = net_top(cam, picture)
    sheet, wall = hall(cam, picture, boards, places, rope)
    write(os.path.join(out, "arena.webp"), sheet, 72)

    skin = dict(
        units="feet",
        camera_residual_inches=residual,
        kickPlate=dict(bottom=round(boards.kick[0], 2), top=round(boards.kick[1], 2)),
        boardHeight=round(boards.top, 2), glassTop=round(boards.glass, 2), posts=boards.posts, boardLines=lines, boardsSeen=boards.shown,
        paint=paint, colors={**colors, "wall": wall, "roof": [0.86, 0.87, 0.87]},
        lamps=places, lampHeight=height, netTop=rope, hall=HALL, markings=drawn, materials={"ice": "ice.webp", "boards": "boards.webp", "wall": "arena.webp"},
    )
    round_ = lambda v: round(v, 3) if isinstance(v, float) else {a: round_(b) for a, b in v.items()} if isinstance(v, dict) else [round_(b) for b in v] if isinstance(v, (list, tuple)) else v
    json.dump(round_(skin), open(os.path.join(out, "skin.json"), "w"), indent=1)
    print("residual, inches:", json.dumps(residual["all"]))


if __name__ == "__main__":
    if sys.argv[1] == "plain":
        plain(sys.argv[2])
    else:
        main(*sys.argv[1:5])
