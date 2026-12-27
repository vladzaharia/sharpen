"""The bodies of a film once more in space, so that a drawn figure moves as widely as the player did.

  uv run --no-project --with numpy --with scipy python refit.py <record.json> <camera.json> <out.json> [--ankle 0.28] [--wrist 0.25] [--only id,id]

The record's points in the picture stop short of the body: ankles lie on the shin, wrists before the glove, and its points in space
draw a stretched limb in further still. Here every point is laid on the ray the film's camera saw it on, limbs carried on to where they
end, bones as long as the record's usual skeleton, feet on the ice unless the picture says otherwise, hands on the stick, and all of it
moving no quicker than a body can. Least squares over a whole path at a time. For drawing only: nothing here goes back into the record.

record.json (or the .js a page has of it): {rate, things: {id: {from, xy?, xyz, sure, how, stick?: {xy?, xyz, ...}}}}, xyz in feet on the rink. camera.json: at, yaw,
pitch, roll, pixel, row, column (alone or as "camera"). Without points in the picture those in space are looked at through the camera.
"""
import argparse, concurrent.futures as pool, json, math, os
import numpy as np
from scipy.linalg import solveh_banded

FT = 0.3048
RA, RK, RH, LH, LK, LA, NECK, HEAD, RW, RE, RS, LS, LE, LW, BUTT, HEEL, TOE = range(17)
BONES = [(RA, RK), (RK, RH), (LA, LK), (LK, LH), (RH, LH), (RS, LS), (RS, RE), (RE, RW), (LS, LE), (LE, LW), (RS, RH), (LS, LH), (RS, LH), (LS, RH),
         (NECK, RS), (NECK, LS), (NECK, HEAD), (BUTT, HEEL), (HEEL, TOE)]
FIRM = {(RS, RH): 0.03, (LS, LH): 0.03, (RS, LH): 0.04, (LS, RH): 0.04, (NECK, RS): 0.03, (NECK, LS): 0.03, (NECK, HEAD): 0.02}
# How hard each part may be sped up beside the hips, in m/s2.
QUICK = {RA: 45, LA: 45, RK: 28, LK: 28, RW: 45, LW: 45, RE: 28, LE: 28, NECK: 9, HEAD: 9, RS: 10, LS: 10, RH: 8, LH: 8, BUTT: 45, HEEL: 70, TOE: 80}
SOLE = 0.125  # an ankle's height over the ice when its skate stands on it


class Eye:
    def __init__(self, cam):
        a, b, c, d, e, f = (g(cam[k]) for k in ("yaw", "pitch", "roll") for g in (math.cos, math.sin))
        self.turn = np.array([[a, 0, b], [0, 1, 0], [-b, 0, a]]) @ np.array([[1, 0, 0], [0, c, -d], [0, d, c]]) @ np.array([[e, -f, 0], [f, e, 0], [0, 0, 1]])
        self.at, self.cam = np.array(cam["at"]) * FT, cam

    def pixels(self, x):
        r = x - self.at
        q = np.stack([r[..., 0], -r[..., 2], r[..., 1]], -1) @ self.turn
        return np.stack([np.arctan2(q[..., 0], q[..., 2]) / self.cam["pixel"] + self.cam["column"],
                         np.arctan2(q[..., 1], np.hypot(q[..., 0], q[..., 2])) / self.cam["pixel"] + self.cam["row"]], -1)

    def rays(self, p):
        a, b = (p[..., 0] - self.cam["column"]) * self.cam["pixel"], (p[..., 1] - self.cam["row"]) * self.cam["pixel"]
        q = np.stack([np.sin(a) * np.cos(b), np.sin(b), np.cos(a) * np.cos(b)], -1) @ self.turn.T
        return np.stack([q[..., 0], q[..., 2], -q[..., 1]], -1)


def rows_of(thing, eye):
    """Points in space (m), rays, and how much each is worth; where nothing was seen, nan."""
    n = len(thing["xyz"])
    x, p, w = np.full((n, 17, 3), np.nan), np.full((n, 17, 2), np.nan), np.zeros((n, 17))
    how = {"s": 1.0, "w": 0.45, "f": 0.15}
    for part, first, many in ((thing, 0, 14), (thing.get("stick") or {}, 14, 3)):
        for i, row in enumerate((part.get("xyz") or [])[:n]):
            if not row:
                continue
            x[i, first : first + many] = np.array(row, float).reshape(-1, 3)[:many] * FT
            flat = (part.get("xy") or [None] * n)[i]
            if flat:
                p[i, first : first + many] = np.array(flat, float).reshape(many, -1)[:, :2]
            sure = (part.get("sure") or [None] * n)[i]
            sure = np.full(many, 0.8) if sure is None else np.array([(int(c) + 0.5) / 10 for c in sure]) if isinstance(sure, str) else np.array(sure, float)
            signs = (part.get("how") or [None] * n)[i] or "s" * many
            w[i, first : first + many] = np.clip(sure[:many], 0.1, 1) * np.array([how.get(c, 0.15) for c in signs[:many]])
    missing = np.isnan(p[..., 0]) & ~np.isnan(x[..., 0])
    p[missing] = eye.pixels(x[missing])
    return x, p, w


def carried_on(p, ankle, wrist):
    """Shins to the ankle and forearms to the wrist, which the finder leaves short."""
    p = p.copy()
    for end, joint, by in ((RA, RK, ankle), (LA, LK, ankle), (RW, RE, wrist), (LW, LE, wrist)):
        p[:, end] += by * (p[:, end] - p[:, joint])
    return p


def solve(x0, p, w, eye, long, dt, has):
    """One unbroken path. x0: n by 17 by 3."""
    n = len(x0)
    rays = eye.rays(p)
    x = x0.copy()
    size = 51 * n
    wide = 153
    i = np.arange(n)
    joints = range(17 if has.any() else 14)
    at = lambda t, j, k: 51 * t + 3 * j + k
    # The side of each knee and elbow stays as the record has it.
    for round_ in range(14):
        band = np.zeros((wide + 1, size))
        right = np.zeros(size)

        def add(cols, coef, want, weight):
            """Rows of coef (m by c) at unknowns cols (m by c)."""
            c = cols.shape[1]
            g = coef * weight[:, None]
            for a in range(c):
                np.add.at(right, cols[:, a], g[:, a] * want)
                for b in range(c):
                    up = cols[:, a] <= cols[:, b]
                    np.add.at(band, (wide + cols[up, a] - cols[up, b], cols[up, b]), g[up, a] * coef[up, b])

        np.add.at(band[wide], np.arange(size), 1e-6)
        right += 1e-6 * x.ravel()
        for j in joints:
            live = np.ones(n, bool) if j < 14 else has
            t = i[live]
            if not len(t):
                continue
            d = rays[live, j]
            # Off the ray: 1.5 cm where all is sure, and an outlier counts little.
            off = x[live, j] - eye.at
            miss = np.linalg.norm(off - (off * d).sum(1, keepdims=True) * d, axis=1)
            s = 0.02 if j not in (RW, LW, BUTT, HEEL, TOE) else 0.035
            q = (w[live, j] / s) ** 2 / (1 + (miss / 0.08) ** 2)
            cols = np.stack([at(t, j, k) for k in range(3)], 1)
            for k in range(3):
                coef = -d[:, [k]] * d
                coef[:, k] += 1
                add(cols, coef, (coef * eye.at).sum(1), q)
            # Along the ray the record knows best, but only so far.
            hips = (x[live, RH] + x[live, LH] - x0[live, RH] - x0[live, LH]) / 2
            add(cols, d, (d * (x0[live, j] + hips)).sum(1), np.full(len(t), 1 / 0.16**2))
        for a, b in BONES:
            if b > 13 and not has.any():
                continue
            t = i if b < 14 else i[has]
            u = x[t, a] - x[t, b]
            u /= np.maximum(np.linalg.norm(u, axis=1, keepdims=True), 1e-6)
            cols = np.concatenate([np.stack([at(t, a, k) for k in range(3)], 1), np.stack([at(t, b, k) for k in range(3)], 1)], 1)
            add(cols, np.concatenate([u, -u], 1), np.full(len(t), long[a, b]), np.full(len(t), 1 / FIRM.get((a, b), 0.012) ** 2))
        # A skate stands on the ice; it may be lifted, never sink.
        low = np.minimum(x[:, RA, 2], x[:, LA, 2])
        for j in (RA, LA):
            up = x[:, j, 2] - SOLE
            q = np.where(up < 0, 1 / 0.01**2, 1 / 0.025**2 / (1 + (up / 0.06) ** 2) ** 2)
            q = np.where(x[:, j, 2] <= low + 1e-9, np.maximum(q, 1 / 0.03**2), q)
            add(at(i, j, 2)[:, None], np.ones((n, 1)), np.full(n, SOLE), q)
        if has.any():
            t = i[has]
            tip = x[t, HEEL, 2] - 0.035
            add(at(t, HEEL, 2)[:, None], np.ones((len(t), 1)), np.full(len(t), 0.035), np.where(tip < 0, 1 / 0.02**2, 1 / 0.05**2 / (1 + (tip / 0.1) ** 2) ** 2))
            # Hands that are near the shaft hold it: palm on wood, 8 cm from the wrist.
            shaft = x[t, HEEL] - x[t, BUTT]
            span = np.maximum(np.linalg.norm(shaft, axis=1, keepdims=True), 1e-6)
            shaft /= span
            for j in (RW, LW):
                to = x[t, j] - x[t, BUTT]
                along = np.clip((to * shaft).sum(1), 0.05, 1.0)
                off = to - along[:, None] * shaft
                far = np.maximum(np.linalg.norm(off, axis=1), 1e-6)
                near = 1 / 0.05**2 / (1 + (np.maximum(far - 0.08, 0) / 0.12) ** 2) ** 2
                u = off / far[:, None]
                f = along / span[:, 0]
                cols = np.concatenate([np.stack([at(t, q_, k) for k in range(3)], 1) for q_ in (BUTT, j)], 1)
                cols2 = np.stack([at(t, HEEL, k) for k in range(3)], 1)
                coef = np.concatenate([-(1 - f)[:, None] * u, u, -f[:, None] * u], 1)
                order = np.concatenate([cols, cols2], 1)
                add(order, coef, np.full(len(t), 0.08), near)
        # No quicker than a body: the hips by themselves, the rest beside them.
        if n > 2:
            t = i[1:-1]
            for k in range(3):
                cols = np.stack([at(t + o, j, k) for o in (-1, 0, 1) for j in (RH, LH)], 1)
                coef = np.tile(np.array([0.5, 0.5, -1, -1, 0.5, 0.5]), (len(t), 1))
                add(cols, coef, np.zeros(len(t)), np.full(len(t), 1 / (7 * dt**2) ** 2))
                for j in joints:
                    if j > 13:
                        ok = has[:-2] & has[1:-1] & has[2:]
                    else:
                        ok = np.ones(len(t), bool)
                    s = t[ok]
                    if not len(s):
                        continue
                    cols = np.stack([at(s + o, q_, k) for o in (-1, 0, 1) for q_ in (j, RH, LH)], 1)
                    coef = np.tile(np.array([1, -0.5, -0.5, -2, 1, 1, 1, -0.5, -0.5]), (len(s), 1))
                    if j in (RH, LH):
                        own = 1 if j == RH else 2
                        coef = np.delete(coef, [0, 3, 6], 1)
                        coef[:, [own - 1, own + 1, own + 3]] += [1, -2, 1]
                        cols = np.delete(cols, [0, 3, 6], 1)
                    add(cols, coef, np.zeros(len(s)), np.full(len(s), 1 / (QUICK[j] * dt**2) ** 2))
        x = solveh_banded(band, right, lower=False, check_finite=False).reshape(n, 17, 3)
    return x


def one(job):
    name, thing, cam, long, rate, args = job
    eye = Eye(cam)
    x, p, w = rows_of(thing, eye)
    p = carried_on(p, args["ankle"], args["wrist"])
    seen = ~np.isnan(x[:, 0, 0])
    out = dict(thing)
    body, wood = list(thing["xyz"]), list((thing.get("stick") or {}).get("xyz") or [])
    edges = np.flatnonzero(np.diff(np.concatenate([[0], seen.astype(int), [0]])))
    for a, b in zip(edges[::2], edges[1::2]):
        if b - a < 4:
            continue
        has = ~np.isnan(x[a:b, BUTT, 0])
        x0, p0, w0 = x[a:b].copy(), p[a:b].copy(), w[a:b]
        for t in np.flatnonzero(~has):  # no stick seen: a place beside the hands, without weight
            x0[t, BUTT:] = x0[t, RW]
            p0[t, BUTT:] = p0[t, RW]
        got = solve(x0, p0, w0, eye, long, 1 / rate, has) / FT
        for t in range(b - a):
            body[a + t] = [round(float(v), 3) for v in got[t, :14].ravel()]
            if has[t]:
                wood[a + t] = [round(float(v), 3) for v in got[t, 14:].ravel()]
    out["xyz"] = body
    if wood:
        out["stick"] = {**thing["stick"], "xyz": wood}
    return name, out


def opened(path):
    """A record; or what a page made of one, as a script, with whole tenths of feet."""
    text = open(path).read()
    if not path.endswith(".js"):
        return json.loads(text)
    body = json.loads(text[text.index("{") :].rstrip().rstrip(";"))["body"]
    for thing in body["things"].values():
        for part in (thing, thing.get("stick") or {}):
            part["xyz"] = [row and [v / 10 for v in row] for row in part.get("xyz") or []]
    return {"rate": body["rate"], "things": body["things"]}


def lengths(things):
    """The record's own usual skeleton."""
    all_ = {b: [] for b in BONES}
    for t in things.values():
        for part, first in ((t, 0), (t.get("stick") or {}, 14)):
            for row in (part.get("xyz") or [])[::5]:
                if row:
                    q = np.array(row, float).reshape(-1, 3) * FT
                    for a, b in BONES:
                        if (a >= 14) == (first == 14) and (b >= 14) == (first == 14):
                            all_[a, b].append(np.linalg.norm(q[a - first] - q[b - first]))
    return {k: float(np.median(v)) if v else 0.3 for k, v in all_.items()}


if __name__ == "__main__":
    ask = argparse.ArgumentParser()
    for name in ("record", "camera", "out"):
        ask.add_argument(name)
    ask.add_argument("--ankle", type=float, default=0.28)
    ask.add_argument("--wrist", type=float, default=0.25)
    ask.add_argument("--only")
    args = ask.parse_args()
    record, cam = opened(args.record), json.load(open(args.camera))
    cam = cam.get("camera", cam)
    things = {k: v for k, v in record["things"].items() if not args.only or k in args.only.split(",")}
    long = lengths(record["things"])
    jobs = [(k, v, cam, long, record.get("rate", 10), vars(args)) for k, v in things.items()]
    os.environ.setdefault("OMP_NUM_THREADS", "1")
    with pool.ProcessPoolExecutor(6) as many:
        got = dict(many.map(one, jobs))
    record["things"] = {**record["things"], **got} if args.only else got
    with open(os.open(args.out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
        json.dump(record, f, separators=(",", ":"))
    print(len(got), "paths", {f"{a}-{b}": round(v, 3) for (a, b), v in long.items()})
