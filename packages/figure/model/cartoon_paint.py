"""The cartoon's textures: soft shade in the hollows, seams where two zones meet, tape, ribs; a painted face; folds for the sweater."""
import os

import bpy
import numpy as np

import cartoon_head as head
import cartoon_sweater as sweater
import tools as T
from cartoon_form import J, Thing, bump, corners, ease, normals, raster, read, unit, write

# How each zone answers to light: roughness, metal.
FEEL = {
    "helmet": (0.30, 0), "helmetTrim": (0.8, 0), "cage": (0.32, 0.6), "steel": (0.25, 0.7), "holder": (0.40, 0), "skate": (0.42, 0), "skateTrim": (0.50, 0), "shaft": (0.35, 0), "shaftTrim": (0.35, 0),
    "tape": (0.85, 0), "grip": (0.88, 0), "pad": (0.50, 0), "padTrim": (0.50, 0), "glove": (0.62, 0), "gloveTrim": (0.60, 0), "black": (0.70, 0), "white": (0.60, 0), "sock": (0.92, 0), "sockTrim": (0.92, 0),
    "pants": (0.80, 0), "pantsTrim": (0.80, 0), "strap": (0.70, 0), "jersey": (0.86, 0), "jerseyTrim": (0.86, 0), "skin": (0.52, 0), "own": (0.30, 0),
}


def color(hexa):
    return np.array([int(hexa[i : i + 2], 16) / 255 for i in (1, 3, 5)])


def blur(a, times=1):
    for _ in range(times):
        a = (a + np.roll(a, 1, 0) + np.roll(a, -1, 0)) / 3
        a = (a + np.roll(a, 1, 1) + np.roll(a, -1, 1)) / 3
    return a


def shade(obs, out, size, reach=0.0, samples=48):
    """Ambient occlusion of objects that share one sheet. They are set apart, so that none darkens another."""
    apart = []
    for i, o in enumerate(obs):
        c = o.copy()
        c.data = o.data.copy()
        bpy.context.scene.collection.objects.link(c)
        c.location = (50 + 4 * i, 0, 0)
        c.hide_render = False
        apart.append(c)
    T.only(apart[0])
    for c in apart:
        c.select_set(True)
    if len(apart) > 1:
        bpy.ops.object.join()
    one = bpy.context.object
    hidden = {o: o.hide_render for o in bpy.context.scene.objects}
    for o in hidden:
        o.hide_render = o is not one
    world = bpy.data.worlds.new("bake")
    bpy.context.scene.world = world
    world.light_settings.distance = reach or 0.25
    T.bake(one, [], out, size, samples=samples, passes=("ao",))
    for o, h in hidden.items():
        o.hide_render = h
    bpy.data.objects.remove(one)
    ao = read(out + "_ao.png")[..., 0]
    os.remove(out + "_ao.png")
    return blur(ao, 1)


def texel_of(face, flat, size):
    """Meters on the pattern for one texel, everywhere on the sheet."""
    d = np.hypot(*np.moveaxis(np.roll(flat, -1, 1) - flat, -1, 0))
    ok = (face >= 0) & (np.roll(face, -1, 1) == face) & (d > 1e-6)
    return np.where(ok, d, np.median(d[ok]))


def gear(things, obs, out, size=1024):
    """One sheet for everything but skin and sweater."""
    H, W = size, size
    zone, piece, isle = np.full((H, W), -1), np.zeros((H, W), int), np.full((H, W), -1)
    flat, normal = np.zeros((H, W, 2)), np.zeros((H, W, 3))
    texel = np.full((H, W), 0.002)
    for n, (t, o) in enumerate(zip(things, obs)):
        p, nor, _ = corners(o)
        face, m = raster(o, size, {"flat": np.concatenate(t.flat), "n": nor})
        on = face >= 0
        zone[on] = np.array([T.ZONE[z] for z in t.zones])[face[on]]
        piece[on] = np.array(t.piece)[face[on]]
        isle[on] = (np.array(t.island) + 1000 * n)[face[on]]
        flat[on], normal[on] = m["flat"][on], unit(m["n"][on])
        texel[on] = texel_of(face, m["flat"], size)[on]
    ao = shade(obs, out, size)
    # Seams: where two zones meet on one island.
    seam = np.zeros((H, W))
    for ax in (0, 1):
        for d in (1, -1):
            seam = np.maximum(seam, (np.roll(zone, d, ax) != zone) & (np.roll(isle, d, ax) == isle) & (zone >= 0))
    seam = np.clip(blur(seam, 1) * 1.6, 0, 1)
    is_ = lambda *names: np.isin(zone, [T.ZONE[k] for k in names])
    part = lambda *names: np.isin(piece, [Thing.pieces.index(k) for k in names if k in Thing.pieces])
    u, v = flat[..., 0], flat[..., 1]
    high = -0.0012 * seam
    # Tape goes round in turns, each over the edge of the last; socks and pants have their weave.
    turn = lambda step, slant: np.modf((v + slant * u) / step + 100)[0]
    lap = turn(0.024, 0.12)
    taped = is_("tape", "grip") & part("stick")
    high += taped * 0.0011 * (lap - ease(0.90, 1.0, lap))
    dark = 1 - 0.10 * taped * bump(lap, 0.96, 0.07)
    high += part("sock") * 0.0006 * np.cos(u / 0.0085 * 2 * np.pi)
    # A double row of stitches beside the padded gear's seams.
    stitch = blur(np.maximum(seam, 0), 3) * part("pad", "pocket", "cuff")
    high += 0.0006 * stitch * (np.cos((u + v) / 0.010 * 2 * np.pi) > 0)
    up = normal[..., 2]
    tone = (1 - 0.52 * (1 - ao) ** 0.9) * (0.955 + 0.045 * np.clip(up * 1.4 + 0.4, -1, 1)) * (1 - 0.16 * seam) * dark
    tone = np.where(zone < 0, 1, tone)
    write(out + "_color.png", np.clip(tone, 0, 1)[..., None] * np.ones(3))
    write(out + "_normal.png", normals(high, texel))
    feel = np.array([FEEL[z] for z in T.ZONES])
    write(out + "_orm.png", np.stack([ao, feel[zone, 0], feel[zone, 1]], -1))


# The face as drawn on one tone. What is skin is written as a share of that tone: the page multiplies it with the player's own.
TONE, BLUSH, HAIR, IRIS = "#e6b08c", "#d9795f", "#5a3820", "#8a5426"


def skin(t, ob, out, size=1024):
    p, nor, _ = corners(ob)
    p = head.THROAT + (p - head.THROAT) / head.LARGE
    face, m = raster(ob, size, {"q": head.out_of(p), "flat": np.concatenate(t.flat)})
    on = face >= 0
    pick = lambda values: np.where(on, np.array(values)[np.maximum(face, 0)], 0)
    piece, bare = pick(t.piece), pick([z == "skin" for z in t.zones]).astype(bool)
    of = lambda name: piece == Thing.pieces.index(name)
    ao = shade([ob], out, size, reach=0.06)
    q, flat = m["q"], m["flat"]
    x, y, z = q[..., 0], q[..., 1], q[..., 2]
    ax = np.abs(x)
    c = np.ones((size, size, 3)) * color(TONE)
    mix = lambda c, k, what: c * (1 - np.asarray(k)[..., None]) + np.asarray(what) * np.asarray(k)[..., None]
    front = ease(0.0, 0.05, y) * of("face")
    c = mix(c, 0.42 * front * np.exp(-(((ax - 0.068) / 0.030) ** 2 + ((z + 0.044) / 0.022) ** 2)), color(BLUSH))
    c = mix(c, 0.38 * front * np.exp(-((x / 0.026) ** 2 + ((z + 0.030) / 0.018) ** 2)) * ease(0.118, 0.135, y), color(BLUSH))
    # Around the eye a little darker, so that the white stands out. Freckles over the nose.
    ring = np.hypot((ax - head.EYE[0]) / head.BALL[0], (z - head.EYE[2]) / head.BALL[2])
    c = mix(c, 0.30 * front * bump(ring, 1.0, 0.16), color("#a8583f"))
    for fx, fz, r in ((0.050, -0.050, 0.0021), (0.062, -0.056, 0.0018), (0.072, -0.049, 0.0022), (0.057, -0.064, 0.0016), (0.083, -0.055, 0.0017), (-0.053, -0.053, 0.0020), (-0.066, -0.050, 0.0021), (-0.076, -0.057, 0.0017), (-0.062, -0.062, 0.0018)):
        c = mix(c, 0.38 * front * ease(1.25, 0.75, np.hypot(x - fx, z - fz) / r), color("#a8583f"))
    # A shade under the lip and a dimple at each corner of the mouth.
    k = (x - 0.004) / 0.042
    low = head.grin(k)[2]
    c = mix(c, 0.35 * front * bump(z - (low - 0.0075), 0, 0.004) * np.clip(1 - k**2, 0, 1), color("#b96352"))
    for side, deep in ((1, 0.65), (-1, 0.5)):
        c = mix(c, deep * front * bump(np.hypot((x - 0.004 - side * 0.0490) / 0.0032, (z + 0.0665 - side * 0.0022) / 0.0080), 0, 0.75), color("#a3543f"))
    # The lid's edge is drawn like ink.
    lid = of("lid")
    c = np.where(lid[..., None], mix(c * 0.97, ease(0.0125, 0.0105, flat[..., 1]), color("#2a1710")), c)

    # The mouth: a dark line around, two rows of teeth, one gone.
    _, top, low = head.grin(np.clip(k, -1, 1))
    inside = ease(0.0002, 0.0016, np.minimum(top - z, z - low)) * (np.abs(k) < 1)
    tooth = k * 0.042 / 0.0132
    which = np.floor(tooth)
    gap = ease(0.5, 0.455, np.abs(tooth - which - 0.5))
    upper = inside * gap * (which != -1) * ease(-0.0114, -0.0102, z - top)
    lower = inside * gap * ease(-0.0128, -0.0138, z - top)
    teeth = mix(mix(np.ones_like(c) * color("#3a1210"), upper, color("#fbf7ee")), 0.9 * lower, color("#eadfce"))
    c = np.where(of("mouth")[..., None], teeth, c)

    # Eyes: white, a warm iris with a dark edge, a wide pupil, two lights. Both look a little inward.
    s = np.sign(x)
    ex, ez = (x - s * (head.EYE[0] - 0.0025)) * s, z - head.EYE[2] + 0.002
    r = np.hypot(ex, ez)
    eye = of("eye")
    e = np.ones_like(c) * color("#fdfdfb")
    e = mix(e, 0.30 * ease(0.010, 0.040, z - head.EYE[2]), color("#8f9db0"))
    e = mix(e, ease(0.0232, 0.0224, r), color("#3b2112"))
    glow = color(IRIS) * (0.80 + 0.55 * ease(0.006, -0.020, ez))[..., None]
    e = np.where((r < 0.0210)[..., None], mix(e, ease(0.0204, 0.0196, r), glow), e)
    e = mix(e, ease(0.0124, 0.0116, r), color("#120b08"))
    lx, lz = x - s * head.EYE[0], z - head.EYE[2]
    e = mix(e, ease(0.0068, 0.0060, np.hypot(lx - 0.0070, lz - 0.0085)), color("#ffffff"))
    e = mix(e, 0.85 * ease(0.0034, 0.0027, np.hypot(lx + 0.0085, lz + 0.0100)), color("#ffffff"))
    c = np.where(eye[..., None], np.clip(e, 0, 1), c)
    strand = 0.5 + 0.5 * np.cos(flat[..., 0] / 0.031 * 2 * np.pi + 1.2 * np.sin(flat[..., 1] / 0.03))
    locks = color(HAIR) * (0.86 + 0.26 * strand + 0.30 * bump(flat[..., 1], 0.085, 0.022))[..., None]
    c = np.where(of("hair")[..., None], np.clip(locks, 0, 1), c)
    c = np.where((of("face") & ~bare)[..., None], color(HAIR) * 0.9, c)
    c = np.where(of("brow")[..., None], color(HAIR) * 0.8, c)
    soft = np.where(eye | of("mouth"), 1, 1 - 0.42 * (1 - ao))
    c = c * np.stack([soft**0.75, soft, soft**1.08], -1)
    c = np.where((bare | ~on)[..., None], np.clip(c / color(TONE) * 0.95, 0, 1), c)
    c = np.where(on[..., None], c, 0.95)
    write(out + "_color.png", c)
    write(out + "_normal.png", normals(of("hair") * 0.0030 * strand, texel_of(face, flat, size)))
    rough = np.where(eye, 0.12, np.where(of("mouth"), 0.25, np.where(bare, 0.50, 0.62)))
    write(out + "_orm.png", np.stack([ao, rough, 0 * rough], -1))


def creases(p, arm):
    """The sweater's finer folds, in meters, from where on the body a point lies."""
    t, run, past = sweater.fields(p)
    ahead = (p - sweater.MID) @ sweater.OUT
    x = np.abs(p[:, 0])
    s, e, w = J["leftUpperArm"], J["leftLowerArm"], J["leftHand"]
    q = p * np.where(p[:, :1] < 0, [-1, 1, 1], [1, 1, 1])
    into = unit(unit(s - e) + unit(w - e))
    side = np.cross(unit(e - s), unit(w - e))
    inner, across = (q - e) @ into, (q - e) @ unit(side)
    ridge = lambda d, width: np.exp(-np.abs(d / width) ** 1.6)
    h = np.zeros(len(p))
    # Round the elbow: short sharp folds that run out toward the outside.
    fade = arm * ease(-0.055, 0.035, inner)
    for at, lean, high, wide in ((-0.135, 0.35, 0.0035, 0.010), (-0.075, 0.22, 0.0050, 0.011), (-0.028, 0.10, 0.0050, 0.010), (0.030, -0.12, 0.0055, 0.011), (0.078, -0.25, 0.0050, 0.011), (0.128, -0.30, 0.0035, 0.010)):
        h += fade * high * ridge(past - at - lean * np.abs(across), wide)
    # Down from the shoulder's point, front and back.
    for lean, off, high in ((0.55, 0.06, 0.0038), (-0.50, 0.10, 0.0034)):
        h += arm * high * ridge(across - lean * (run - off) - 0.01, 0.012) * ease(0.02, 0.07, run) * ease(0.24, 0.17, run)
    # Above the cuff the sleeve lies in soft rings.
    h += arm * 0.0035 * ridge(run - 0.468 + 0.03 * np.sin(across / 0.04), 0.009) * ease(-0.12, 0.02, inner)
    body = 1 - arm
    front, back = ease(-0.02, 0.10, ahead) * body, ease(0.02, -0.10, ahead) * body
    flank = ease(0.12, 0.2, x)
    for at, lean, high in ((0.330, -0.55, 0.0045), (0.270, -0.35, 0.0050), (0.215, -0.15, 0.0045)):
        h += body * flank * high * ridge(t - at - lean * (0.23 - x) + 0.25 * np.abs(ahead), 0.012)
    # On the back two long folds hang from the shoulder blades to the hem, and leave the number's place even.
    h += back * 0.0040 * ridge(x - 0.205 - 0.12 * (0.30 - t), 0.013) * ease(0.36, 0.26, t) * ease(-0.12, -0.02, t)
    h += back * 0.0035 * ridge(x - 0.150 - 0.30 * (0.02 - t), 0.013) * ease(0.06, -0.02, t)
    h += front * 0.0035 * ridge(x - 0.115 - 0.45 * (0.32 - t), 0.012) * ease(0.40, 0.32, t) * ease(0.17, 0.24, t)
    return 1.7 * h


def cloth(ob, about, out, size=1024):
    """The sweater. about: for each point of the mesh how much it is sleeve, and its ribs."""
    p, nor, i = corners(ob)
    face, m = raster(ob, size, {"p": p, "arm": about["arm"][i][:, None], "rib": about["rib"][i][:, None]})
    on = face >= 0
    ao = shade([ob], out, size, reach=0.2)
    d = np.linalg.norm(np.roll(m["p"], -1, 1) - m["p"], axis=-1)
    ok = on & np.roll(on, -1, 1) & (d < 0.01)
    texel = float(np.median(d[ok]))
    high = np.zeros((size, size))
    high[on] = creases(m["p"][on], m["arm"][on][:, 0])
    # Ribs across the bands, and a seam above each.
    over = m["rib"][..., 0]
    along = np.arange(size)[None] / size * 72
    banded = ease(0.5, 0.6, over)
    folds_ = high.copy()
    high += banded * 0.0011 * np.cos(along * 2 * np.pi) - 0.0018 * bump(over, 0.42, 0.10)
    soft = blur(folds_, 6)
    tone = (1 - 0.40 * (1 - ao)) * (1 + np.clip((folds_ - soft) * 18, -0.06, 0.04)) * (1 - 0.10 * bump(over, 0.42, 0.10))
    write(out + "_color.png", np.where(on, np.clip(tone, 0, 1), 1)[..., None] * np.ones(3))
    write(out + "_normal.png", normals(high, texel))
    write(out + "_orm.png", np.stack([ao, 0 * ao + 0.86, 0 * ao], -1))
