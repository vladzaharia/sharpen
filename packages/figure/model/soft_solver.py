"""Cloth over a moving padded body: small steps of position based dynamics (XPBD), compiled. No Blender here.

Lengths at rest come from the flat pattern, so the cloth keeps its cut: what is a circle on the pattern stays one on the figure.
"""
import math

import numpy as np
from numba import njit


@njit(cache=True, fastmath=True)
def _distance(p, kind, bone, blend, data, inv):
    """Signed distance to the body, and the bone of the nearest piece."""
    d, near, best = 1e3, 0, 1e3
    for i in range(len(kind)):
        A = inv[bone[i]]
        x = A[0, 0] * p[0] + A[0, 1] * p[1] + A[0, 2] * p[2] + A[0, 3]
        y = A[1, 0] * p[0] + A[1, 1] * p[1] + A[1, 2] * p[2] + A[1, 3]
        z = A[2, 0] * p[0] + A[2, 1] * p[1] + A[2, 2] * p[2] + A[2, 3]
        q = data[i]
        if kind[i] == 0:
            bx, by, bz = q[3] - q[0], q[4] - q[1], q[5] - q[2]
            ax, ay, az = x - q[0], y - q[1], z - q[2]
            t = min(1.0, max(0.0, (ax * bx + ay * by + az * bz) / (bx * bx + by * by + bz * bz)))
            e = math.sqrt((ax - t * bx) ** 2 + (ay - t * by) ** 2 + (az - t * bz) ** 2) - (q[6] + t * (q[7] - q[6]))
        else:
            ax, ay, az = x - q[0], y - q[1], z - q[2]
            u = ax * q[7] + ay * q[8] + az * q[9]
            v = ax * q[10] + ay * q[11] + az * q[12]
            wx, wy, wz = q[8] * q[12] - q[9] * q[11], q[9] * q[10] - q[7] * q[12], q[7] * q[11] - q[8] * q[10]
            w = ax * wx + ay * wy + az * wz
            hx, hy, hz = abs(u) - q[3], abs(v) - q[4], abs(w) - q[5]
            o = math.sqrt(max(hx, 0.0) ** 2 + max(hy, 0.0) ** 2 + max(hz, 0.0) ** 2)
            e = o + min(max(hx, max(hy, hz)), 0.0) - q[6]
        if e < best:
            best, near = e, bone[i]
        k = blend[i]
        h = max(k - abs(d - e), 0.0) / k
        d = min(d, e) - h * h * k * 0.25
    return d, near


@njit(cache=True, fastmath=True)
def _contacts(x, kind, bone, blend, data, inv, moved, off, normal, carry):
    """The body's surface near each point as a plane: distance, normal, and how the body moves there in one step."""
    for i in range(len(x)):
        p = x[i].copy()
        d, b = _distance(p, kind, bone, blend, data, inv)
        off[i] = d
        if d > 0.06:
            continue
        g = np.zeros(3)
        for a in range(3):
            q = p.copy()
            q[a] += 1e-4
            g[a] = _distance(q, kind, bone, blend, data, inv)[0] - d
        n = math.sqrt(g[0] ** 2 + g[1] ** 2 + g[2] ** 2) + 1e-12
        for a in range(3):
            normal[i, a] = g[a] / n
            carry[i, a] = moved[b, a, 0] * p[0] + moved[b, a, 1] * p[1] + moved[b, a, 2] * p[2] + moved[b, a, 3] - p[a]


@njit(cache=True, fastmath=True)
def _springs(x, w, a, b, rest, soft, push, h):
    """Every length once. push: how much of the resistance is kept when shorter than at rest."""
    for c in range(len(a)):
        i, j = a[c], b[c]
        s = w[i] + w[j]
        if s == 0:
            continue
        dx, dy, dz = x[i, 0] - x[j, 0], x[i, 1] - x[j, 1], x[i, 2] - x[j, 2]
        l = math.sqrt(dx * dx + dy * dy + dz * dz) + 1e-9
        e = l - rest[c]
        k = soft[c]
        if e < 0:
            if push[c] <= 0:
                continue
            k = k / push[c]
        m = e / (s + k / (h * h)) / l
        x[i, 0] -= w[i] * m * dx; x[i, 1] -= w[i] * m * dy; x[i, 2] -= w[i] * m * dz
        x[j, 0] += w[j] * m * dx; x[j, 1] += w[j] * m * dy; x[j, 2] += w[j] * m * dz


@njit(cache=True, fastmath=True)
def _apart(x, w, flat, r):
    """The cloth keeps its thickness to itself. flat: the places at the start, where near neighbours may stay near."""
    n = len(x)
    size = 4 * n + 1
    start = np.zeros(size + 1, np.int64)
    cell = np.empty((n, 3), np.int64)
    key = np.empty(n, np.int64)
    for i in range(n):
        for a in range(3):
            cell[i, a] = int(math.floor(x[i, a] / r))
        key[i] = abs((cell[i, 0] * 92837111) ^ (cell[i, 1] * 689287499) ^ (cell[i, 2] * 283923481)) % size
        start[key[i]] += 1
    for k in range(size):
        start[k + 1] += start[k]
    order = np.empty(n, np.int64)
    for i in range(n):
        start[key[i]] -= 1
        order[start[key[i]]] = i
    for i in range(n):
        for cx in range(cell[i, 0] - 1, cell[i, 0] + 2):
            for cy in range(cell[i, 1] - 1, cell[i, 1] + 2):
                for cz in range(cell[i, 2] - 1, cell[i, 2] + 2):
                    k = abs((cx * 92837111) ^ (cy * 689287499) ^ (cz * 283923481)) % size
                    for m in range(start[k], start[k + 1]):
                        j = order[m]
                        if j <= i:
                            continue
                        dx, dy, dz = x[i, 0] - x[j, 0], x[i, 1] - x[j, 1], x[i, 2] - x[j, 2]
                        l = dx * dx + dy * dy + dz * dz
                        if l >= r * r or l < 1e-14:
                            continue
                        f = math.sqrt((flat[i, 0] - flat[j, 0]) ** 2 + (flat[i, 1] - flat[j, 1]) ** 2 + (flat[i, 2] - flat[j, 2]) ** 2)
                        l = math.sqrt(l)
                        t = min(r, f)
                        s = w[i] + w[j]
                        if l >= t or s == 0:
                            continue
                        c = 0.5 * (t - l) / l / s
                        x[i, 0] += w[i] * c * dx; x[i, 1] += w[i] * c * dy; x[i, 2] += w[i] * c * dz
                        x[j, 0] -= w[j] * c * dx; x[j, 1] -= w[j] * c * dy; x[j, 2] -= w[j] * c * dz


@njit(cache=True, fastmath=True)
def _steps(x, v, w, flat, a, b, rest, soft, push, pins, goal, off, normal, carry, n, h, gravity, keep, rub, gap, thick):
    old = np.empty_like(x)
    ref = x.copy()
    for s in range(n):
        for i in range(len(x)):
            for c in range(3):
                old[i, c] = x[i, c]
                v[i, c] *= keep
            v[i, 2] -= gravity * h
            if w[i] > 0:
                for c in range(3):
                    x[i, c] += v[i, c] * h
        for m in range(len(pins)):
            for c in range(3):
                x[pins[m], c] += (goal[m, c] - x[pins[m], c]) / (n - s)
        _springs(x, w, a, b, rest, soft, push, h)
        if s % 4 == 3:
            _apart(x, w, flat, thick)
        for i in range(len(x)):
            if off[i] > 0.06 or w[i] == 0:
                continue
            t = (s + 1.0) / n
            d = off[i]
            for c in range(3):
                d += normal[i, c] * (x[i, c] - ref[i, c] - carry[i, c] * t)
            if d >= gap:
                continue
            p = gap - d
            if p > 0.004:
                p = 0.004  # out of a deep place slowly, without a bang
            sx = 0.0
            slide = np.zeros(3)
            for c in range(3):
                x[i, c] += normal[i, c] * p
                slide[c] = x[i, c] - old[i, c] - carry[i, c] / n
                sx += slide[c] * normal[i, c]
            l = 0.0
            for c in range(3):
                slide[c] -= sx * normal[i, c]
                l += slide[c] ** 2
            l = math.sqrt(l) + 1e-12
            f = min(1.0, rub * p / l)
            for c in range(3):
                x[i, c] -= slide[c] * f
        for i in range(len(x)):
            l = 0.0
            for c in range(3):
                v[i, c] = (x[i, c] - old[i, c]) / h
                l += v[i, c] ** 2
            if l > 16.0:
                l = 4.0 / math.sqrt(l)
                for c in range(3):
                    v[i, c] *= l


def simulate(net, body, matrices, seconds, still, frames=60, steps=20, keep=0.6, rub=0.45, gap=0.004, thick=0.008, gravity=9.81, pins=None, start=None, say=None):
    """The cloth's places at the end.

    matrices(t): {bone: 4x4} at time t. still: the last seconds, over which it comes to rest. keep: speed left after one second of drag.
    pins: (points, bones) that go with bones. start: places to begin from, else the net's own.
    """
    kind, bone, blend, data = body.arrays()
    from soft_body import BONES

    x = (net.at if start is None else start).copy()
    v = np.zeros_like(x)
    w = net.light.copy()
    h = 1 / frames / steps
    stack = lambda t: np.stack([matrices(t)[b] for b in BONES])
    M = stack(0.0)
    held, home = np.zeros(0, np.int64), np.zeros((0, 3))
    if pins:
        held = np.asarray(pins[0])
        w[held] = 0
        who = np.array([BONES.index(n) for n in pins[1]])
        I = np.linalg.inv(M)[who]
        home = np.einsum("nij,nj->ni", I[:, :3, :3], x[held]) + I[:, :3, 3]
    off, normal, carry = np.zeros(len(x)), np.zeros_like(x), np.zeros_like(x)
    a, b, rest, soft, push = net.springs()
    for f in range(int(round(seconds * frames))):
        N = stack((f + 1) / frames)
        inv = np.linalg.inv(M)
        _contacts(x, kind, bone, blend, data, inv, N @ inv, off, normal, carry)
        goal = np.einsum("nij,nj->ni", N[who][:, :3, :3], home) + N[who][:, :3, 3] if pins else home
        left = seconds - f / frames
        k = keep if left > still else keep * 0.05
        _steps(x, v, w, net.at, a, b, rest, soft, push, held, goal, off, normal, carry, steps, h, gravity, k**h, rub, gap, thick)
        M = N
        if say and f % 60 == 59:
            print(f"  {say} {(f + 1) / frames:.1f} s, fastest {np.abs(v).max():.2f} m/s, middle {np.median(np.linalg.norm(v, axis=1)):.3f}", flush=True)
    return x
