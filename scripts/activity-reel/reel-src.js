// The Activity preview reel: a 9.93 second loop (298 frames at 30 fps) drawn on the 1024 x 576 canvas.
// The story is timed on a 12 second scale (draw(s)); a piecewise-linear warp maps play time to story time,
// so the repo's check (just under 10 s, Discord's preview limit) holds. window.frame(t) draws play time t.
// frame(T) equals frame(0), and draw(12) looks the same as draw(0). Nothing depends on wall time.
(() => {
  const { C } = Art;
  const T = 298 / 30;
  // Story knots (12 s scale) and where they fall in play time. The end hold is stretched, the rest tightened.
  const KS = [0, 1.5, 2.2, 4.0, 6.6, 9.3, 10.7, 11.5, 12];
  const KD = [0, 1.05, 1.6, 3.05, 5.05, 7.25, 8.45, 9.45, T];
  const pw = (from, to) => (v) => {
    let i = 0;
    while (i < from.length - 2 && v > from[i + 1]) i++;
    return (
      to[i] + ((v - from[i]) * (to[i + 1] - to[i])) / (from[i + 1] - from[i])
    );
  };
  const warp = pw(KD, KS),
    disp = pw(KS, KD);
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const seg = (t, a, b) => clamp((t - a) / (b - a));
  const lerp = (a, b, k) => a + (b - a) * k;
  const bez = (x1, y1, x2, y2) => {
    const cx = 3 * x1,
      bx = 3 * (x2 - x1) - cx,
      ax = 1 - cx - bx,
      cy = 3 * y1,
      by = 3 * (y2 - y1) - cy,
      ay = 1 - cy - by;
    const bx3 = (s) => ((ax * s + bx) * s + cx) * s,
      by3 = (s) => ((ay * s + by) * s + cy) * s;
    return (x) => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let lo = 0,
        hi = 1,
        s = x;
      for (let i = 0; i < 30; i++) {
        const v = bx3(s);
        if (Math.abs(v - x) < 1e-6) break;
        if (v < x) lo = s;
        else hi = s;
        s = (lo + hi) / 2;
      }
      return by3(s);
    };
  };
  const puckE = bez(0.2, 0.8, 0.2, 1); // the site's "puck on ice"
  const inOut = bez(0.45, 0, 0.55, 1);
  const $ = (id) => document.getElementById(id);
  const set = (el, a) => {
    for (const k in a) el.setAttribute(k, a[k]);
  };
  const r = Art.r;

  // ---------- Layout ----------
  const L = {
    W: 1024,
    cx: 512,
    truss: 10,
    banks: [92, 302, 512, 722, 932],
    bankW: 160,
    bankY: 38,
    seats0: 92,
    seats1: 214,
    y0: 262,
    y1: 470,
    blueU: 300,
    circleU: 80,
    dotU: 190,
  };
  const BASE = 2.6;
  const kAt = (y) => Art.depth(L, y, BASE);
  const PUB = `font-family="'Public Sans', sans-serif"`;

  // The game card (a Discord message), its count and facepile.
  const CARD = { w: 520, h: 338, x: 252, x2: 40, y: 119 };
  const PEOPLE = [
    ["K", C.glassS],
    ["R", C.slate],
    ["L", C.clockD],
    ["S", "#3F4147"],
    ["M", C.glassS],
    ["B", C.slate],
    ["T", C.clockD],
    ["J", "#3F4147"],
    ["N", C.glassS],
    ["O", C.slate],
    ["G", C.clockD],
    ["D", "#3F4147"],
  ];
  const TAP0 = 2.2,
    TAPG = 0.15;
  const pileX = (i) => 176 + i * 24,
    PILE_Y = 196;
  // The lineup panel and its six spots: goalie, the defence pair, the forward line.
  const RINK = { x: 590, y: 119, w: 400, h: 340 };
  const SLOTS = [
    [0.2, 0.5, 11, "Dee"],
    [0.41, 0.29, 8, "Nik"],
    [0.41, 0.71, 9, "Ola"],
    [0.62, 0.22, 0, "Kim"],
    [0.66, 0.5, 3, "Sam"],
    [0.62, 0.78, 7, "Jo"],
  ];
  const FLY0 = 4.9,
    FLYG = 0.16,
    FLYD = 0.5;
  // The lockup at the end.
  const LK = { cx: 512, cy: 246, h: 112 };

  const avatar = (letter, fill, rad, size) =>
    `<circle r="${rad}" fill="${fill}" stroke="#2B2D31" stroke-width="3"/><text y="${r(size * 0.36)}" font-size="${size}" font-weight="700" fill="${C.ice}" text-anchor="middle" ${PUB}>${letter}</text>`;

  const build = () => {
    let s = `<defs>${Art.defs()}<clipPath id="cnt"><rect x="0" y="-54" width="200" height="66"/></clipPath></defs>`;
    s += `<g id="arena">${Art.arena(L, { k: 0, on: [0, 0, 0, 0, 0], ids: true })}</g>`;

    // The play: the far nets and goalies stay put; five skaters and the puck move.
    s += `<g id="play" opacity="0">`;
    s +=
      Art.place(880, 382, kAt(382), 1, Art.net) +
      Art.place(860, 386, kAt(386), -1, Art.goalie("d"));
    for (const [id, team] of [
      ["W", "w"],
      ["D1", "d"],
      ["C", "w"],
      ["D2", "d"],
    ])
      s += `<g id="sk-${id}">${Art.skater(team, [0, 0], "both")}</g>`;
    s += `<g id="puck">${Art.puck()}</g></g>`;
    s += Art.near(L);
    s += `<rect id="dim" width="1024" height="576" fill="${C.rafters}" opacity="0"/>`;

    // Stage: the card, the lineup panel and the players flying between them.
    s += `<g id="stage" opacity="0">`;
    s += `<g id="card"><rect width="${CARD.w}" height="${CARD.h}" rx="8" fill="#2B2D31" stroke="#3F4147"/><rect width="5" height="${CARD.h}" rx="2" fill="${C.clock}"/>`;
    s += `<text x="28" y="58" font-size="32" font-weight="700" fill="${C.ice}" ${PUB}>Ice Owls vs Northshore</text>`;
    s += `<text x="28" y="94" font-size="21" font-weight="500" fill="#DBDEE1" ${PUB}>Thursday, December 17 at 9:30 PM</text>`;
    s += `<text x="28" y="124" font-size="18" font-weight="500" fill="${C.steel}" ${PUB}>Kirkland · Rink 2 · Locker room 3 · Dark jersey</text>`;
    s += `<rect x="28" y="146" width="${CARD.w - 56}" height="1" fill="#3F4147"/>`;
    // "In" and the rolling count
    s += `<g transform="translate(28 218)"><text font-size="64" fill="${C.ice}" ${Art.WORD}>In</text><g clip-path="url(#cnt)">`;
    s += `<g id="tens" transform="translate(54 0)">${["", "1"].map((d, i) => `<text x="15" y="${i * 66}" font-size="64" fill="${C.ice}" text-anchor="middle" ${Art.WORD}>${d}</text>`).join("")}</g>`;
    s += `<g id="units" transform="translate(54 0)">${[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((d, i) => `<text x="15" y="${i * 66}" font-size="64" fill="${C.ice}" text-anchor="middle" ${Art.WORD}>${d}</text>`).join("")}</g>`;
    s += `</g></g>`;
    s += PEOPLE.map(
      ([l, f], i) =>
        `<g id="pf${i}" transform="translate(${pileX(i)} ${PILE_Y}) scale(0)">${avatar(l, f, 16, 14)}</g>`,
    ).join("");
    s += `<text id="full" x="160" y="246" font-size="18" font-weight="600" fill="${C.clockL}" opacity="0" ${PUB}>Full lineup</text>`;
    s += `<rect id="btn-in" x="28" y="268" width="110" height="44" rx="6" fill="${C.clock}"/><text x="83" y="296" font-size="18" font-weight="600" fill="${C.ice}" text-anchor="middle" ${PUB}>In</text>`;
    s += `<rect x="148" y="268" width="110" height="44" rx="6" fill="${C.glassS}"/><text x="203" y="296" font-size="18" font-weight="600" fill="${C.ice}" text-anchor="middle" ${PUB}>Maybe</text>`;
    s += `<rect x="268" y="268" width="110" height="44" rx="6" fill="${C.glassS}"/><text x="323" y="296" font-size="18" font-weight="600" fill="${C.ice}" text-anchor="middle" ${PUB}>Out</text>`;
    s += `</g>`;
    s += `<g id="rinkp" opacity="0">${Art.halfRink(RINK.x, RINK.y, RINK.w, RINK.h)}`;
    s += SLOTS.map(([fx, fy, , name], j) => {
      const x = RINK.x + RINK.w * fx,
        y = RINK.y + RINK.h * fy;
      return (
        `<circle id="slot${j}" cx="${r(x)}" cy="${r(y)}" r="21" fill="${C.bench}" stroke="${C.steel}" stroke-width="2" stroke-dasharray="5 4"/>` +
        `<text id="name${j}" x="${r(x)}" y="${r(y + 42)}" font-size="16" font-weight="600" fill="${C.frost}" text-anchor="middle" opacity="0" ${PUB}>${name}</text>`
      );
    }).join("");
    s += `</g>`;
    s += SLOTS.map(
      ([, , p], j) =>
        `<g id="fly${j}" opacity="0"><g id="flys${j}">${avatar(PEOPLE[p][0], PEOPLE[p][1], 20, 17)}</g></g>`,
    ).join("");
    s += `</g>`;

    // The lockup: four bars that slide in, the word, the line under it.
    const ls = LK.h / 15,
      lx = LK.cx - 32.5 * ls,
      ly = LK.cy - LK.h / 2;
    s += `<g id="lock" opacity="0"><g transform="translate(${r(lx)} ${r(ly)}) scale(${r(ls * 1000) / 1000})">${Art.markBars(C.ice, C.clock, ["b0", "b1", "b2", "b3"])}</g>`;
    s += Art.word(
      lx + 18.595 * ls,
      ly + 12 * ls,
      15 * ls,
      C.ice,
      "start",
      "lword",
    );
    s += `<text id="tag" x="512" y="384" font-size="31" font-weight="600" fill="${C.frost}" text-anchor="middle" ${PUB}>Run your hockey team from Discord</text></g>`;
    $("reel").innerHTML = s;
  };

  // ---------- The play ----------
  const P0 = 6.6;
  const SHOT = 1.85,
    GOAL = 2.15;
  const NET = { x: 880, y: 382 };
  // The carrier rushes in from the left, shoots at SHOT and glides to a stop.
  const cX = (P) =>
    P <= SHOT
      ? -60 + 380 * P
      : -60 + 380 * SHOT + 95 * (1 - Math.exp(-4 * (P - SHOT)));
  const SK = {
    W: {
      y: 318,
      team: "w",
      x: (P) => cX(P) - 90 + (P > GOAL ? 40 * seg(P, GOAL, GOAL + 0.8) : 0),
      f: 1,
      up: GOAL + 0.12,
      period: 0.42,
      phase: 0.13,
    },
    D1: {
      y: 362,
      team: "d",
      x: (P) => Math.min(cX(P) + 220 - 60 * P, 800),
      f: -1,
      period: 0.52,
      phase: 0.3,
      amp: 15,
    },
    C: { y: 404, team: "w", x: cX, f: 1, up: GOAL, period: 0.4, phase: 0 },
    D2: {
      y: 448,
      team: "d",
      x: (P) => cX(P) - 150 + 15 * P,
      f: 1,
      period: 0.4,
      phase: 0.07,
    },
  };
  const blade = (id, P) => {
    const s = SK[id],
      k = kAt(s.y);
    return [s.x(P) + 31 * k * s.f, s.y - 1, k];
  };
  const puckAt = (P) => {
    const hop = (a, b, A, B) => {
      const e = puckE(seg(P, A, B));
      return [lerp(a[0], b[0], e), lerp(a[1], b[1], e), lerp(a[2], b[2], e)];
    };
    if (P < 0.7) return blade("C", P);
    if (P < 0.9) return hop(blade("C", 0.7), blade("W", 0.9), 0.7, 0.9);
    if (P < 1.3) return blade("W", P);
    if (P < 1.5) return hop(blade("W", 1.3), blade("C", 1.5), 1.3, 1.5);
    if (P < SHOT) return blade("C", P);
    const tgt = [NET.x + 22, NET.y - 3, kAt(NET.y)];
    return hop(blade("C", SHOT), tgt, SHOT, GOAL);
  };

  const draw = (t) => {
    // Lights: on centre-out from 0.25, off outside-in from 9.3.
    const onAt = [0.65, 0.45, 0.25, 0.45, 0.65],
      offAt = [9.3, 9.42, 9.54, 9.42, 9.3];
    onAt.forEach((a, i) => {
      set($(`bank${i}`), { fill: t >= a && t < offAt[i] ? C.ice : C.glass });
    });
    const k = inOut(seg(t, 0.75, 1.25)) * (1 - inOut(seg(t, 9.35, 9.85)));
    const tn = Art.sheetTones(k);
    set($("ice"), { fill: tn.ice });
    set($("kick"), { fill: tn.kick });
    set($("rim"), { fill: tn.rim });
    set($("blue"), { fill: tn.line });
    set($("circle"), { stroke: tn.line });
    set($("dots"), { fill: tn.dot });
    set($("centre"), { fill: tn.centre });

    // Dim the arena behind the card and lineup, and behind the lockup.
    const dim =
      0.72 * puckE(seg(t, 1.45, 1.9)) * (1 - inOut(seg(t, 6.65, 7.05))) +
      0.85 * inOut(seg(t, 9.3, 9.8)) * (1 - inOut(seg(t, 11.55, 12)));
    set($("dim"), { opacity: r(dim) });

    // The card posts, teammates tap In, the lineup fills.
    const enter = puckE(seg(t, 1.5, 2.0)),
      exit = inOut(seg(t, 6.6, 7.0));
    set($("stage"), {
      opacity: r(
        t < 1.5 || t > 7.0 ? 0 : Math.min(1, seg(t, 1.5, 1.75)) * (1 - exit),
      ),
      transform: `translate(0 ${r(24 * exit)})`,
    });
    const cx = lerp(CARD.x, CARD.x2, puckE(seg(t, 4.4, 4.9)));
    set($("card"), {
      transform: `translate(${r(cx)} ${r(CARD.y + 40 * (1 - enter))})`,
    });
    let n = 0;
    for (let i = 0; i < 12; i++) if (t >= TAP0 + i * TAPG) n = i + 1;
    const p = n
      ? n -
        1 +
        puckE(seg(t, TAP0 + (n - 1) * TAPG, TAP0 + (n - 1) * TAPG + 0.12))
      : 0;
    const tensP = clamp(p - 9);
    set($("units"), {
      transform: `translate(${r(54 + 30 * tensP)} ${r(-66 * (p >= 10 ? p - 10 : p))})`,
    });
    set($("tens"), { transform: `translate(54 ${r(-66 * tensP)})` });
    for (let i = 0; i < 12; i++) {
      const sc = puckE(seg(t, TAP0 + i * TAPG, TAP0 + i * TAPG + 0.18));
      set($(`pf${i}`), {
        transform: `translate(${pileX(i)} ${PILE_Y}) scale(${r(sc)})`,
      });
    }
    const flash =
      n && t - (TAP0 + (n - 1) * TAPG) < 0.09 && t < TAP0 + 12 * TAPG;
    set($("btn-in"), { fill: flash ? C.clockD : C.clock });
    set($("full"), { opacity: r(puckE(seg(t, 4.05, 4.3))) });
    const pin = puckE(seg(t, 4.45, 4.95));
    set($("rinkp"), {
      opacity: r(seg(t, 4.45, 4.6)),
      transform: `translate(${r(460 * (1 - pin))} 0)`,
    });
    SLOTS.forEach(([fx, fy, pi], j) => {
      const s0 = FLY0 + j * FLYG,
        e = puckE(seg(t, s0, s0 + FLYD)),
        landed = t >= s0 + FLYD;
      const a = [cx + pileX(pi), CARD.y + PILE_Y],
        b = [RINK.x + RINK.w * fx, RINK.y + RINK.h * fy];
      const c = [(a[0] + b[0]) / 2, Math.min(a[1], b[1]) - 130];
      const x = (1 - e) ** 2 * a[0] + 2 * (1 - e) * e * c[0] + e * e * b[0],
        y = (1 - e) ** 2 * a[1] + 2 * (1 - e) * e * c[1] + e * e * b[1];
      const pop = landed
        ? 1 + 0.14 * (1 - puckE(seg(t, s0 + FLYD, s0 + FLYD + 0.22)))
        : lerp(0.8, 1, e);
      set($(`fly${j}`), {
        opacity: t >= s0 ? 1 : 0,
        transform: `translate(${r(x)} ${r(y)})`,
      });
      set($(`flys${j}`), { transform: `scale(${r(pop)})` });
      set(
        $(`slot${j}`),
        landed
          ? { stroke: C.clock, "stroke-width": 3, "stroke-dasharray": "none" }
          : { stroke: C.steel, "stroke-width": 2, "stroke-dasharray": "5 4" },
      );
      set($(`name${j}`), {
        opacity: r(puckE(seg(t, s0 + FLYD, s0 + FLYD + 0.2))),
      });
    });

    // The play: a rush, two passes, a shot, a goal and a celly.
    const P = t - P0;
    set($("play"), {
      opacity:
        t < P0 || t > 9.9
          ? 0
          : r(seg(t, P0, P0 + 0.2) * (1 - seg(t, 9.7, 9.9))),
    });
    for (const id in SK) {
      const s = SK[id],
        kk = kAt(s.y),
        x = s.x(P);
      const glide = s.up !== undefined ? seg(P, s.up, s.up + 0.4) : 0;
      const amp = (s.amp || 24) * (1 - 0.7 * glide);
      const a =
        amp * Math.sin((2 * Math.PI * (Math.max(P, 0) + s.phase)) / s.period);
      const g = $(`sk-${id}`);
      set(g, {
        transform: `translate(${r(x)} ${s.y}) scale(${r(kk * s.f * 1000) / 1000} ${r(kk * 1000) / 1000})`,
      });
      const legs = g.querySelectorAll(".lg");
      set(legs[0], { transform: `rotate(${r(a)})` });
      set(legs[1], { transform: `rotate(${r(-a)})` });
      const up = s.up !== undefined && P >= s.up;
      g.querySelector(".arm").style.display = up ? "none" : "";
      g.querySelector(".up").style.display = up ? "" : "none";
    }
    const [px, py, pk] = puckAt(Math.max(P, 0));
    set($("puck"), {
      transform: `translate(${r(px)} ${r(py)}) scale(${r(pk * 1000) / 1000})`,
    });

    // The lockup builds: bars slide in, green last; the word rises; the line follows.
    const out = 1 - seg(t, 11.5, 11.8);
    set($("lock"), { opacity: t < 9.6 ? 0 : r(out) });
    for (let i = 0; i < 4; i++) {
      const e = puckE(seg(t, 9.65 + 0.09 * i, 9.65 + 0.09 * i + 0.45));
      set($(`b${i}`), {
        transform: `translate(${r(-6 * (1 - e))} 0)`,
        opacity: r(seg(t, 9.65 + 0.09 * i, 9.65 + 0.09 * i + 0.2)),
      });
    }
    const we = puckE(seg(t, 9.95, 10.45));
    set($("lword"), {
      transform: `translate(0 ${r(18 * (1 - we))})`,
      opacity: r(we),
    });
    const te = puckE(seg(t, 10.25, 10.7));
    set($("tag"), {
      transform: `translate(0 ${r(14 * (1 - te))})`,
      opacity: r(te),
    });
  };

  const frame = (t) => draw(warp(((t % T) + T) % T));

  build();
  window.frame = frame;
  window.REEL = { T, draw, disp };
  const params = new URLSearchParams(location.search);
  if (params.has("render")) {
    frame(0);
    return;
  }
  if (params.has("t")) {
    frame(+params.get("t"));
    return;
  }
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    draw(10.8);
    return;
  }
  document.fonts.ready.then(() => {
    const start = performance.now();
    const tick = (now) => {
      frame(((now - start) / 1000) % T);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
})();
