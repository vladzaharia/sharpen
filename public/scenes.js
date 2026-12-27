/* Error pages: one small clock and eleven machines. No library, no inline code, nothing fetched.
   Every scene is a function of time: f(t) puts each named group of the drawing where it belongs at t milliseconds.
   So a scene can be held, hurried, shown as a still or stepped by a test. */
(() => {
"use strict";
const NS = "http://www.w3.org/2000/svg", { sin, cos, abs, min, max, PI, exp, floor, ceil } = Math;
const still = matchMedia("(prefers-reduced-motion: reduce)");
const byHand = /[?&]hand\b/.test(location.search); // the strips step it themselves

/* ---------- easing and keys ---------- */
const lin = (p) => p, inn = (p) => p * p, out = (p) => 1 - (1 - p) ** 3, io = (p) => (p < .5 ? 4 * p ** 3 : 1 - (2 - 2 * p) ** 3 / 2);
const back = (p) => 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2;
const spring = (p) => 1 - cos(p * PI * 5) * exp(-5.5 * p) * (1 - p);
const drop = (p) => { const a = 7.5625; if (p < 1 / 2.75) return a * p * p; if (p < 2 / 2.75) return a * (p -= 1.5 / 2.75) * p + .75; if (p < 2.5 / 2.75) return a * (p -= 2.25 / 2.75) * p + .9375; return a * (p -= 2.625 / 2.75) * p + .984375; };
/* kf(t, from, [until, to, ease], …) */
const kf = (t, v, ...keys) => { let a = 0; for (const [b, to, e = io] of keys) { if (t <= b) return t <= a ? v : v + (to - v) * e((t - a) / (b - a)); a = b; v = to; } return v; };
const shake = (t, a, d, amp, hz) => (t < a || t > a + d ? 0 : amp * sin((t - a) / 1000 * hz * 2 * PI) * (1 - (t - a) / d));
const seed = (i, k = 1) => { const v = sin(i * 127.1 + k * 311.7) * 43758.5453; return v - floor(v); };

/* ---------- the machines ----------
   What each needs: least width, height under the headline, and where in a wider room it stands (0 left, 1 right).
   In a scene x 0 to 390 is its own ground, s.L and s.R are the page's edges, s.T the foot of the headline, s.Top the top of the page. */
const ROOM = { missing: [390, 290, .06], broke: [330, 372, .5], down: [390, 262, .44], limited: [330, 268, .3], update: [1, 1, 0], offline: [390, 262, .5], denied: [390, 262, .6], label: [350, 235, .5], again: [390, 262, .5], link: [390, 200, .5], expired: [390, 272, .46], old: [340, 262, .5], unread: [372, 258, .5] };
const SCENES = {
  /* The puck always finds another way past. */
  missing(s) {
    let shots = 0, at = null;
    const N = max(0, s.R - 390 - min(60, (s.R - 390) * .1)), F = N * .42, R = s.R - N, P = (p) => s.put("puck", { ...p, x: p.x + N }); /* the net stands at the far end */
    s.shift(["net", "board", "ping"], N);
    const ends = {
      post: { d: 1950, f(u) {
        const x = kf(u, 124, [110, 196, lin], [520, 146, lin]), up = kf(u, -10, [110, -50, lin], [300, -96, out], [520, -14.5, inn]);
        const r = kf(u, 0, [110, -20, lin], [520, -450, lin]) + (u > 520 && u < 1560 ? 15 * sin((u - 520) / 118) * min(1, (u - 420) / 600) : 0);
        P(u < 1560 ? { x, y: up, r } : { x: kf(u, 146, [1560, 146], [1740, 156, inn]), y: kf(u, -14.5, [1560, -14.5], [1740, 0, drop]), r: kf(u, -450, [1560, -462], [1740, -360, inn]) });
        s.put("net", { k: shake(u, 110, 700, 7, 9) }); s.put("ping", { x: 200, y: -50, o: u > 110 && u < 260 ? 1 : 0, s: kf(u, .6, [110, .6], [260, 1.3, out]) });
        if (u > 110) s.once("ping", () => s.jolt(.5));
      }, rest: { x: 156, y: 0, r: 0 } },
      bar: { d: 2250, f(u) {
        P({ x: kf(u, 124, [140, 200, lin], [1100, 226, lin], [1420, 236, lin], [1640, 246, lin]), y: kf(u, -10, [140, -152, lin], [470, s.T - 50, out], [1080, s.T - 50], [1400, -134, inn], [1520, -164, out], [1640, -133, inn]), r: kf(u, 0, [1400, 720, lin], [1640, 730]) + shake(u, 1640, 500, 9, 6) });
        s.put("net", { k: shake(u, 140, 500, 5, 9) + kf(u, 0, [560, 0], [800, -5], [1300, -5], [1420, 0, inn]), sy: 1 - shake(u, 1400, 600, .13, 4.2) });
        s.put("ping", { x: 200, y: -146, o: u > 140 && u < 290 ? 1 : 0, s: kf(u, .6, [140, .6], [290, 1.3, out]) });
        if (u > 440) s.once("up", () => s.jolt(1));
      }, rest: { x: 246, y: -133, r: 10 } },
      dodge: { d: 2300, f(u) {
        const far = R + 50, peek = R - 14;
        P({ x: kf(u, 124, [420, far, lin], [1250, far], [1800, peek, out]), y: 0, r: u < 420 ? 0 : kf(u, 0, [1800, 0], [1900, -7], [2100, 0]) });
        const y = kf(u, 0, [40, 0], [190, -76, out], [330, -80], [470, 0, inn]);
        s.put("net", { y, r: kf(u, 0, [40, 0], [190, -9, out], [330, 6], [470, 0, inn]), sy: (u < 60 ? 1 - .1 * sin(u / 60 * PI) : 1) - shake(u, 470, 600, .16, 4), k: shake(u, 1850, 380, 3, 6) });
        s.put("board", { r: shake(u, 480, 500, 2, 7) });
      }, get rest() { return { x: R - 14, y: 0, r: 0 }; } },
      shy: { d: 3000, f(u) {
        P({ x: kf(u, 124, [800, 188, out], [1700, 191], [2700, 130, io]) + (u > 850 && u < 1650 ? 1.8 * sin(u / 22) : 0), y: 0, r: kf(u, 0, [900, 0], [1100, 6], [1500, 6], [1700, 0], [2000, -4], [2700, 0]) });
        s.put("net", { r: kf(u, 0, [700, 0], [1150, -7], [1750, -7], [2300, 0, spring]), sy: kf(u, 1, [1750, 1], [2050, .9], [2700, 1, spring]) });
      }, rest: { x: 130, y: 0, r: 0 } },
      glass: { d: 2300, f(u) {
        P(u < 900 ? { x: kf(u, 124, [380, R + 60, lin]), y: kf(u, -10, [380, -300, lin]), r: u * 1.6 } : { x: kf(u, s.L - 40 - N, [900, s.L - 40 - N], [1560, 8 - N, out]), y: 0, r: 0 });
        s.put("stick", { r: shake(u, 1420, 800, 15, 2.4), y: -abs(shake(u, 1420, 400, 14, 2.5)) });
        s.put("net", { r: kf(u, 0, [120, 0], [420, 7, out], [1000, 0, spring]) });
      }, rest: { x: 8 - N, y: 0, r: 0 } },
    };
    const order = ["post", "dodge", "bar", "glass", "shy"]; let n = 0;
    const shot = () => {
      const end = ends[order[n++ % order.length]], was = at, away = was && (was.x < 60 ? s.L - 60 : s.R + 60);
      return { d: 640 + F + end.d, f(t) {
        s.put("old", was ? { x: kf(t, was.x, [360, away, inn]), y: kf(t, was.y, [120, was.y - 10, out], [360, 0, inn]), r: was.r + kf(t, 0, [360, was.y ? 200 : 0, inn]), o: t < 360 ? 1 : 0 } : { o: 0 });
        const u = t - 640 - F, v = t - 640;
        if (u < 0) s.put("puck", v < 0 ? { x: kf(t, s.L - 40, [400, 124, out]), y: 0, r: 0 } : { x: 124 + N * v / F, y: -10 * v / F, r: 0 });
        s.put("stick", { r: kf(t, 0, [120, 0], [430, 38, out], [560, 41], [655, -20, inn], [1250, 0, spring]) });
        s.put("ping", { o: 0 }); if (u < 0) { s.put("net", { r: kf(t, 0, [420, 0], [600, 3]) }); s.put("board", {}); }
        if (v >= 0) s.once("shot", () => { s.say("shots", ++shots); s.label(`Shoot again. ${shots} ${shots === 1 ? "shot" : "shots"}, no goals`); }); if (u >= 0) end.f(u);
        s.put("tick", { sy: kf(v, 1, [0, 1], [70, 1.5, out], [420, 1, spring]) });
      }, end() { at = { ...end.rest, x: end.rest.x + N }; } };
    };
    s.say("shots", 0);
    return { still: () => { n = 2; return [shot(), 2880 + F]; }, arrive: shot, press: shot };
  },

  /* It breaks, it gets tape, it shoots, it breaks. */
  broke(s) {
    const H = [150, -350], J = [196, -150], bits = s.pool("bits", 7, "path", "s", (i) => ({ d: `M0 0l${8 + 10 * seed(i)} ${3 + 3 * seed(i, 2)} -${5 + 5 * seed(i, 3)} 5z` }));
    const held = (deg) => { const a = deg * PI / 180, x = J[0] - H[0], y = J[1] - H[1]; return { x: x * cos(a) - y * sin(a) - x, y: x * sin(a) + y * cos(a) - y, r: deg }; };
    const wraps = ["t0", "t1", "t2", "t3", "t4", "t5", "lines"], DOWN = { x: -58 - min(260, max(0, -s.L - 60) * .6), y: 140, r: -437 }; /* in a wide room the blade flies further */
    let first = true;
    const snap = () => { const enter = first; first = false; return { d: 3000, f(t) {
      const u = t - 700, q = kf(t, 0, [80, 0], [470, 33, out], [590, 36], [700, -4, inn]);
      const start = held(-4); s.put("whole", { o: enter && u < 0 ? 1 : 0 });
      if (u < 0) { s.put("up", { r: q }); s.put("low", held(q)); s.put("tape", held(q)); if (enter) for (const w of wraps) s.put(w, { o: 0 }); }
      else {
        s.once("snap", () => s.jolt(1.3));
        s.put("up", { r: -4 * exp(-u / 400) - 46 * exp(-u / 520) * sin(u / 175) });
        s.put("low", { x: kf(u, start.x, [760, DOWN.x, lin]), y: kf(u, start.y, [340, -120, out], [760, DOWN.y, inn], [880, DOWN.y - 20, out], [1000, DOWN.y, inn]), r: kf(u, -4, [760, DOWN.r - 8, lin], [880, DOWN.r + 7], [1000, DOWN.r]) });
        s.put("tape", { ...start, x: start.x + u * .16, y: start.y + u * u * .0007, r: u * .5 }); for (const w of wraps) s.put(w, { o: enter || u > 700 ? 0 : 1 });
      }
      bits.forEach((b, i) => s.move(b, { x: 200 + (seed(i, 5) - .35) * u * .42, y: -150 - seed(i, 6) * u * .42 + u * u * .00072, r: u * (seed(i, 7) - .5) * 2, o: u > 0 && u < 900 ? 1 : 0 }));
      s.put("puck", { x: enter ? kf(t, s.L - 40, [430, 330, out], [700, 330], [1500, 350, out], [2300, 350], [2700, 344]) : kf(t, 330, [700, 330], [1500, 350, out], [2300, 350], [2700, 344]), y: 0, r: kf(t, 0, [1550, 0], [1800, 9], [1950, 9], [2200, 0, drop]) });
      s.put("roll", { o: 0 }); s.put("pull", { o: 0 });
    }, end() { broken = true; } }; };
    let broken = false;
    const mend = () => ({ d: 3700, f(t) {
      const a = kf(t, 0, [380, 0], [560, 0], [1500, 6 * PI, lin]), on = t > 540 && t < 1500, turn = [196 + 50 * cos(a), -152 + 12 * sin(a) + kf(t, -20, [560, -20], [1500, 22, lin])];
      const q = kf(t, 0, [1560, 0], [1980, 34, out], [2120, 37], [2230, -28, inn], [3000, 0, spring]), rattle = on ? 1.6 * sin(t / 26) : 0;
      s.put("whole", { o: 0 }); s.put("up", { r: q + rattle * .3 });
      if (t < 420) s.put("low", { x: kf(t, DOWN.x, [420, 0, io]), y: kf(t, DOWN.y, [240, -40, out], [420, 0, inn]), r: kf(t, DOWN.r, [420, -360, io]) });
      else s.put("low", held(q + rattle * .3));
      s.put("tape", held(q)); wraps.forEach((w, i) => s.put(w, { o: t > 640 + i * 135 ? 1 : 0 }));
      s.order("roll", sin(a) < 0 && on ? "up" : null);
      s.put("roll", t < 560 ? { x: kf(t, s.R + 50, [200, s.R + 50], [560, turn[0], out]), y: kf(t, -60, [560, turn[1], io]), r: -t, o: 1 } : on ? { x: turn[0], y: turn[1], s: 1 + .16 * sin(a), r: -t, o: 1 } : { x: kf(t, 246, [1500, 246], [2050, s.R + 60, inn]), y: kf(t, -130, [1500, -130], [1800, -24, drop]), r: t * .8, o: t < 2060 ? 1 : 0 });
      s.line("pull", `M196 ${turn[1]}L${turn[0]} ${turn[1]}`); s.put("pull", { o: on ? 1 : 0 });
      s.put("puck", { x: kf(t, 344, [2200, 330], [2330, s.R + 90, lin], [2800, s.R + 90], [3500, 330, out]), y: 0, r: kf(t, 0, [3500, 0]) });
      bits.forEach((b) => s.move(b, { o: 0 })); if (t > 2215) s.once("hit", () => s.jolt(.4));
    }, end() { broken = false; } });
    return { still: () => [snap(), 1240], arrive: snap, press: () => (broken ? mend() : snap()), name: () => (broken ? "Tape the stick" : "Shoot") };
  },

  /* The ice climbs. Without its engine it rolls back down. */
  down(s) {
    const REST = 146, puffs = s.pool("puffs", 14, "circle", "puff", () => ({ r: 10 }));
    let x0 = REST, wet = -400;
    const pose = (x, p = {}) => {
      s.put("zam", { x, y: p.y || 0, r: p.r || 0 }); s.put("body", { y: p.by || 0, r: p.br || 0 }); s.put("hood", { r: p.hood || 0, y: p.hy || 0 }); s.put("lamp", { o: p.lamp ?? 1 });
      for (const w of ["w1", "w2"]) s.put(w, { r: x / 25 * 180 / PI }); s.put("wheel", { r: p.steer || 0 }); s.put("sled", { r: p.sled || 0 });
      wet = max(wet, x - 122); s.line("wet", `M${s.L - 20} 0H${wet}V6H${s.L - 20}z`); s.line("wet2", `M${s.L - 20} 1.500H${wet - 30}V3.500H${s.L - 20}z`); x0 = x;
    };
    /* [when, x, size, light?] */
    const smoke = (t, list) => puffs.forEach((c, i) => { const p = list[i], u = p ? (t - p[0]) / 1100 : -1; c.setAttribute("class", p && p[3] ? "steam" : "puff"); s.move(c, u < 0 || u > 1 ? { o: 0 } : { x: p[1] - 46 * u - 20 * seed(i), y: (p[4] || -154) - 30 * out(u), s: p[2] * (.5 + 1.1 * out(u)), o: 1 - inn(u) }); });
    const chug = (t) => -abs(sin(t / 75)) * 3;
    const arrive = () => { wet = -400; return { d: 4950, f(t) {
      const go = t < 2050, x = kf(t, s.L - 150, [2050, 214, (p) => 1 - (1 - p) ** 1.7], [2150, 226, out], [2350, 220], [2450, 236, out], [2750, 234], [4000, REST + 6, (p) => p ** 2.2], [4350, REST, spring]);
      pose(x, { by: go ? chug(t) : 0, br: shake(t, 2050, 330, -7, 3) + shake(t, 2370, 330, -9, 3) + kf(t, 0, [3930, 0], [4050, -5, out], [4650, 0, spring]), hood: kf(t, 0, [2640, 0], [2740, -34, out], [3100, -17, spring], [4000, -17], [4110, -34], [4400, -17, drop]), lamp: t > 2380 && t < 4350 ? (floor(t / 240) % 2 ? .25 : 1) : t >= 4350 ? .25 : 1, steer: kf(t, 0, [2750, 0], [3950, -160], [4250, 0]), sled: shake(t, 3970, 500, 7, 4) });
      const px = (at) => kf(at, s.L - 150, [2050, 214, (p) => 1 - (1 - p) ** 1.7]) + 107;
      smoke(t, [[300, px(300), 1], [650, px(650), 1], [1000, px(1000), 1.1], [1350, px(1350), 1.1], [1700, px(1700), 1.2], [2080, 330, 2.4], [2120, 316, 1.7], [2400, 340, 2.8], [2440, 322, 2], [2720, 250, 1.6, 1, -150], [2840, 270, 2, 1, -150], [3000, 230, 1.5, 1, -150], [3400, 200, 1.4, 1, -150]]);
      if (t > 2400) s.once("cough", () => s.jolt(.4)); s.put("nut", { o: 0 });
    } }; };
    const tryIt = () => ({ d: 4200, f(t) {
      const crank = t < 900; pose(kf(t, REST, [900, REST], [2050, REST + 74, out], [2300, REST + 78], [3350, REST - 5, (p) => p ** 2.2], [3650, REST, spring]), { br: crank ? 1.5 * sin(t / 20) * (floor(t / 300) % 2 ? .2 : 1) : shake(t, 2050, 330, -7, 3) + kf(t, 0, [3300, 0], [3400, -4, out], [3900, 0, spring]), by: t > 900 && t < 2050 ? chug(t) : 0, lamp: t > 900 && t < 2100 ? 1 : floor(t / 280) % 2 ? .25 : .7 - (t > 3600 ? .45 : 0), steer: kf(t, 0, [2300, 0], [3300, -120], [3600, 0]) });
      smoke(t, [[80, REST + 107, .7], [680, REST + 107, .8], [980, 250, 1.3], [1350, 285, 1.3], [1720, 300, 1.4], [2070, 306, 2.4], [2110, 296, 1.8]]); s.put("nut", { o: 0 });
    } });
    const backfire = () => ({ d: 4600, f(t) {
      const low = max(s.L + 40, -30);
      pose(kf(t, REST, [90, REST - 8], [520, 250, out], [800, 254], [2150, low, (p) => p ** 2.1], [2350, low + 4], [2650, low + 4], [4200, REST, io]), { y: kf(t, 0, [90, 0], [230, -34, out], [400, 0, inn], [470, -8, out], [540, 0, inn]), r: kf(t, 0, [90, 2], [230, -9, out], [400, 3], [560, 0]), br: kf(t, 0, [2120, 0], [2220, -6, out], [2600, 0, spring]), by: t > 2650 && t < 4200 ? chug(t) * .5 : 0, lamp: t > 2650 && t < 4200 ? 1 : .25, steer: kf(t, 0, [800, 0], [2100, -300], [4200, 0]), hood: shake(t, 90, 700, -30, 2) });
      smoke(t, [[90, 240, 3.2], [110, 220, 2.6], [150, 255, 2.4], [130, 200, 2], [2700, 90, .8], [3150, 140, .8], [3600, 200, .8]]); if (t > 90) s.once("bang", () => s.jolt(1)); s.put("nut", { o: 0 });
    } });
    const popped = () => ({ d: 2700, f(t) {
      pose(REST, { hood: kf(t, 0, [110, -112, out], [420, -92, spring], [1180, -92], [1300, 0, inn]) - max(0, shake(t, 1300, 500, 20, 2.5)), br: shake(t, 60, 400, 4, 6), y: 0, by: kf(t, 0, [1300, 0], [1360, 7, out], [1900, 0, spring]), lamp: floor(t / 300) % 2 ? .25 : .9 });
      s.put("nut", { x: kf(t, 170, [1180, 214, lin], [1500, 262, lin], [2300, s.L - 40, lin]), y: kf(t, -150, [90, -150], [560, s.T + 20, out], [1200, -172, inn], [1370, -205, out], [1680, -11, inn], [1800, -34, out], [1920, -11, inn]), r: t * -1.1, o: t > 90 && t < 2300 ? 1 : 0 });
      smoke(t, [[120, 190, 2, 1, -150], [260, 220, 1.7, 1, -150], [460, 180, 1.8, 1, -150], [700, 210, 1.5, 1, -150]]); if (t > 540) s.once("hit", () => s.jolt(.9));
    } });
    const hiccups = () => ({ d: 3300, f(t) {
      const hop = (a) => kf(t, 0, [a, 0], [a + 110, -20, out], [a + 230, 0, inn]);
      pose(kf(t, REST, [100, REST], [330, REST + 26, out], [600, REST + 26], [830, REST + 52, out], [1100, REST + 52], [1330, REST + 82, out], [1700, REST + 84], [2700, REST - 5, (p) => p ** 2.2], [2950, REST, spring]), { y: hop(100) + hop(600) + hop(1100), r: hop(100) / 4 + hop(600) / 3 + hop(1100) / 2.4, br: kf(t, 0, [2650, 0], [2750, -5, out], [3200, 0, spring]), lamp: (t > 100 && t < 330) || (t > 600 && t < 830) || (t > 1100 && t < 1500) ? 1 : .25 });
      smoke(t, [[110, 240, 1.3], [610, 266, 1.6], [1110, 292, 2.2], [1150, 280, 1.6]]); s.put("nut", { o: 0 });
    } });
    const kicks = [backfire, popped, hiccups, tryIt]; let n = 0;
    return { still: () => [arrive(), 2900], arrive, press: () => kicks[n++ % 4]() };
  },

  /* A fresh sheet: the machine from above, up and down the page, and the old page is gone behind it. */
  update(s) {
    const svg = s.svg, w = s.field.offsetWidth, h = s.field.offsetHeight, small = s.root.dataset.form, spot = small ? { x: w / 2, y: h / 2, s: .5 } : s.low ? { x: w * .76, y: h * .47, s: h / 440 } : w > h * 1.1 ? { x: w * .7, y: h * .72, s: h / 700 } : { x: w * .5, y: h * .73, s: min(w / 420, h / 720) }, rows = w > h * 1.1 || small ? 2 : 3, row = h / rows, size = row / 184, far = 122 * size;
    const old = s.part("old"); old.replaceChildren();
    const add = (d, stroke, width, o = 1) => { const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); p.setAttribute("fill", "none"); p.setAttribute("stroke", stroke); p.setAttribute("stroke-width", width); p.setAttribute("stroke-linecap", "round"); p.setAttribute("opacity", o); old.append(p); };
    for (let i = 0; i < (small ? 12 : 34); i++) { const x = seed(i) * w, y = seed(i, 2) * h, a = (seed(i, 3) - .5) * 300, b = 60 + 200 * seed(i, 4); add(`M${x} ${y}q${a} ${b * .3} ${a * 1.4} ${b}`, i % 3 ? "#8fa2ad" : "#f3f7f8", 2 + 4 * seed(i, 5), .8); }
    for (let i = 0; i < 9; i++) add(`M${seed(i, 7) * w} ${seed(i, 8) * h}l${10 + 26 * seed(i, 9)} ${-8 * seed(i, 6)}`, "#3d4a52", 6, .7);
    let d = `M${-far} ${row / 2}`; for (let i = 0; i < rows; i++) { const right = i % 2 === 0; d += `H${right ? w + far : -far}`; if (i < rows - 1) d += `a${row / 2} ${row / 2} 0 0 ${right ? 1 : 0} 0 ${row}`; }
    const clean = s.lines.clean, gloss = s.lines.gloss;
    for (const p of [clean, gloss]) p.setAttribute("d", d);
    const len = clean.getTotalLength();
    clean.setAttribute("stroke", "var(--field)"); clean.style.stroke = "var(--field)"; clean.setAttribute("stroke-width", row + 4); clean.setAttribute("stroke-dasharray", `${len} ${len}`);
    gloss.setAttribute("stroke", "#fff"); gloss.setAttribute("stroke-width", row * .86); gloss.setAttribute("opacity", ".42");
    const over = s.field.querySelector(".er__over") || s.field.appendChild(document.createElementNS(NS, "svg")); over.setAttribute("class", "er__over"); over.setAttribute("aria-hidden", "true"); over.append(s.part("top"), s.part("glint"));
    /* it hurries through the turns nobody sees */
    const way = w + 2 * far, turn = len > 0 ? PI * row / 2 : 0, legs = []; let at = 0, sum = 0; for (let i = 0; i < rows * 2 - 1; i++) { const l = i % 2 ? turn : way, c = i % 2 ? turn * .3 : way; legs.push([sum, c, at, l]); sum += c; at += l; }
    const where = (q) => { const v = q * sum, g = legs.findLast((x) => v >= x[0]) || legs[0]; return min(len, g[2] + g[3] * min(1, (v - g[0]) / g[1])); };
    const run = () => ({ d: 3000, f(t) {
      const p = where(min(1, t / 2450)), rear = max(0, p - 96 * size), tail = min(rear, 210 * size);
      clean.setAttribute("stroke-dashoffset", len - rear); gloss.setAttribute("stroke-dasharray", `${tail} ${len * 2}`); gloss.setAttribute("stroke-dashoffset", -(rear - tail)); gloss.setAttribute("opacity", kf(t, .42, [2400, .42], [2850, 0]));
      const a = clean.getPointAtLength(p), b = clean.getPointAtLength(max(0, p - 30 * size)), r = Math.atan2(a.y - b.y, a.x - b.x) * 180 / PI;
      s.put("top", { x: a.x, y: a.y + 2 * sin(t / 38), r: p < 1 ? 0 : r, s: size * .94, o: t < 2460 ? 1 : 0 });
      s.put("snow", { x: 1.5 * sin(t / 45), y: 1.5 * cos(t / 52) }); s.put("steer", { r: r });
      s.put("spot", { x: spot.x, y: spot.y, s: spot.s * kf(t, .7, [2380, .7], [2640, 1, back]), o: kf(t, 0, [2380, 0], [2560, 1]) });
      s.put("first", { x: spot.x, y: spot.y, s: spot.s * kf(t, 2.6, [2520, 2.6], [2780, 1, inn], [2850, 1.16, out], [2940, 1, inn]), r: kf(t, -150, [2520, -150], [2980, 20, out]), o: kf(t, 0, [2500, 0], [2580, 1]) }); if (t > 2780) s.once("drop", () => s.jolt(.6));
    } });
    return { still: () => [run(), rows === 3 ? 1560 : 1300], arrive: run, press: run, svg };
  },

  /* One letter is always wrong. */
  offline(s) {
    const GLYPH = { S: "afgcd", I: "bc", G: "afedc", N: "ceg", A: "abcefg", L: "fed", E: "afged", H: "bcefg", P: "abefg", J: "bcd", U: "bcdef", F: "aefg", "-": "g", " ": "", 8: "abcdefg", C: "afed" };
    const SEG = { a: "M8 0H36L42 6 34 11H11L3 5z", b: "M43 8V33L38 38 33 33V13z", c: "M38 41L43 46V71L33 66V46z", d: "M11 68H34L42 73 36 79H8L3 74z", e: "M6 41L11 46V66L1 71V46z", f: "M1 8L11 13V33L6 38 1 33z", g: "M10 34.500H34L39 39.500 34 44.500H10L5 39.500z" };
    const word = "SIGNAL", cells = [...word].map((_, i) => { const g = document.createElementNS(NS, "g"); g.setAttribute("transform", `translate(${39 + i * 53.500} -196)`); const m = {}; for (const k in SEG) { m[k] = document.createElementNS(NS, "path"); m[k].setAttribute("d", SEG[k]); m[k].setAttribute("class", "seg"); g.append(m[k]); } return { g, m }; });
    s.part("word").replaceChildren(...cells.map((c) => c.g));
    const show = (text) => cells.forEach((c, i) => { const on = GLYPH[text[i]] || ""; for (const k in c.m) c.m[k].setAttribute("class", on.includes(k) ? "seg on" : "seg"); });
    const bulbs = s.pool("fall", 1, "circle", "k", () => ({ r: 8 })), lit = s.pool("bulbs", 12, "circle", "a", (i) => ({ r: 4.500, cx: 40 + i * 28.200, cy: -226 }));
    const wrongs = [[3, "H"], [1, "J"], [5, "C"], [0, "E"], [4, "8"], [2, "P"]]; let n = 0, wrong = wrongs[0];
    const withWrong = (ch = wrong[1]) => word.slice(0, wrong[0]) + ch + word.slice(wrong[0] + 1);
    const bulb = (t, x) => { const y = [-50, -8]; s.move(bulbs[0], t < 0 || t > 1900 ? { o: 0 } : { x: kf(t, x, [330, x, lin], [1900, s.L - 30, inn]), y: kf(t, y[0], [330, y[1], inn], [470, -32, out], [610, y[1], inn], [690, -16, out], [770, y[1], inn]), o: 1 }); };
    const lamps = (f) => lit.forEach((c, i) => c.setAttribute("opacity", f(i) ? 1 : .18));
    const swing = (t, a, amp) => (t < a ? 0 : amp * sin((t - a) / 260) * exp(-(t - a) / 900));
    let gone = false;
    const arrive = () => { wrong = wrongs[n = 0]; gone = false; return { d: 4700, f(t) {
      s.put("hang", { y: kf(t, s.Top - 20, [760, 0, inn], [960, -34, out], [1160, 0, inn], [1240, -8, out], [1320, 0, inn]), r: swing(t, 760, 2.1) });
      s.put("box", { r: swing(t, 760, 3) });
      const lettersOn = floor((t - 1300) / 130);
      if (t < 1300) show("      "); else if (t < 2150) show(word.slice(0, max(0, lettersOn)).padEnd(6)); else if (t < 2350) show(withWrong(" ")); else if (t < 2620) show(word); else if (t < 2800) show(withWrong(" ")); else show(withWrong());
      lamps((i) => (t < 1300 ? false : t < 2620 ? i <= (t - 1300) / 70 : i % 4 !== 1)); lamplight(t, (i) => i === 1 || t < outAt(i) || (t > outAt(i) + 160 && t < outAt(i) + 330), 1.2 * exp(-abs(t - 900) / 1200) * (t > 760 ? 1 : 0));
      s.put("wire", { r: swing(t, 760, 16) + shake(t, 2700, 1400, 24, 1.3) }); s.put("dangle", { o: t < 2700 ? 1 : 0 }); bulb(t - 2700, 340); if (t > 770) s.once("land", () => s.jolt(.8));
    }, end() { gone = true; } }; };
    const thump = () => { wrong = wrongs[++n % wrongs.length]; const odd = "EHPJUF8C", x = 60 + wrong[0] * 53; return { d: 3000, f(t) {
      s.put("hang", { y: kf(t, 0, [110, -26, out], [300, 0, inn], [380, -7, out], [460, 0, inn]), r: swing(t, 60, -3) }); s.put("box", { r: swing(t, 60, 5) });
      const beat = floor(t / 170), settled = (t - 900) / 130;
      show(t < 220 ? "      " : [...word].map((c, i) => (i < settled ? (i === wrong[0] ? wrong[1] : c) : odd[floor(seed(i, beat) * odd.length)])).join(""));
      lamps((i) => (t < 220 ? false : t < 1500 ? (i + beat) % 3 === 0 : (i + n) % 4 !== 1)); lamplight(t, (i) => (t > 220 && t < 900 + i * 90) || (t > 1200 && i === n % max(1, lights.length)), 2.4 * exp(-t / 1100)); s.put("wire", { r: swing(t, 60, 30) }); s.put("dangle", { o: gone ? 0 : 1 }); bulb(t - 120, x);
      if (t > 20) s.once("thump", () => s.jolt(.6));
    } }; };
    /* Under a headline the cables are made fast just below it: none runs through the words. */
    const under = !s.quiet && !s.low, rig = (x, from, y = 0) => `M${x} ${from}V${under ? `${+(s.T - y).toFixed(1)}M${x - 11} ${+(s.T - y).toFixed(1)}h22` : -2600}`;
    s.part("hang").querySelector(".cable").setAttribute("d", rig(92, -230) + rig(298, -230));
    /* A wide hall has more to lose than bulbs. */
    const spots = []; s.part("lights").replaceChildren(); for (let i = 0, w = 150; w < min(-s.L + 60, 900) && s.R > 500; w += 250, i++) for (const side of [-1, 1]) spots.push(side < 0 ? 18 - w : 372 + w);
    const lights = spots.map((x, i) => { const g = document.createElementNS(NS, "g"); g.innerHTML = '<path class="cable" d="M0 -20V-2600"/><path class="cone" d="M-34 0H34L128 400H-128z"/><path class="k" d="M-38 0 -18 -34H18L38 0z"/><path class="lens" d="M-30 -2H30L26 8H-26z"/>'; g.dataset.o = "0 -900"; s.part("lights").append(g); const y = -232 + 30 * seed(i, 4); g.querySelector(".cable").setAttribute("d", rig(0, -20, y)); const w = +(34 - .235 * y).toFixed(1); g.querySelector(".cone").setAttribute("d", `M-34 0H34L${w} ${-y}H-${w}z`); /* the light ends at the ice */ return { g, x, y }; });
    const lamplight = (t, on, amp = 0) => lights.forEach((l, i) => { const lit = on(i); s.move(l.g, { x: l.x, y: l.y, r: amp * sin(t / 300 + i) }); l.g.querySelector(".cone").setAttribute("opacity", lit ? 1 : 0); l.g.querySelector(".lens").setAttribute("class", lit ? "lens a" : "lens g"); });
    const outAt = (i) => 2250 + 330 * i;
    return { still: () => [arrive(), 3090], arrive, press: thump };
  },

  /* The puck wants in. The door does not. */
  denied(s) {
    const REST = 116;
    for (const p of s.part("wall").children) { p.whole ||= p.getAttribute("d"); p.setAttribute("d", p.whole.replaceAll("-4000", s.low ? "-6" : "-4000")); } /* a phone on its side: the boards end beside the words */
    const base = (t) => { s.put("wall", {}); s.put("bang", { o: 0 }); s.put("latch", {}); };
    const slam = (t, a) => { s.put("wall", { k: shake(t, a, 520, 1.6, 11) }); s.put("bang", { o: t > a && t < a + 170 ? 1 : 0, s: kf(t, .7, [a, .7], [a + 170, 1.25, out]) }); if (t > a) s.once("slam" + a, () => s.jolt(1.1)); };
    const latch = (t, up, down) => s.put("latch", { r: kf(t, up ? -78 : 0, [down, up ? -78 : 0], [down + 130, 6, inn], [down + 420, 0, spring]) });
    const arrive = () => ({ d: 4300, f(t) {
      base(t); slam(t, 900); latch(t, true, 1120);
      s.put("leaf", { sx: kf(t, .13, [640, .13], [700, .19], [900, 1, inn], [960, .93, out], [1040, 1, inn]) });
      const nudge = (a) => kf(t, 0, [a, 0], [a + 110, 10, inn], [a + 230, 0, out]);
      s.put("puck", { x: kf(t, s.L - 40, [500, 60, lin], [890, 184, lin], [1350, 78, out], [1900, 78], [2600, 168, io], [3300, 168], [3950, REST, io]) + nudge(2700) + nudge(3000), y: kf(t, 0, [890, 0], [1100, -62, out], [1350, 0, inn], [1440, -12, out], [1530, 0, inn]), r: kf(t, 0, [890, 0], [1350, -360, lin], [2650, -360], [2700, -354], [3250, -360], [3450, -366], [3950, -360]), sx: 1 - .35 * exp(-(((t - 905) / 45) ** 2)) });
      if (t > 2700) s.put("latch", { r: shake(t, 2760, 220, -16, 9) + shake(t, 3060, 260, -22, 9) });
      if (t > 2700) s.put("wall", { k: shake(t, 2760, 200, .35, 12) + shake(t, 3060, 240, .35, 12) });
    } });
    const crack = () => ({ d: 3300, f(t) {
      base(t); slam(t, 940); s.put("latch", { r: kf(t, 0, [160, -78, out], [1080, -78], [1210, 6, inn], [1450, 0, spring]) });
      s.put("leaf", { sx: kf(t, 1, [200, 1], [520, .62, io], [820, .58], [940, 1, inn], [1000, .95, out], [1080, 1, inn]) });
      s.put("puck", { x: kf(t, REST, [380, REST - 14], [560, REST - 18], [930, 186, inn], [1120, 186], [1700, 92, out], [2700, REST, io]), y: kf(t, 0, [1120, 0], [1300, -30, out], [1500, 0, inn]), r: kf(t, 0, [380, -5], [930, 0], [1120, 0], [1500, -180, lin], [1700, -180]) + (t > 2100 ? kf(t, 0, [2100, 0], [2500, 180, io]) : 0), sx: kf(t, 1, [925, 1], [960, .5, out], [1120, .5], [1300, 1, spring]), sy: kf(t, 1, [925, 1], [960, 1.7, out], [1120, 1.7], [1300, 1, spring]) });
    } });
    const over = () => ({ d: 4000, f(t) { /* over the glass, then? it slides down the pane */
      base(t); s.put("wall", { k: shake(t, 640, 420, .9, 11) }); s.put("leaf", {}); if (t > 640) s.once("splat", () => s.jolt(.7));
      const flat = t > 640 && t < 3050;
      s.put("puck", { x: kf(t, REST, [330, 60, io], [640, 128, lin], [3050, 122, lin], [3400, REST]), y: kf(t, 0, [330, 0], [640, -176, out], [1150, -176], [1500, -150, io], [1800, -148], [2500, -112, io], [2700, -112], [3050, -92, lin], [3280, 0, inn], [3380, -12, out], [3480, 0, inn]), r: kf(t, 0, [640, 82, lin], [2700, 98], [3050, 90], [3280, 180, lin]), sx: flat ? kf(t, 1.3, [900, 1.12]) : 1, sy: kf(t, 1, [630, 1], [680, 2, out], [2900, 1.8], [3050, 1]) });
      if (t > 1500) s.put("leaf", { sx: 1, k: shake(t, 1500, 260, .7, 12) });
    } });
    const wary = () => ({ d: 4200, f(t) { /* it holds the door open; the puck knows better */
      base(t); slam(t, 3080); s.put("latch", { r: kf(t, 0, [160, -78, out], [3200, -78], [3330, 6, inn], [3600, 0, spring]) });
      s.put("leaf", { sx: kf(t, 1, [250, 1], [900, .13, io], [1900, .13], [2100, .2], [2300, .13], [2950, .13], [3080, 1, inn], [3140, .94, out], [3220, 1, inn]) });
      s.put("puck", { x: kf(t, REST, [900, REST], [1500, REST + 34, out], [1900, REST + 34], [2350, REST + 50, out], [2700, REST + 50], [2960, REST + 22, io], [3080, REST + 22], [3140, REST + 8, out], [4000, REST, io]), y: kf(t, 0, [3080, 0], [3180, -22, out], [3290, 0, inn]), r: kf(t, 0, [1500, 0], [1650, 8], [1850, 8], [2000, 0], [2350, 0], [2500, 10], [2700, 10], [2900, 0]) });
    } });
    const acts = [crack, over, wary]; let n = 0;
    return { still: () => [arrive(), 1010], arrive, press: () => acts[n++ % 3]() };
  },

  /* The words count; the tower only waits to be knocked. */
  limited(s) {
    const X = 262, UP = 21, TALL = max(5, min(18, floor((-s.T - 14) / UP))), GO = 290 + max(0, s.R - 390) * .4, wait = +(s.root.dataset.wait || 24), btn = s.root.querySelector("[data-wait-for]"), line = s.root.querySelector("[data-left]");
    const make = (name, count) => { const g = s.part(name); g.replaceChildren(); return Array.from({ length: count }, () => { const p = document.createElementNS(NS, "g"); p.innerHTML = '<rect class="k" x="-38" y="-20" width="76" height="20" rx="6"/><path class="lg" d="M-24 -13v6M-12 -13v6M0 -13v6M12 -13v6M24 -13v6"/>'; g.append(p); return p; }); };
    const tower = make("tower", TALL), flown = make("flown", 2);
    /* A wide room keeps what was punched out: a heap at the far end, one more with every knock. */
    const slots = []; if (s.R - X > 460) for (let k = 0; k < 6; k++) for (let j = 0; j <= k; j++) slots.push([s.R - 58 - 80 * (k - j) - 40 * j, -UP * j]);
    const heap = make("heap", slots.length); let lain = min(6, slots.length); const settle = (u = 9999) => heap.forEach((p, i) => s.move(p, { x: slots[i][0], y: slots[i][1] - abs(shake(u, i * 12, 260, 9, 3)), o: i < lain ? 1 : 0 })); settle();
    const until = s.v.until ||= s.now() + wait * 1000; let left = -1;
    const text = (n) => `${floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
    /* The real time, so a tab that was hidden catches up. */
    const pulse = (first) => { const was = left; left = max(0, ceil((until - s.now()) / 1000)); if (left === was) return; s.say("clock", text(left)); if (line) line.textContent = left ? `Next try in ${text(left)}` : "Go ahead."; if (btn) { if (left) btn.setAttribute("aria-disabled", "true"); else { btn.removeAttribute("aria-disabled"); btn.removeAttribute("data-wait-for"); } } if (!left && first !== true && !still.matches) { if (s.act) s.after = up; else s.play(up()); } };
    const lean = (u, amp) => (u < 0 ? 0 : amp * sin(u / 210) * exp(-u / 1000));
    const stand = (i, dy, a) => s.move(tower[i], { x: X + (i % 3 - 1) * 2.4 + a * i, y: -UP * i + dy, r: a * i * .3, o: 1 });
    /* hits: when the rod goes; each takes the lowest one out from under the others */
    const toHeap = (v) => { const [x, y] = slots[min(lain, slots.length - 1)], a = x - 70 - y * .5, go = GO * .72; return { x: kf(v, X, [go, a, lin], [GO, x, lin]), y: kf(v, 0, [go, 0], [go + (GO - go) * .6, y - 16, out], [GO, y, inn]), r: y ? kf(v, 0, [go, 0], [GO, -360, lin]) : 0, o: 1 }; };
    const knock = (hits, amp, kick = 0) => ({ d: hits.at(-1) + 3000, f(t) {
      let x = -52, turn = 0; for (const h of hits) if (t > h - 55 && t < h + 900) { x = kf(t, -52, [h - 55, -52], [h, 24, inn], [h + 150, -14, out], [h + 300, -14], [h + 720, -52, io]); turn = kf(t, 0, [h + 300, 0], [h + 720, 360]); }
      const last = hits.findLast((h) => t >= h), u = last === undefined ? -1 : t - last, a = lean(u, amp) + (u < 0 ? 0 : 0);
      for (let i = 0; i < TALL; i++) stand(i, u < 0 ? 0 : i === TALL - 1 ? kf(u, s.Top - 60 + UP * i, [640, 0, drop]) : kf(u, -UP, [60 + i * 9, -UP], [210 + i * 9, 0, drop]), a);
      flown.forEach((p, i) => { const v = hits[i] === undefined ? -1 : t - hits[i]; s.move(p, v < 0 || v > GO ? { o: 0 } : slots.length ? toHeap(v) : { x: kf(v, X, [GO, s.R + 90, lin]), y: 0, r: 0, o: 1 }); if (v > GO && slots.length) s.once("lain" + i, () => { lain = lain < slots.length ? lain + 1 : 6; }); });
      if (slots.length && u > GO) settle(u - GO);
      s.put("rod", { x }); s.put("spring", { sx: max(.2, (x + 58) / 44) }); s.put("crank", { r: turn });
      s.put("box", { x: u < 0 ? 0 : kf(u, 0, [130, -kick, out], [900, -kick], [1700, 0, io]), r: u < 0 ? 0 : shake(u, 0, 300, -2.2, 7) }); if (u >= 0 && kick) s.once("kick", () => s.jolt(.6));
    } });
    const arrive = () => ({ d: 4900, f(t) {
      if (t < 1900) { for (let i = 0; i < TALL; i++) stand(i, kf(t, s.Top - 60, [90 + i * 45, s.Top - 60], [480 + i * 50, 0, drop]), 0); flown.forEach((p) => s.move(p, { o: 0 })); const x = kf(t, 0, [300, 0], [1200, -52, io]); s.put("rod", { x }); s.put("spring", { sx: max(.2, (x + 58) / 44) }); s.put("crank", { r: kf(t, 0, [300, 0], [1200, 720]) }); s.put("box", { r: t > 300 && t < 1200 ? .8 * sin(t / 30) : 0 }); }
      else one.f(t - 1900);
    } }), one = knock([60], 4.5);
    const up = () => ({ d: 2200, f(t) { /* time: it jumps for joy, the button is free */
      knock([-9000], 0).f(0); s.put("box", { y: kf(t, 0, [160, 5], [300, -34, out], [440, 0, inn], [520, -10, out], [600, 0, inn]), r: shake(t, 440, 500, 4, 6) }); s.put("rod", { x: -52 }); s.put("spring", { sx: .2 }); s.put("crank", { r: kf(t, 0, [160, 0], [900, -720, out]) });
      for (let i = 0; i < TALL; i++) stand(i, kf(t, 0, [440 + i * 14, 0], [540 + i * 16, -7 - i * 1.6, out], [680 + i * 18, 0, drop]), 0); if (t > 440) s.once("land", () => s.jolt(.7));
    } });
    const acts = [() => knock([120], 7), () => knock([120, 1000], 9), () => knock([200], 13, 34)]; let n = 0;
    pulse(true); s.pulse = pulse;
    return { still: () => [knock([60], 4.5), 0], arrive, press: () => acts[n++ % 3]() };
  },

  /* The horn went. */
  expired(s) {
    const lamp = (t, a, turns, d) => { const p = min(1, max(0, (t - a) / d)), w = turns * 2 * PI * (1 - (1 - p) ** 1.8), c = cos(w + .35), on = t < a ? 0 : kf(t - a, .2, [160, 1, out], [d * .7, .9], [d, .42]); s.put("b1", { sx: c, sy: .75 + .25 * abs(c) }); s.put("b2", { sx: c, sy: .75 + .25 * abs(c) }); s.put("beams", { o: on * (.35 + .65 * abs(c)) }); s.put("mirror", { sx: sin(w + .35) * .9 + .12 }); };
    const rings = (t, list, k = 1) => ["r0", "r1", "r2"].forEach((n, i) => { const u = list[i] === undefined ? -1 : (t - list[i]) / 620; s.put(n, u < 0 || u > 1 ? { o: 0 } : { x: 150 * u * k, s: (.7 + 1.5 * out(u)) * k, o: 1 - inn(u) }); });
    const hop = (t, a, h, d = 260) => kf(t, 0, [a, 0], [a + d * .45, -h, out], [a + d, 0, inn]);
    const blare = (t, a, d) => { const on = t > a && t < a + d, b = on ? sin(t / 17) : 0; s.put("bell", { sx: kf(t, 1, [a - 260, 1], [a - 40, .74, out], [a + 60, 1.42, out], [a + d, 1.24], [a + d + 160, .8, out], [a + d + 700, 1, spring]) + b * .05, sy: kf(t, 1, [a - 260, 1], [a - 40, .8, out], [a + 60, 1.3, out], [a + d, 1.16], [a + d + 160, .82, out], [a + d + 700, 1, spring]) + b * .07 });
      s.put("horn", { r: kf(t, 0, [a - 40, -5], [a + 60, 3], [a + d, 0], [a + d + 260, 24, out], [a + d + 1000, 0, spring]) + b * 1.4 }); s.put("case", { r: on ? b * .9 - 2 : kf(t, 0, [a + d, -2], [a + d + 500, 0, spring]), y: 0 }); };
    const arrive = () => ({ d: 5000, f(t) {
      s.say("clock", t < 650 ? "0:02" : t < 1300 ? "0:01" : "0:00"); blare(t, 1300, 950); lamp(t, 1300, 2, 3700); rings(t, [1320, 1620, 1920]);
      s.put("rig", { y: hop(t, 650, 6) + hop(t, 0, 6) + hop(t, 1300, 26, 300) + hop(t, 1640, 9, 200), sy: 1 - shake(t, 1600, 400, .07, 4) }); s.put("puck", { o: 0 });
      if (t > 1310) s.once("h1", () => s.jolt(1.4)); if (t > 1620) s.once("h2", () => s.jolt(1)); if (t > 1930) s.once("h3", () => s.jolt(.7));
    } });
    const wheeze = () => ({ d: 3000, f(t) { /* a deep breath for nearly nothing */
      s.say("clock", "0:00"); lamp(t, 0, 1, 3000);
      const g = kf(t, 0, [900, 1], [1150, 1], [1230, -.5, out], [2300, 0, spring]); s.put("bell", { sx: 1 - .1 * g, sy: 1 + .5 * g + (t > 700 && t < 1150 ? .05 * sin(t / 20) : 0) }); s.put("horn", { r: kf(t, 0, [900, -22], [1150, -24], [1300, 18, out], [2400, 0, spring]) }); s.put("case", { r: kf(t, 0, [900, -5], [1150, -5], [1260, 3, out], [2000, 0, spring]), sy: 1 + .05 * g }); s.put("rig", {}); rings(t, [1190], .5); s.put("puck", { o: 0 });
    } });
    const cough = () => ({ d: 3600, f(t) { /* so that is where it was */
      s.say("clock", "0:00"); lamp(t, 700, 1.5, 2900);
      const lump = kf(t, 0, [240, 0], [700, 1, io]); s.put("bell", { sx: kf(t, 1, [640, 1.05], [700, 1.45, out], [1300, 1, spring]), sy: 1 + .45 * sin(lump * PI) + kf(t, 0, [640, 0], [700, .3, out], [1200, 0, spring]) }); s.put("horn", { r: shake(t, 0, 640, 9, 5) + kf(t, 0, [660, 0], [740, -16, out], [1500, 0, spring]) }); s.put("case", { r: shake(t, 0, 640, 3, 5) + kf(t, 0, [660, 0], [740, -6, out], [1500, 0, spring]) }); s.put("rig", { y: hop(t, 690, 18) }); rings(t, [700, 860]);
      s.put("puck", t < 1500 ? { x: kf(t, 340, [700, 356, lin], [1080, s.R + 60, lin]), y: kf(t, -110, [700, -112], [860, -170, out], [1080, -120, inn]), r: t * 1.5, s: kf(t, .5, [690, .5], [780, 1]), o: t > 690 ? 1 : 0 } : { x: kf(t, s.L - 40, [1700, s.L - 40], [2500, 40, out]), y: 0, r: 0, o: 1 });
      if (t > 700) s.once("pop", () => s.jolt(.9));
    } });
    const acts = [wheeze, cough, arrive]; let n = 0;
    return { still: () => [arrive(), 1735], arrive, press: () => acts[n++ % 3]() };
  },

  /* Old-time hockey: a silent film in black and white, until the new skate kicks the old one off its plinth. */
  old(s) {
    const { root, field } = s, world = s.stage.parentElement, TOP = -84, svg = (cls, html) => { let e = field.querySelector(`.${cls}`); if (!e) { e = document.createElementNS(NS, "svg"); e.setAttribute("class", cls); e.setAttribute("aria-hidden", "true"); for (const [tag, c, more] of html) { const n = document.createElementNS(NS, tag); n.setAttribute("class", c); for (const k in more) n.setAttribute(k, more[k]); e.append(n); } } return e; };
    const lens = svg("er__lens", [["path", "", { "fill-rule": "evenodd" }]]), film = svg("er__film", [["rect", "dim", { width: "100%", height: "100%" }], ["path", "scr", {}], ["path", "scr scr-w", {}], ["path", "bit", {}], ["path", "gate", {}]]), [dim, scrB, scrW, bits, gate] = film.children, hole = lens.firstChild;
    world.after(lens); field.append(film);
    s.say("year", root.dataset.version || "1896"); { const y = s.svg.querySelector(".year"), n = y.textContent.length; y.style.fontSize = n > 5 ? `${Math.round(150 / n)}px` : ""; }
    /* where the plinth stands on the page, in the page's own pixels */
    let X = 0, Y = 0, U = 1, W = 0, H = 0, top = 0; const aim = () => { const r = root.getBoundingClientRect(), k = r.width / root.offsetWidth || 1, b = s.svg.getScreenCTM(); W = field.offsetWidth; H = field.offsetHeight; top = field.getBoundingClientRect().top / k - r.top / k; const p = new DOMPoint(195, TOP - 50).matrixTransform(b); X = (p.x - r.left) / k; Y = (p.y - r.top) / k; U = Math.hypot(b.a, b.b) / k; };
    const far = () => Math.hypot(max(X, root.offsetWidth - X), max(Y, root.offsetHeight - Y)) * 1.12;
    /* black and white lies over everything; the colour is a hole in it */
    const flood = (r) => { if (r <= 0) return root.style.removeProperty("--film"); if (r >= far()) return root.style.setProperty("--film", "inset(50%)"); let d = `M0 0H${root.offsetWidth}V${root.offsetHeight}H0z`; const n = 120; for (let i = 0; i <= n; i++) { const a = i / n * 2 * PI, q = r * (1 + .07 * sin(a * 5 + 1) + .04 * sin(a * 11)); d += `${i ? "L" : "M"}${(X + cos(a) * q).toFixed(1)} ${(Y + sin(a) * q).toFixed(1)}`; } root.style.setProperty("--film", `path(evenodd, "${d}z")`); };
    const iris = (r) => { const on = r < far(); root.toggleAttribute("data-iris", on); r = max(0, r); hole.setAttribute("d", on ? `M0 0H${W}V${H}H0zM${X - r} ${Y - top}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z` : "M0 0"); };
    /* `calm`: the film holds, and nothing that could be read as a mark is left on it */
    const reel = (t, o = 1, slip = 0, calm = false) => { for (const m of [dim, scrB, scrW, bits]) m.style.display = calm ? "none" : ""; const n = floor(t / 83), a = floor(n / 7), G = min(34, W * .06); film.style.opacity = o; if (!o) { s.head.style.translate = world.style.translate = ""; return; }
      dim.setAttribute("opacity", (.07 * seed(n, 3)).toFixed(3)); gate.setAttribute("d", `M0 0H${G}Q0 0 0 ${G}zM${W} 0V${G}Q${W} 0 ${W - G} 0z`);
      const x1 = W * seed(a, 11), x2 = W * seed(a + 3, 12); scrB.setAttribute("d", `M${x1} 0q${3 * seed(n)} ${H / 2} 0 ${H}`); scrW.setAttribute("d", `M${x2} 0q${-3 * seed(n)} ${H / 2} 0 ${H}M${x2 + 9} ${H * seed(n, 5) * .5}v${H * .3}`);
      let d = ""; for (let i = 0; i < 5; i++) { const x = W * seed(n + i, 6), y = H * seed(n + i, 7), l = 4 + 10 * seed(n + i, 8); d += i < 2 ? `M${x} ${y}q${l} ${-l * 1.4} ${l * 2} ${l * .4}` : `M${x} ${y}h.1`; } bits.setAttribute("d", d);
      const j = slip ? slip : t > 0 ? (seed(n, 9) - .5) * 2.4 : 0; s.head.style.translate = world.style.translate = `0 ${j.toFixed(1)}px`; };
    /* the rope along the hall */
    const posts = []; for (let x = 328; x < s.R + 150; x += 150) posts.push({ x, r: 0 }); for (let x = 50; x > (s.low ? s.L + (s.R - s.L) * .47 : s.L - 150); x -= 150) posts.push({ x, r: 0, left: true });
    const rail = s.part("rail"), ropes = s.part("ropes"); rail.replaceChildren(); ropes.replaceChildren();
    const el = (g, tag, cls, d) => { const e = document.createElementNS(NS, tag); e.setAttribute("class", cls); if (d) e.setAttribute("d", d); g.append(e); return e; };
    const ropeW = el(ropes, "path", "rope-w"), rope = el(ropes, "path", "rope"); for (const p of posts) { p.el = el(rail, "g", ""); el(p.el, "path", "k", "M-4 -66H4V-6H16V0H-16V-6H-4z"); el(p.el, "path", "k", "M0 -86a10 10 0 1 1 -.1 0z"); el(p.el, "path", "ln w3", "M-6 -60H6"); p.el.dataset.o = "0 0"; }
    const hall = () => { let d = ""; for (const side of [posts.filter((p) => p.left), posts.filter((p) => !p.left)]) side.forEach((p, i) => { s.move(p.el, { x: p.x, r: p.r }); if (!i) return; const at = (q) => { const a = q.r * PI / 180; return [q.x + 58 * sin(a), min(-3, -58 * cos(a))]; }, [x, y] = at(side[i - 1]), [v, w] = at(p); d += `M${x} ${y}Q${(x + v) / 2} ${min(-4, (y + w) / 2 + 40)} ${v} ${w}`; }); ropeW.setAttribute("d", d || "M0 0"); rope.setAttribute("d", d || "M0 0"); };
    const cloud = s.pool("puffs", 26, "circle", "puff", (i) => ({ r: 1 })); cloud.forEach((c, i) => c.classList.toggle("puff-w", i % 3 === 0));
    /* [first, how many, when, x, y, to x, to y, size, how long] */
    const puffs = (t, ...list) => { cloud.forEach((c) => c.setAttribute("opacity", 0)); for (const [i0, n, at, x, y, dx, dy, size, life] of list) for (let i = 0; i < n; i++) { const u = (t - at - 60 * seed(i, 2)) / life; if (u <= 0 || u >= 1) continue; const c = cloud[i0 + i], e = out(u); s.move(c, { x: x + (seed(i) - .5) * 30 + dx * e * (.4 + .8 * seed(i, 3)), y: y + (seed(i, 4) - .5) * 14 + dy * e * (.4 + .8 * seed(i, 5)), s: size * (.4 + .6 * seed(i, 6)) * (.35 + .65 * e) }); c.setAttribute("opacity", (.9 * (1 - u * u)).toFixed(2)); } };
    const wind = s.pool("gust", 7, "path", "gust", () => ({ d: "M0 0" }));
    const skate = (p = {}, q = {}) => { s.put("antique", { x: 195, y: TOP, o: 1, ...p }); s.put("shaft", { r: q.r || 0, sx: q.sx || 1, sy: q.sy || 1 }); s.put("strap", { r: q.strap || 0 }); s.put("lace", { r: q.lace || 0 }); };
    const spider = (y, x = 0) => s.put("spider", { x: 300 + x, y, r: -x * .12 });
    const flap = (t, o = .3) => { const w = o + (1 - o) * abs(sin(t / 34)); s.put("wl", { sx: w }); s.put("wr", { sx: w }); };
    const REST = { r: -13, sy: .84, strap: 118, lace: 6 }, SP = -176, HIGH = s.Top - 60, SEAT = [328, -98]; let step = 0;
    const set = (dusty) => { posts.forEach((p) => { p.r = 0; }); hall(); s.put("fluff", { o: dusty ? 1 : 0 }); s.put("heap", { o: dusty ? 1 : 0 }); s.put("web2", { o: 1 }); for (const n of ["fresh", "stud", "moth", "hit", "glint", "mark"]) s.part(n).classList.add("off"); s.put("year", { o: 1 }); s.put("plq", {}); wind.forEach((w) => w.setAttribute("opacity", 0)); };
    const beat = (t) => floor(t / 83) * 83; // the film's own pace
    /* the film: a strap gives up, the boot sags, the spider comes to look */
    const show = (T) => { const t = beat(T); reel(T, 1, T > 2900 && T < 3066 ? -11 : T > 3066 && T < 3149 ? 6 : 0, T > 3900);
      const sag = kf(t, 0, [1750, 0], [2200, 1, spring]), tremble = t > 900 && t < 1350 ? 3 * (t / 83 % 2 < 1 ? 1 : -1) : 0;
      skate({ r: shake(t, 1350, 500, 5, 5) + kf(t, 0, [3150, 0], [3480, 5, out], [3900, 0, spring]), y: TOP - kf(t, 0, [1350, 0], [1470, 16, out], [1600, 0, inn]) }, { r: REST.r * sag, sy: 1 + (REST.sy - 1) * sag, strap: tremble + kf(t, 0, [1350, 0], [1950, REST.strap, spring]), lace: 6 + shake(t, 1750, 900, 20, 2) });
      const v = t - 1350; s.put("stud", { x: 232 + v * .16, y: v < 760 ? kf(v, -140, [330, -210, out], [760, -7, inn]) : -7 - abs(shake(v, 760, 400, 26, 2.5)), r: v * .9, o: v > 0 && v < 1500 && 232 + v * .16 < 430 ? 1 : 0 });
      puffs(t, [0, 6, 1780, 150, -240, -34, -40, 15, 900], [6, 4, 1600, 195, -88, 90, -6, 9, 500]);
      spider(kf(t, HIGH, [1900, HIGH], [2400, SP - 90, out], [2700, SP - 90], [3000, SP + 14, out], [3500, SP, spring]), 3 * sin(t / 300) * (t > 2400 && t < 3900 ? 1 : 0)); };
    const arrive = () => ({ d: 4000, f(t) { if (!t) { aim(); set(true); flood(0); } const f = far(); iris(kf(t, 92 * U, [140, 92 * U], [760, f, inn])); show(t); if (t > 1350) s.once("ping", () => s.jolt(.25)); }, end() { step = 1; } });
    /* blow */
    const blow = () => ({ d: 4400, f(T) { if (!T) aim(); const t = beat(T); reel(T, 1, 0, T > 4300);
      const g = t - 330, away = (x) => g > (x - s.L) * .3; /* the gust crosses the whole hall */
      wind.forEach((w, i) => { const x = s.L - 300 + (g - 40 * i) * 2.6, y = -40 - 34 * i - 20 * seed(i), l = 90 + 110 * seed(i, 2); w.setAttribute("d", `M${x} ${y}q${l / 2} -14 ${l} 0t${l} -4`); w.setAttribute("opacity", g > 0 && x < s.R + 60 ? 1 : 0); });
      const hit = 330 + (195 - s.L) * .3, u = t - hit, lean = kf(u, 0, [0, -5], [180, 17, out], [640, 14], [1100, 0, spring]);
      const c = [[1350, .1], [1720, .13], [2620, .3]], cough = c.reduce((v, [a, k]) => v + (u < a - 260 || u > a + 620 ? 0 : kf(u, 0, [a - 260, 0], [a - 30, -k], [a + 90, k * .9, out], [a + 620, 0, spring])), 0);
      skate({ r: lean + kf(u, 0, [2620, 0], [2680, -8, out], [3300, 0, spring]), y: TOP - kf(u, 0, [2620, 0], [2740, 20, out], [2880, 0, inn]), sy: 1 + cough * .25 }, { r: REST.r * (u > 2620 ? kf(u, 1, [2620, 1], [2740, -.6, out], [3400, 1, spring]) : 1) + lean * .5, sy: REST.sy + cough, sx: 1 - cough * .8, strap: REST.strap - lean * 5, lace: 6 - lean * 6 + shake(u, 2620, 700, 40, 3) });
      s.put("fluff", { o: u < 60 ? 1 : 0 }); s.put("heap", { o: u < 60 ? 1 : 0 });
      puffs(t, [0, 9, hit + 30, 170, -220, 260, -20, 24, 1000], [9, 6, hit + 60, 200, -92, 240, -14, 18, 900], [15, 3, hit + 1370, 152, -230, -30, -46, 14, 520], [18, 3, hit + 1740, 152, -230, -44, -40, 16, 520], [15, 11, hit + 2630, 160, -236, -90, -70, 26, 900]);
      spider(SP + kf(u, 0, [0, 0], [200, -26, out], [1500, 0, spring]), kf(u, 0, [0, 0], [220, 74, out], [520, -46], [860, 28], [1200, -12], [1500, 0]));
      const m = u - 2640; if (m >= 0) { const p = min(1, m / 1150), e = io(p), x = 150 + (SEAT[0] - 150) * e - 70 * sin(p * PI * 1.5) * (1 - p), y = -240 + (SEAT[1] + 240) * inn(p) - 46 * sin(p * PI * 3) * (1 - p) - 30 * sin(p * PI); s.put("moth", { x, y, r: p < 1 ? 24 * sin(m / 120) : 0, s: kf(m, .3, [160, 1, back]), o: 1 }); flap(p < 1 ? T : 34 * PI / 2 + (m > 1300 ? .9 * 34 : 0), p < 1 ? .25 : .55); s.once("moth", () => s.jolt(.4)); }
    }, end() { step = 2; } });
    /* the new skate, and with it the colour */
    const KICK = 640, LAND = 1230;
    const kick = () => ({ d: 3400, f(t) { if (!t) { aim(); s.v.r = far(); }
      const u = t - KICK, a = beat(t); reel(min(t, LAND), kf(t, 1, [LAND, 1], [LAND + 500, 0]));
      const r = kf(t, 0, [LAND, 0], [LAND + 950, s.v.r, io]); flood(r);
      /* the old one sees it coming, then goes for the posts */
      const v = max(0, u - 60), x = 195 + v * .74 - (u < 0 ? kf(a, 0, [330, 0], [600, -7, out]) : 0), tumble = v * 1.05;
      skate({ x, y: u < 60 ? TOP : v < 420 ? kf(v, TOP, [170, TOP - 62, out], [420, -34, inn]) : -34 - 34 * abs(sin((v - 420) / 260 * PI)) * exp(-(v - 420) / 520), r: u < 60 ? kf(a, 0, [330, 0], [600, -7, out], [KICK, -7], [KICK + 60, 12, out]) : 12 + tumble, o: x < s.R + 190 ? 1 : 0 }, { r: REST.r - kf(u, 0, [0, 0], [120, 26, out]), sy: REST.sy, strap: REST.strap - v * .8, lace: v * .7 });
      for (const p of posts) if (!p.left) { const w = v - (p.x - 195 - 60) / .74; p.r = w > 0 ? kf(w, 0, [230, 80, inn], [640, 84, drop]) : 0; } else p.r = shake(t, LAND, 600, 3, 4); hall();
      s.put("fresh", { /* on its side the headline is at the left: the new skate drops in from above */ x: kf(t, s.low ? 110 : s.L - 190, [KICK, s.low ? 70 : 38, inn], [KICK + 60, s.low ? 70 : 38], [1010, 195, out]), y: kf(t, s.low ? s.Top - 160 : -300, [KICK, -104, out], [KICK + 60, -104], [1010, -168, out], [LAND, TOP, inn]), r: kf(t, -64, [KICK, -16], [KICK + 60, -16], [900, 20, out], [LAND, 0]), sy: 1 - shake(t, LAND, 520, .14, 3), sx: 1 + shake(t, LAND, 520, .08, 3), o: 1 });
      s.put("hit", { x: 122, y: -138, s: kf(u, .5, [0, .5], [150, 1.25, out]), o: u > 0 && u < 190 ? 1 : 0 });
      s.put("web2", { o: t < LAND ? 1 : 0 }); spider(kf(t, SP, [420, SP + 10, out], [700, HIGH, inn]));
      const m = u - 60; if (m > 0) { s.put("moth", { x: SEAT[0] - 20 * sin(m / 170) + m * .06, y: SEAT[1] - m * .34, r: 26 * sin(m / 110), o: SEAT[1] - m * .34 > s.Top - 60 ? 1 : 0 }); flap(t, .25); }
      puffs(t, [0, 7, KICK, 122, -130, -70, -30, 16, 500], [9, 7, LAND, 195, -88, 0, -16, 16, 520], [16, 7, KICK + 480, 380, -8, 120, -20, 14, 600]);
      const w = t - LAND - 620; s.put("plq", { sy: w > 0 && w < 320 ? max(.02, abs(cos(w / 320 * PI))) : 1 }); s.put("year", { o: w < 160 ? 1 : 0 }); s.put("mark", { o: w < 160 ? 0 : 1 });
      const g = t - LAND - 1050; s.put("glint", { x: 195 + kf(g, -78, [650, 80, io]), y: TOP - 8, s: kf(g, 0, [0, 0], [220, 1.1, back], [480, 1.1], [760, 0]), r: g * .12, o: g > 0 ? 1 : 0 });
      if (u > 0) s.once("kick", () => s.jolt(1.3)); if (t > LAND) s.once("land", () => s.jolt(.6));
    }, end() { step = 0; } });
    /* the picture closes on the blade, and the film is put in again */
    const again = () => ({ d: 4950, f(t) { const CUT = 950; if (!t) { aim(); set(true); s.v.colour = true; s.put("fresh", { x: 195, y: TOP, o: 1 }); s.put("antique", { o: 0 }); s.put("fluff", { o: 0 }); s.put("heap", { o: 0 }); s.put("web2", { o: 0 }); s.put("year", { o: 0 }); s.put("mark", { o: 1 }); posts.forEach((p) => { if (!p.left) p.r = 84; }); hall(); }
      if (t < CUT) iris(kf(t, far(), [480, 78 * U, out], [760, 78 * U], [900, 0, inn]));
      else { s.once("cut", () => { set(true); flood(0); }); iris(kf(t - CUT, 0, [90, 92 * U, out], [220, 92 * U], [800, far(), inn])); show(t - CUT); } }, end() { step = 1; } });
    return { still: () => { aim(); set(true); flood(0); return [arrive(), 4000]; }, arrive, press: () => [again, blow, kick][step](), name: () => ["Play the film again", "Blow the dust off", "Bring the new skate"][s.act && s.act.d === 4000 ? 1 : step] };
  },

  /* It does not stick. */
  /* The key goes in and turns, the shackle tugs twice, and the lock spits the key out. */
  again(s) {
    const REST = { x: 262 + min(140, max(0, s.R - 390) * .4), y: -13, r: -12 }, HOLE = [142, -74];
    const turn = (from, lead) => ({ d: lead + 2650, f(t) {
      const u = t - lead;
      s.put("key", {
        x: kf(u, from.x, [620, HOLE[0] + 40, out], [740, HOLE[0], inn], [1800, HOLE[0]], [2350, REST.x, lin]),
        y: kf(u, from.y, [620, HOLE[1] - 16, out], [740, HOLE[1], inn], [1800, HOLE[1]], [2040, -170, out], [2350, REST.y, inn], [2440, REST.y - 18, out], [2540, REST.y, inn]),
        r: kf(u, from.r, [620, -20, out], [1800, -20], [2350, REST.r + 360, lin]), sy: kf(u, 1, [820, 1], [980, .2, io], [1140, 1, io]),
      });
      s.put("shackle", { y: kf(u, 0, [1200, 0], [1280, -18, out], [1370, 0, inn], [1480, 0], [1560, -26, out], [1650, 0, inn]) });
      s.put("lock", { k: shake(u, 1370, 200, 1, 12) + shake(u, 1650, 460, 3, 9), sy: 1 - shake(u, 740, 300, .04, 5) });
      s.put("snap", { o: u > 1650 && u < 1850 ? 1 : 0, s: kf(u, .8, [1650, .8], [1850, 1.2, out]) }); if (u > 1650) s.once("clack", () => s.jolt(1));
    } });
    const arrive = () => turn({ x: s.R + 40, y: -190, r: -70 }, 100);
    return { still: () => [arrive(), 2750], arrive, press: () => turn(REST, 0) };
  },

  /* A needle sews one patch to the other and draws it in. The thread snaps and the other falls over. */
  link(s) {
    const A = min(170, max(0, -s.L) * .5), B = min(170, max(0, s.R - 390) * .5), Y = -66, from = 126 - A, near = from + 20 - 190, down = B - 58;
    const sew = (lead) => ({ d: lead + 3300, f(t) {
      const u = t - lead, home = lead ? down : B, torn = u > 2200, p = kf(u, 0, [1000, 1, lin]);
      const x = kf(u, home, [1100, home], [1800, near, io], [2200, near], [2620, down, out]);
      s.put("mine", { x: -A, r: kf(u, 0, [2200, 0], [2300, -7, out], [2480, 0, inn]), k: shake(u, 1800, 400, .5, 14) });
      s.put("other", { x, r: (lead ? kf(t, 90, [lead - 120, 0, io]) : 0) + kf(u, 0, [2200, 0], [2330, 8, out], [2700, 90, inn], [2810, 84, out], [2920, 90, inn]), k: shake(u, 1800, 400, -.5, 14) });
      const to = from + (190 + x - from) * p, sag = kf(u, 10, [1000, 34], [1800, 0, io]) + shake(u, 1800, 400, 3, 16), sway = shake(u, 2200, 1000, 16, 1.6);
      s.line("thread", u <= 0 ? "M0 0" : torn ? `M${from} ${Y}C${from + 12} ${Y + 4} ${from + 16 + sway / 2} ${Y + 22} ${from + 12 + sway} ${Y + 50}` : `M${from} ${Y}Q${(from + to) / 2} ${Y + sag} ${to} ${Y}`);
      s.line("end", torn ? "M190 -66C180 -46 182 -22 186 -4Q188 8 206 10" : "M0 0");
      s.put("needle", { x: to, y: Y, r: 10 * cos(u / 90) * (1 - p), o: u > 0 && u < 1060 ? 1 : 0 });
      s.put("snap", { x: from + 10, y: Y, o: torn && u < 2400 ? 1 : 0, s: kf(u, .7, [2200, .7], [2400, 1.2, out]) }); if (torn) s.once("snap", () => s.jolt(1));
    } });
    const arrive = () => sew(0);
    return { still: () => [arrive(), 3300], arrive, press: () => sew(620) };
  },

  label(s) {
    const face = s.svg.querySelector("[data-face]"), clip = s.svg.querySelector("[data-clip]"); clip.id = `er-tag-${++uid}`; face.setAttribute("clip-path", `url(#${clip.id})`);
    const SQ = [[-50, -50], [50, -50], [50, 50], [-50, 50]], q = Math.SQRT1_2, dist = ([x, y]) => (x - y) * q, HOME = [195, -64];
    const cut = (keep, D) => { const o = []; SQ.forEach((a, i) => { const b = SQ[(i + 1) % 4], da = dist(a) - D, db = dist(b) - D; if (keep ? da <= 0 : da >= 0) o.push(a); if (da * db < 0) { const p = da / (da - db); o.push([a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * p]); } }); return o; };
    const path = (l) => (l.length > 2 ? "M" + l.map((p) => p.map((v) => v.toFixed(1)).join(" ")).join("L") + "z" : "M0 0");
    const fold = (k) => { const D = 70.7 - k, front = path(cut(true, D)); s.line("front", front); s.line("cut", front); s.line("flap", path(cut(false, D).map((p) => { const over = 2 * (dist(p) - D) * q * .93; return [p[0] - over, p[1] + over]; }))); };
    const tag = (p, k = 0) => { s.put("tag", p); fold(k); };
    const W = min(420, max(0, -s.L) * .8); /* how much more air a wide room has */
    const ends = [
      { name: "ice", f: (u) => ({ x: kf(u, 195, [520, 290 + W, io], [1080, 60 - W, io], [1560, 170 + W * .3, io], [2050, 50, io]), y: kf(u, -104, [340, -290, out], [1080, -236, io], [1560, -200, io], [2050, -58, inn]), r: kf(u, 0, [520, 34, io], [1080, -40, io], [1560, -120, io], [2050, -196, io], [2700, -169, spring]), sx: 1, sy: kf(u, .9, [520, .45], [1080, .9], [1560, .4], [2050, .95, io]) }), rest: { x: 50, y: -58, r: -169, sx: 1, sy: .95 }, d: 2650 },
      { name: "grip", f: (u) => ({ x: kf(u, 195, [600, 90 - W, io], [1300, 330 + W, io], [1800, 262, inn]) + (u > 1800 ? shake(u, 1800, 1000, 12, 1.4) : 0), y: kf(u, -104, [500, -280, out], [1300, -240, io], [1800, -148, inn]), r: kf(u, 0, [600, -36, io], [1300, 40, io], [1800, 24, io]) + shake(u, 1800, 1000, 26, 1.4), sx: kf(u, 1, [600, .7], [1300, .9]), sy: kf(u, .9, [600, .6], [1300, .85], [1800, .92]) }), rest: { x: 262, y: -148, r: 24, sx: .9, sy: .92 }, d: 2650 },
      { name: "round", f: (u) => (u < 1100 ? { x: kf(u, 195, [1100, s.L - 90, inn]), y: kf(u, -104, [500, -270, out], [1100, -200, io]), r: kf(u, 0, [1100, -300, lin]), sy: .55 + .35 * cos(u / 90) } : { x: kf(u, s.R + 90, [1300, s.R + 90], [2300, 214, out]), y: kf(u, -290, [1300, -290], [2300, -176, inn]), r: kf(u, 200, [1300, 200], [2300, 180, io]) + shake(u, 2300, 500, 7, 4), sy: u < 2300 ? .75 + .2 * cos(u / 90) : kf(u, .95, [2300, .95], [2360, .6, out], [2700, .8, spring]) }), rest: { x: 214, y: -176, r: 180, sx: 1, sy: .8 }, d: 2650 },
    ];
    /* In a wide room more bags stand in the row. Their labels hold. */
    const row = s.part("others"); row.replaceChildren(); const others = []; for (let k = 1; k < 5; k++) for (const side of s.low ? [1] : [-1, 1]) { const x = side * k * 318; if (x + 345 < s.L || x + 45 > s.R || s.R - s.L < 560) continue; const g = document.createElementNS(NS, "g"), tag = document.createElementNS(NS, "g"); for (const c of s.part("bag").children) g.append(c.cloneNode(true)); tag.innerHTML = '<path fill="#fff" d="M-50 -50H50V50H-50z"/>'; const f = face.cloneNode(true); f.removeAttribute("clip-path"); tag.append(f); tag.setAttribute("transform", `translate(195 -64) rotate(${side * k * 2 - 1})`); g.append(tag); g.dataset.o = "195 0"; g.at = x; row.append(g); others.push(g); s.move(g, { x }); }
    let n = 0, at = null, tilt = -4;
    const peel = (slap) => { const from = at, end = ends[n++ % ends.length], lead = slap ? 850 : 300; if (slap) tilt = [7, -9, 4][n % 3]; return { d: lead + 1500 + end.d, f(t) {
      if (slap && t < 200) tag({ x: kf(t, from.x, [200, HOME[0], inn]), y: kf(t, from.y, [200, HOME[1], inn]), r: kf(t, from.r, [200, tilt, inn]), sx: kf(t, from.sx, [140, 1.5], [200, 1.16]), sy: kf(t, from.sy, [140, 1.5], [200, 1.16]) });
      else { const u = t - lead, away = u - 1500;
        if (away < 0) { const k = kf(u, 0, [330, 26, out], [620, 13], [780, 17], [1120, 74, io], [1240, 66], [1500, 128, inn]); tag({ x: HOME[0], y: HOME[1] - kf(u, 0, [1200, 0], [1500, 40, inn]), r: tilt + kf(u, 0, [1200, 0], [1500, -tilt]), sx: slap ? kf(t, 1.16, [200, 1.16], [420, 1, spring]) : 1, sy: slap ? kf(t, 1.16, [200, 1.16], [420, 1, spring]) : 1 }, max(0, k)); }
        else { const p = end.f(away); tag({ ...p, sx: p.sx ?? 1 }, kf(away, 128, [260, 30, out], [900, 12], [end.d - 600, 8], [end.d - 200, 14])); } }
      const hit = slap ? 200 : -9999;
      s.put("bag", { sy: 1 - shake(t, hit, 700, .17, 3) + kf(t - lead, 0, [1120, 0], [1480, .05, inn], [1900, 0, spring]), sx: 1 + shake(t, hit, 700, .07, 3) }); s.put("grip", { sy: 1 + shake(t, hit + 40, 800, .45, 3) });
      others.forEach((g, i) => s.move(g, { x: g.at, y: -abs(shake(t, hit + 60 + 70 * abs(i - 1), 420, 12, 2.4)), sy: 1 - shake(t, hit + 60 + 70 * abs(i - 1), 500, .07, 3) }));
      s.put("dust", { o: slap && t > 200 && t < 420 ? 1 : 0, s: kf(t, .8, [200, .8], [420, 1.16, out]) }); if (slap && t > 200) s.once("slap", () => s.jolt(1));
    }, end() { at = end.rest; } }; };
    return { still: () => [peel(false), 1530], arrive: () => { n = 0; return peel(false); }, press: () => peel(true) };
  },
  /* The helmet is thrown in, its cage and both screws come off. It goes back on, and off again. */
  unread(s) {
    const O = [236, 0], C = [126, -54], RIM = [[-14, -54], [-58, -34], [-72, 8], [-56, 46], [-24, 54], [32, 44], [58, 6], [72, -40]];
    const held = ({ x = 0, y = 0, r = 0 }) => { const a = r * PI / 180, u = C[0] - O[0], v = C[1] - O[1]; return { x: x + u * cos(a) - v * sin(a) - u, y: y + u * sin(a) + v * cos(a) - v, r }; };
    const lies = (r) => { const a = r * PI / 180; return -C[1] - 5 - max(...RIM.map(([x, y]) => x * sin(a) + y * cos(a))); }; /* on the ice at any angle: it rocks on its own curve */
    const bits = s.pool("bits", 6, "path", "s", (i) => ({ d: `M0 0l${7 + 8 * seed(i)} ${3 + 3 * seed(i, 2)} -${4 + 5 * seed(i, 3)} 4z` }));
    const far = C[0] - 100 + (s.low ? 0 : min(230, max(0, -s.L - 40) * .5)), roll = min(s.R - 16, 352 + max(0, s.R - 400) * .3), REST = 20; /* in a wide room the cage and a screw go further */
    s.shift(["helmet", "cage", "screw0", "screw1", "bits"], -8);
    let off = false, first = true;
    const fall = () => { const enter = first; first = false; const hit = enter ? 560 : 900; return { d: hit + 2400, f(t) {
      const u = t - hit, cage = [-far, 0, -436];
      const h = u < 0 ? (enter ? { x: kf(t, s.R - 60, [hit, 0, lin]), y: kf(t, -70, [140, -78, out], [hit, 0, inn]), r: kf(t, 74, [hit, -8, lin]) } : { y: kf(t, 0, [420, -96, out], [560, -100], [hit, 0, inn]), r: kf(t, 0, [420, 7], [hit, -8, inn]) })
        : { y: kf(u, 0, [170, -38, out], [360, 0, inn], [440, -8, out], [520, 0, inn]), r: kf(u, -8, [360, REST + 7, out], [1000, REST, spring]) };
      s.put("helmet", h); s.put("strap", { r: u < 0 ? kf(t, 0, [hit, 14, inn]) : kf(u, 14, [360, -34, out], [1100, -24, spring]) });
      if (u < 0) { s.put("cage", held(h)); for (const n of ["screw0", "screw1"]) s.put(n, { o: 0 }); }
      else {
        s.once("hit", () => s.jolt(1.2)); const from = held({ r: -8 }), r = kf(u, -8, [760, -420, lin], [1000, -454, out], [1300, -424], [1600, -444], [1880, -432], [2150, cage[2]]);
        s.put("cage", { x: kf(u, from.x, [760, cage[0] + 14, lin], [1100, cage[0], out]), y: u < 760 ? kf(u, from.y, [330, -150, out], [760, lies(-420), inn]) : lies(r) - abs(shake(u, 760, 260, 16, 1.9)), r });
        s.put("screw0", { x: kf(u, 116, [640, 172, lin], [900, 178, out]), y: kf(u, -130, [240, -230, out], [640, -5, inn], [740, -22, out], [840, -5, inn]), r: kf(u, 0, [840, 540, lin]), o: 1 });
        s.put("screw1", { x: kf(u, 200, [700, roll - 26, lin], [1300, roll, out]), y: kf(u, -124, [280, -250, out], [700, -5, inn], [800, -26, out], [900, -5, inn]), r: kf(u, 0, [900, 720, lin], [1300, 900, out]), o: 1 });
      }
      bits.forEach((b, i) => s.move(b, { x: 236 + (seed(i, 5) - .5) * u * .5, y: -6 - seed(i, 6) * u * .5 + u * u * .0011, r: u * (seed(i, 7) - .5) * 2, o: u > 0 && u < 460 ? 1 : 0 }));
    }, end() { off = true; } }; };
    const mend = () => ({ d: 1700, f(t) {
      const h = { y: kf(t, 0, [420, 0], [640, -26, out], [860, 0, inn]), r: kf(t, REST, [420, REST + 4], [860, 0, io], [1300, 0]) + shake(t, 900, 600, 4, 4) }, to = held(h), k = (a, b) => kf(t, a, [700, b, io]);
      s.put("helmet", h); s.put("strap", { r: kf(t, -24, [420, -24], [1300, 0, spring]) });
      s.put("cage", t < 700 ? { x: k(-far, to.x), y: kf(t, lies(-436), [340, -130, out], [700, to.y, inn]), r: k(-436, -360 + h.r) } : to);
      s.put("screw0", { x: kf(t, 178, [520, 178], [900, 122, io]), y: kf(t, -5, [520, -5], [900, -112, out]), r: 540 - t, o: t < 900 ? 1 : 0 });
      s.put("screw1", { x: kf(t, roll, [520, roll], [900, 196, io]), y: kf(t, -5, [520, -5], [900, -104, out]), r: 900 - t, o: t < 900 ? 1 : 0 });
      bits.forEach((b) => s.move(b, { o: 0 })); if (t > 900) s.once("clip", () => s.jolt(.3));
    }, end() { off = false; } });
    return { still: () => [fall(), 2960], arrive: fall, press: () => (off ? mend() : fall()), name: () => (off ? "Put the cage on" : "Drop the helmet") };
  },
};
let uid = 0;

/* ---------- the clock behind them ---------- */
class Scene {
  constructor(root) {
    this.root = root; this.field = root.querySelector(".er__field"); this.stage = root.querySelector(".er__stage"); this.svg = this.stage.querySelector("svg"); this.head = root.querySelector(".er__title"); this.title = [...root.querySelectorAll(".er__title b")];
    this.parts = {}; for (const g of this.svg.querySelectorAll("[data-p]")) this.parts[g.dataset.p] = g;
    this.lines = {}; for (const p of this.svg.querySelectorAll("[data-l]")) this.lines[p.dataset.l] = p;
    this.quiet = !!root.dataset.form; this.v = {}; this.age = 0; this.t = 0; this.done = new Set(); this.bump = 0; this.bumpAt = -1; this.off = new AbortController();
    const { signal } = this.off; this.stage.addEventListener("click", () => this.press(), { signal });
    /* The way on that is still waiting sends nothing. */
    root.addEventListener("click", (e) => { if (e.target.closest("[data-wait-for]")) e.preventDefault(); }, { signal });
    this.stage.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse" && !this.act) this.press(); }, { signal });
    if (!byHand) { const beat = setInterval(() => this.pulse?.(), 250); signal.addEventListener("abort", () => clearInterval(beat)); }
    this.build();
  }
  /* Reduced motion: a picture, not a button that does nothing. */
  calm() { this.stage.disabled = still.matches; this.stage.ariaHidden = still.matches ? "true" : null; }
  build() { this.calm(); this.edges(); this.plan = SCENES[this.root.dataset.scene](this); if (still.matches) this.pose(); else this.play(this.plan.arrive()); this.stage.classList.add("is-set"); }
  now() { return byHand ? this.age : Date.now(); }
  /* The headline from edge to edge: as large as its room is high, then as wide as the letters go. */
  fit(width, height) {
    const spans = [...this.head.children], css = this.head.style, one = spans.length > 1 && spans[0].offsetTop === spans[1].offsetTop, wide = (st) => { css.fontStretch = `${st}%`; const w = spans.map((x) => x.offsetWidth); return (one ? w.reduce((a, b) => a + b + 40 * st / 62) : max(...w)) / 200; };
    css.fontSize = "200px"; const most = height / (one ? 1 : spans.length) / .86, need = wide(62); let size = min(most, width / need), st = 62;
    if (size === most) for (let v = 66; v <= 125; v += 3) { if (wide(v) * size > width) break; st = v; }
    css.fontStretch = `${st}%`; css.fontSize = `${size.toFixed(1)}px`; return size;
  }
  /* The room the machine has, in its own measure. */
  edges() {
    const f = this.field, w = f.offsetWidth, h = f.offsetHeight, css = getComputedStyle(this.stage), v = (n) => parseFloat(css.getPropertyValue(n)) || 0, ice = v("--ice"), climb = w * v("--tan"), name = this.root.dataset.scene, [mw, mh, at] = ROOM[name];
    let from = 0, U, room; this.low = !this.quiet && !!v("--low");
    if (this.quiet) { U = min(w / 390, (h - ice) / mh); room = h - ice; }
    else {
      const pad = parseFloat(getComputedStyle(this.head).paddingLeft), top = parseFloat(getComputedStyle(this.head).paddingTop), foot = this.root.querySelector(".er__foot");
      if (this.low) { this.fit(w * .44 - pad, f.offsetHeight - top - foot.offsetHeight - ice - 34 - 14); from = max(...[...this.head.children].map((x) => x.offsetLeft + x.offsetWidth), foot.offsetWidth) + 18; room = h - ice - climb - 6; U = min((w - from) / mw, room / mh); }
      else { const size = this.fit(w - pad - parseFloat(getComputedStyle(this.head).paddingRight), (h - top) * (this.head.children[0].offsetTop === this.head.lastElementChild.offsetTop ? .4 : .5)); room = h - ice - this.head.offsetTop - this.head.offsetHeight - size * .13; U = min(w / mw, room / mh); }
    }
    /* A room not laid out yet has no size; a viewBox is never negative. */
    U = max(U, .2);
    const W = w / U, H = (h - ice) / U, a = from / U, D = a + (W - a - 390) * at; this.L = -D; this.R = W - D; this.T = -room / U; this.Top = -H;
    if (name !== "update") this.svg.setAttribute("viewBox", `${-D} ${-H} ${W} ${H}`); this.was = [w, h];
  }
  /* The room changed: a phone was turned, a window drawn wider. */
  room() { const [w, h] = this.was, f = this.field; if (f.offsetWidth !== w || abs(f.offsetHeight - h) > 90) { this.act = null; this.next = false; this.build(); } else if (f.offsetHeight !== h) this.edges(); }
  shift(names, dx) { for (const n of names) { this.parts[n].dx = dx; this.put(n, {}); } }
  part(n) { return this.parts[n]; }
  move(el, { x = 0, y = 0, r = 0, k = 0, s = 1, sx = s, sy = s, o }) {
    const [ox, oy] = el.origin ||= (el.dataset.o || "0 0").split(" ").map(Number), f = (v) => +v.toFixed(3);
    el.setAttribute("transform", `translate(${f(x + ox + (el.dx || 0))} ${f(y + oy)})${r ? ` rotate(${f(r)})` : ""}${k ? ` skewX(${f(-k)})` : ""}${sx !== 1 || sy !== 1 ? ` scale(${f(sx) || .001} ${f(sy) || .001})` : ""}${ox || oy ? ` translate(${-ox} ${-oy})` : ""}`);
    if (o !== undefined) { el.classList.remove("off"); el.setAttribute("opacity", f(o)); }
  }
  put(n, p) { this.move(this.parts[n], p); }
  line(n, d) { this.lines[n].setAttribute("d", d); }
  order(n, before) { const el = this.parts[n], to = before ? this.parts[before] : this.parts.bits; if (el.nextElementSibling !== to) to.before(el); }
  pool(n, count, tag, cls, attrs) { const g = this.parts[n]; g.replaceChildren(); return Array.from({ length: count }, (_, i) => { const e = document.createElementNS(NS, tag); e.setAttribute("class", cls); for (const [k, v] of Object.entries(attrs(i))) e.setAttribute(k, v); e.setAttribute("opacity", 0); g.append(e); return e; }); }
  say(n, text) { for (const e of this.svg.querySelectorAll(`[data-t="${n}"]`)) if (e.textContent !== String(text)) e.textContent = text; }
  label(text) { this.stage.setAttribute("aria-label", text); }
  once(key, fn) { if (!this.done.has(key)) { this.done.add(key); fn(); } }
  /* What the machine does to the headline. Never to a control. */
  jolt(a) { if (!this.quiet) { this.bump = a; this.bumpAt = this.age; } }
  play(act) { this.act = act; this.t = 0; this.rest = 0; this.done.clear(); act.f(0); if (this.plan?.name) this.label(this.plan.name()); }
  pose() { const [act, t] = this.plan.still(); this.act = null; act.f(t); this.bumpAt = -1; }
  press() { if (still.matches) return; if (this.act) this.next = true; else this.play(this.plan.press()); }
  step(ms) {
    if (still.matches) return; this.age += ms; if (byHand) this.pulse?.();
    if (this.act) {
      this.t += ms * (this.next ? 2.6 : 1); const act = this.act; act.f(min(this.t, act.d));
      if (this.t >= act.d) { this.act = null; act.end?.(); if (this.plan.name) this.label(this.plan.name()); const go = this.after || (this.next && this.plan.press); this.after = null; this.next = false; if (go) this.play(go()); }
    }
    const b = this.bumpAt < 0 ? 1 : (this.age - this.bumpAt) / 460; this.title.forEach((w, i) => { const u = b - i * .06; w.style.transform = u > 0 && u < 1 ? `translateY(${(-13 * this.bump * sin(u * PI * 3) * (1 - u) ** 2).toFixed(2)}px) rotate(${(this.bump * (i % 2 ? 1.6 : -1.6) * sin(u * PI * 4) * (1 - u) ** 2).toFixed(2)}deg)` : ""; });
  }
}

const live = new Set(); let last = 0, running = false;
const seen = new IntersectionObserver((list) => { for (const e of list) { const s = e.target.scene; if (!s) continue; if (e.isIntersecting) live.add(s); else live.delete(s); } wake(); }, { threshold: .15 });
const tick = (now) => { if (!live.size) { running = false; return; } const ms = min(40, now - last || 16); last = now; for (const s of live) s.step(ms); requestAnimationFrame(tick); }; // no frames come while the tab is hidden: the clock stands
const wake = () => { if (!running && live.size && !byHand) { running = true; last = 0; requestAnimationFrame(tick); } };
const sized = new ResizeObserver((list) => { for (const e of list) e.target.closest(".er")?.scene?.room(); });
const mount = (root) => { if (root.scene) return root.scene; const s = root.scene = new Scene(root); seen.observe(root); sized.observe(s.field); return s; };
const unmount = (root) => { const s = root.scene; if (s) { live.delete(s); seen.unobserve(root); sized.unobserve(s.field); s.off.abort(); root.scene = null; } };
/* The headline is measured again once its letters are here: it may have been set in the fallback. */
const remeasure = () => { for (const r of document.querySelectorAll(".er[data-scene]")) { const s = r.scene; if (!s) continue; const was = `${s.L} ${s.T}`; s.edges(); if (`${s.L} ${s.T}` !== was) { s.act = null; s.next = false; s.build(); } } };
if (document.fonts) { document.fonts.addEventListener("loadingdone", remeasure); document.fonts.load('900 100px "Scene Heading"').then(() => document.fonts.ready).then(remeasure, () => {}); }
still.addEventListener("change", () => { for (const r of document.querySelectorAll(".er[data-scene]")) if (r.scene) { r.scene.next = false; r.scene.calm(); if (still.matches) r.scene.pose(); else r.scene.play(r.scene.plan.arrive()); } });
const press = (root) => root.scene?.press();
globalThis.ErrorPages = { mount, unmount, press };
for (const r of document.querySelectorAll(".er[data-scene]")) mount(r);
})();
