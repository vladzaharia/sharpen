// The crossing and the closing play share the same skaters, including their knee, hip and stick pivots.
// The legacy review loops the game. The homepage plays it once and leaves the goal light on.
export function skating(ink = (value) => value) {
  // Flat figures drawn facing right with the skates at 0,0; the stick blade runs from x 19 to 26 on the ice.
  const TEAM = {
    w: {
      jersey: "#F2F5F4",
      trim: "#169B88",
      line: "#8E9AA5",
      pants: "#2C353F",
      helmet: "#F2F5F4",
      socks: "#F2F5F4",
      stick: "#1F262E",
    },
    d: {
      jersey: "var(--skater-sweater, #46515C)",
      trim: "var(--skater-stripe, #8E9AA5)",
      line: "#0F161C",
      pants: "#1F262E",
      helmet: "#2C353F",
      socks: "#2C353F",
      stick: "#1F262E",
    },
  };
  // On the night strip the dark gear and the sticks take lighter tones so every figure reads.
  TEAM.W = { ...TEAM.w, pants: "#46515C", stick: "#8E9AA5" };
  TEAM.D = {
    ...TEAM.d,
    trim: "var(--skater-stripe, #C3CCD3)",
    line: "#8E9AA5",
    pants: "#2C353F",
    helmet: "#46515C",
    stick: "#8E9AA5",
  };
  // A limb: a hairline in the team's line tone under a round-capped fill.
  const limb = (d, c, w, t) =>
    `<path d="${d}" fill="none" stroke="${t.line}" stroke-width="${w + 1}" stroke-linecap="round" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const skate = `<path d="M-3.6 2.6V-1.6L-4.4 -3.4Q-3.4 -4.2 -2 -2.6L1.6 -2.4Q2 -0.4 3.2 0.2Q5 .8 4.9 2.6Z" fill="#1F262E"/><path d="M-3.4 2.6H4.2L3.4 4.2H-2.8Z" fill="#8E9AA5"/><path d="M-4 4.6H4.4Q5.3 4.6 5.2 3.6" fill="none" stroke="#2C353F" stroke-width="1"/>`;
  // A leg hangs from the hip: the thigh turns at the hip (.lg), the shin and skate at the knee (.kn).
  // Rest angles give the still frame a stride: one leg pushing back, one recovering under the body.
  const leg = (t, a, b, still) =>
    `<g transform="translate(-3 -22)"><g${still ? "" : ' class="lg"'} transform="rotate(${a})"><g transform="translate(6 8)"><g${still ? "" : ' class="kn"'} transform="rotate(${b})"><g transform="translate(-3.5 9)">${skate}</g>${limb("M0 0L-2.9 7.4", t.socks, 4.2, t)}<path d="M-1.1 2.9L-1.7 4.4" stroke="${t.trim}" stroke-width="4.2"/></g></g>${limb("M6 8L4.5 6", t.socks, 4.2, t)}<path d="M2 -4.6L7.4 2.8Q7.6 3.6 6.8 4.2L1.6 7.6Q.8 8 .2 7.4Q-3 4.8 -4.8 1Q-4 -4 2 -4.6Z" fill="${t.pants}" stroke="${t.line}" stroke-width=".8"/></g></g>`;
  // The stride: [offset, hip, knee] in degrees, a push back with the knee opening, then a low recovery.
  const STRIDE = [
    [0, -13, 0],
    [0.22, 25, -8],
    [0.45, 67, -43],
    [0.65, 37, -3],
    [0.85, -3, 7],
    [1, -13, 0],
  ];
  // A scorer celebrates in a glide: skates flat under the body, torso up, arms raised in a V. The stick is held
  // up in one glove, the near one (hand 0) or the far one (hand 1), and the other glove is a raised fist.
  const skaterArt = (team, hand = 0, raisedPose = false) => {
    const t = TEAM[team];
    const glove = (x, y, r) =>
      `<rect x="-2" y="-1.7" width="4" height="3.4" rx="1.2" fill="${t.pants}" stroke="${t.line}" stroke-width=".6" transform="translate(${x} ${y}) rotate(${r})"/>`;
    const stick = (d, blade) =>
      `<path d="${d}" stroke="${t.stick}" stroke-width="1.5" stroke-linecap="round"/><path d="${blade}" fill="${t.stick}"/>`;
    const raised = (x, y, dir) =>
      stick(
        `M${x - dir * 2.4} ${y + 3}L${x + dir * 19.2} ${y - 23.2}`,
        `M${x + dir * 18.8} ${y - 24.2}L${x + dir * 23.8} ${y - 23.2}L${x + dir * 23.4} ${y - 21.6}L${x + dir * 19.2} ${y - 22.2}Z`,
      );
    // A band of trim across the forearm, as on the jersey sleeve.
    const band = (d) =>
      `<path d="${d}" stroke="${t.trim}" stroke-width="3.8"/>`;
    // The upper body leans about 40 degrees from the hip; the helmet sits up on the shoulders, cage looking ahead.
    const torso = `<path d="M-5.1 -25.9Q-5.4 -32.4 2.4 -36Q5 -38.2 8.6 -36.2Q10.4 -34.6 9.5 -32.9Q8.6 -27.4 7.6 -27.2Q5.6 -23.6 .7 -20.7Q-3 -22.2 -5.1 -25.9Z" fill="${t.jersey}" stroke="${t.line}" stroke-width=".8"/><path d="M-4.6 -26.5L1.2 -21.3L2.1 -22.3L-3.6 -27.5Z" fill="${t.trim}"/>`;
    const helmet = `<path d="M7.4 -37.4C6.8 -42.6 11 -44.8 14 -43.2Q15.4 -42.4 15.4 -40.6L11.8 -40L11.4 -37Q9 -36.2 7.4 -37.4Z" fill="${t.helmet}" stroke="${t.line}" stroke-width=".8"/><path d="M15.4 -40.6Q15.8 -37.2 14 -35.8Q12.4 -35.4 11.4 -37L11.8 -40Z" fill="#1F262E"/><path d="M15.4 -40.6Q15.8 -37.2 14 -35.8M13.6 -40.4L13.2 -35.6" fill="none" stroke="#C3CCD3" stroke-width=".7"/>`;
    const far = "M-.8 -36.6L-5 -41.2L-5.6 -48";
    return `<g class="arm"${raisedPose ? ' opacity="0"' : ""}>${leg(t, -8, 2)}<path d="M-8.6 -21.6Q-9 -27.4 -3 -27.6L2.6 -25.4L2.2 -19.6Q-4 -16.2 -8.6 -21.6Z" fill="${t.pants}" stroke="${t.line}" stroke-width=".8"/>${leg(t, 45, -28)}</g>
      <g class="up"${raisedPose ? "" : ' opacity="0"'}><g transform="translate(-1 -.4)">${leg(t, 6, -4, 1)}</g><path d="M-8.6 -21.6Q-9 -27.4 -3 -27.6L2.6 -25.4L2.2 -19.6Q-4 -16.2 -8.6 -21.6Z" fill="${t.pants}" stroke="${t.line}" stroke-width=".8"/><g transform="translate(1 .7)">${leg(t, -4, 8, 1)}</g></g>
      <g class="arm"${raisedPose ? ' opacity="0"' : ""}>${limb("M5.6 -33L1.6 -28.4L2.2 -24", t.jersey, 3.8, t)}${band("M1.75 -27.4L1.95 -25.9")}${torso}${helmet}${stick("M.9 -24.3L22.6 -1.6", "M21.8 -2.6Q22.2 -.1 24.4 -.1H29.6Q30.4 -.2 30.1 -1.3L29.7 -1.9H24.8Z")}${glove(2, -23, 46)}${limb("M7 -32.4L10.2 -24.4L10 -17.4", t.jersey, 3.8, t)}${band("M10.15 -23.2L10.1 -21.6")}${glove(9.8, -15.3, 46)}</g>
      <g class="up"${raisedPose ? "" : ' opacity="0"'}>${hand ? raised(-5.6, -48, -1) : ""}${limb(far, t.jersey, 3.8, t)}${glove(-5.6, -48, hand ? 40 : -10)}<g transform="rotate(-32 -3 -22)">${torso}</g><g transform="translate(-9 -5.6)">${helmet}</g>${limb("M0 -36.4L6 -40L8.4 -47", t.jersey, 3.8, t)}${hand ? "" : raised(8.4, -47, 1)}${glove(8.4, -47, hand ? 10 : -40)}</g>`;
  };
  // The goalie: his stance (.arm), the butterfly he drops into on a shot (.up), and, beaten, standing
  // slumped with his head down and the stick loose (.low). Both hold a goalie stick:
  // a short shaft above the blocker, a wide paddle down to the ice, and a long, tall blade.
  const goalieArt = (team, raisedPose = false) => {
    const t = TEAM[team];
    const o = `stroke="${t.line}" stroke-width=".8"`;
    const pad = `<path d="M-2.6 -.4H6.6Q8.4 -.6 8.3 -2.6L9.4 -11.4Q11.6 -12.4 11.4 -15Q11.2 -17.4 9.4 -17.8L8.6 -22Q4.4 -23.2 1.4 -21.4L.4 -15L-2.8 -3Z" fill="${t.jersey}" ${o}/><path d="M-.6 -9.6H9.2M.6 -15.4H9.4" stroke="${t.trim}" stroke-width="1.4"/><path d="M9.4 -11.4Q8 -13.6 9.4 -17.8" fill="none" ${o}/>`;
    // A pad down on the ice in the butterfly: knee roll at the front, the pad flared out along the ice.
    const flat = `<path d="M-9.6 0H10.6Q12.6 0 12.4 -2.4L11.6 -8.4Q11 -10.8 8.4 -10.6L-6.4 -8.8Q-9.6 -8.4 -10 -5.6Z" fill="${t.jersey}" ${o}/><path d="M-4 -9.2V0M3.4 -10V0" stroke="${t.trim}" stroke-width="1.4"/><path d="M8.4 -10.6Q7 -5.6 8.6 0" fill="none" ${o}/>`;
    const pants = `<path d="M-9.4 -19.6Q-10.4 -26.6 -3.4 -27.4L4.6 -26L6.4 -19.4Q-1.6 -15.2 -9.4 -19.6Z" fill="${t.pants}" ${o}/>`;
    const helmet = `<path d="M1 -38.2C.4 -43.2 4.8 -45.4 8 -43.6Q10 -42.6 10.2 -40.4L9.6 -36.2Q8.4 -34.2 6.4 -34.4L3.6 -35.6Q1.4 -36 1 -38.2Z" fill="${t.helmet}" ${o}/><path d="M6.8 -41.4L10.2 -40.4L9.6 -36.2Q8.4 -34.2 6.4 -34.4Z" fill="#1F262E"/><path d="M6.8 -41.4L10.2 -40.4L9.6 -36.2Q8.4 -34.2 6.4 -34.4M8.6 -40.9L8 -34.6M6.8 -38H9.9" fill="none" stroke="#C3CCD3" stroke-width=".7"/><path d="M6.4 -34.4L8.2 -34.6L7.8 -32.2L6.4 -32.4Z" fill="#C3CCD3"/>`;
    const upper = `${limb("M2.6 -33L10.8 -26", t.jersey, 5, t)}
      <path d="M11.4 -21.4L11.4 -28.6Q12.8 -32.4 17 -31.4Q19.8 -30.2 19 -26.4L18 -21.4Q14.4 -19.2 11.4 -21.4Z" fill="${t.jersey}" ${o}/><path d="M11.4 -23.6Q14.6 -22.6 18.4 -24" fill="none" stroke="${t.trim}" stroke-width="1.6"/><path d="M15.4 -31.2Q17.6 -28.4 16.4 -25.2" fill="none" ${o}/>
      <path d="M-7.8 -24.4Q-9.4 -34.4 -3 -38.4Q3 -41 8.4 -37Q10.4 -35 9.6 -31.2L8.4 -23.6Q0 -21.4 -7.8 -24.4Z" fill="${t.jersey}" ${o}/><path d="M-7.6 -26.6Q0 -23.6 8.6 -25.6" fill="none" stroke="${t.trim}" stroke-width="1.6"/>
      ${helmet}
      ${limb("M3.6 -32.8L7 -26.6L9.6 -20", t.jersey, 5, t)}`;
    const blocker = (x, y) =>
      `<rect x="-2.6" y="-4" width="5.2" height="8" rx="1" fill="${t.jersey}" ${o} transform="translate(${x} ${y}) rotate(-14)"/><path d="M-2.6 -1.2H2.6" stroke="${t.trim}" stroke-width="1.2" transform="translate(${x} ${y}) rotate(-14)"/>`;
    const blade = `<path d="M14.6 -2.8L15 0H28Q29 0 28.8 -1.3L28.4 -2.8Z" fill="${t.stick}"/>`;
    const stance = `<path d="M10.4 -28.4L12.4 -18" stroke="${t.stick}" stroke-width="1.4" stroke-linecap="round"/><path d="M11.2 -18.6L13.8 -19L17.6 -2.6L14.6 -2.2Z" fill="${t.stick}"/>${blade}`;
    const down = `<path d="M9.6 -16.4L12.2 -8.4" stroke="${t.stick}" stroke-width="1.4" stroke-linecap="round"/><path d="M11 -9L13.6 -9.6L17.6 -2.6L14.6 -2Z" fill="${t.stick}"/>${blade}`;
    return `<g class="arm"${raisedPose ? ' opacity="0"' : ""}><path d="M-4.8 .2H5.4" stroke="#2C353F" stroke-width="1"/><g transform="translate(-3 -.6)">${pad}</g>
      ${pants}${pad}${upper}${stance}${blocker(11.4, -19.6)}</g>
      <g class="up"${raisedPose ? "" : ' opacity="0"'}><path d="M-10 .2H12" stroke="#2C353F" stroke-width="1"/><g transform="translate(-3 -1.2)">${flat}</g>
      <g transform="translate(1 11)">${pants}</g>${flat}<g transform="translate(1 11)">${upper}</g>${down}${blocker(12.4, -8.6)}</g>
      <g class="low" opacity="0"><path d="M-4.8 .2H5.4" stroke="#2C353F" stroke-width="1"/><g transform="translate(-3 -1)">${pad}</g>
      <g transform="translate(0 -1.4)">${pants}</g>${pad}<g transform="translate(0 -1.4) rotate(14 -1 -24)">${upper.replace(helmet, `<g transform="rotate(34 5 -35)">${helmet}</g>`)}</g>
      <path d="M8.6 -21.4L18.4 -2.4" stroke="${t.stick}" stroke-width="1.4" stroke-linecap="round"/><path d="M14 -10.6L16.2 -11.4L19.8 -2.8L17 -2.2Z" fill="${t.stick}"/><path d="M16.8 -2.8L17.2 0H29.4Q30.4 0 30.2 -1.3L29.8 -2.8Z" fill="${t.stick}"/>${blocker(8.4, -20.6)}</g>`;
  };
  // A net from the side: the post and the crossbar's end at the mouth, the top shelf running back,
  // the frame curving down to the base, mesh between. The mouth is at x 0 and the net runs back along +x.
  const netArt = (() => {
    const back = (y) => 8 + 17 * Math.sqrt(1 - (y / 30) ** 2);
    const mesh =
      [5, 10, 14, 18, 22]
        .map(
          (x) =>
            `M${x} ${x <= 8 ? -30 : (-30 * Math.sqrt(1 - ((x - 8) / 17) ** 2)).toFixed(1)}V0`,
        )
        .join("") +
      [-7, -14, -21, -27].map((y) => `M0 ${y}H${back(y).toFixed(1)}`).join("");
    return `<path d="M0 0V-30H8A17 30 0 0 1 25 0Z" fill="#F2F5F4" fill-opacity=".7"/><path d="${mesh}" stroke="#C3CCD3" stroke-width=".8"/><path d="M1 -1.4H22" stroke="#DCE3E5" stroke-width="2.4"/><path d="M0 -30H8A17 30 0 0 1 25 0H0" fill="none" stroke="#8E9AA5" stroke-width="1.6"/><path d="M0 0V-30" stroke="#8E9AA5" stroke-width="2.6"/><circle cy="-30" r="1.7" fill="#8E9AA5"/>`;
  })();
  // A puck from the side: a short black cylinder, its top face catching the light.
  const puckArt = (edge = "") =>
    `<path d="M-3.4 -1.2V.4A3.4 1 0 0 0 3.4 .4V-1.2Z" fill="#0F161C" ${edge}/><ellipse cy="-1.2" rx="3.4" ry="1" fill="#2C353F" ${edge}/>`;
  const svgEl = (parent, html, cls) => {
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    if (cls) g.setAttribute("class", cls);
    // Only the local player, puck and net paths below enter this group.
    g.innerHTML = ink(html);
    parent.append(g);
    return g;
  };
  const anims = (set, el, frames, opts) => {
    const a = el.animate(frames, opts);
    set.push(a);
    return a;
  };
  // Strides alternate: the second leg runs half a stride behind the first. A stride takes two beats of ms.
  const stride = (set, g, ms, ph = 0) =>
    g.querySelectorAll(".lg").forEach((l, i) => {
      const opts = {
        duration: 2 * ms,
        iterations: Infinity,
        easing: "linear",
        delay: -(i * ms + ph),
      };
      anims(
        set,
        l,
        STRIDE.map(([offset, a]) => ({ offset, transform: `rotate(${a}deg)` })),
        opts,
      );
      anims(
        set,
        l.querySelector(".kn"),
        STRIDE.map(([offset, , b]) => ({
          offset,
          transform: `rotate(${b}deg)`,
        })),
        opts,
      );
    });

  function crossing(root = document, single = false) {
    // ---- The pack crossing the Sharpening line ----
    const strip = root.querySelector(".crossing svg");
    const pack = strip.querySelector(".pack");
    // A rush, not a row: the dark chaser, the trailer, the carrier with a winger wide in the far lane,
    // and a dark defender racing back ahead of the carrier. [team, x, feet y, facing, scale, stride phase]
    const crew = [
      ["D", 0, 47, 1, 0.95, 0],
      ["W", 92, 46, 1, 0.9, 140],
      ["W", 252, 41, 1, 0.76, 260],
      ["W", 196, 48, 1, 1, 70],
      ["D", 330, 45, 1, 0.88, 200],
    ];
    const crewEls = crew.map(([team, x, y, f, k]) => {
      const g = svgEl(pack, skaterArt(team));
      g.setAttribute("transform", `translate(${x} ${y}) scale(${f * k} ${k})`);
      return g;
    });
    const packPuck = svgEl(pack, puckArt('stroke="#C3CCD3" stroke-width=".8"'));
    // Each white skater's blade: carrier, winger, trailer.
    const bladeAt = (i) => [crew[i][1] + 26 * crew[i][4], crew[i][2] - 1];
    const blades = { c: bladeAt(3), w: bladeAt(2), t: bladeAt(1) };
    // Carrier to the wide winger, back to the carrier, then a drop pass to the trailer.
    const passes = [
      [0, "c"],
      [0.2, "c"],
      [0.27, "w"],
      [0.44, "w"],
      [0.5, "c"],
      [0.68, "c"],
      [0.76, "t"],
      [1, "t"],
    ];
    packPuck.setAttribute(
      "transform",
      `translate(${blades.c[0]} ${blades.c[1]})`,
    );
    const crossOn = () => {
      const set = [];
      const box = strip.getBoundingClientRect();
      const w = single ? (box.width * 53) / Math.max(1, box.height) : box.width;
      if (single) strip.setAttribute("viewBox", `0 0 ${w} 53`);
      const speed = single ? (w < 580 ? 188 : 220) : 170;
      const ms = Math.round(((w + 440) * 1000) / speed);
      anims(
        set,
        pack,
        [
          { transform: "translateX(-400px)" },
          { transform: `translateX(${w + 40}px)` },
        ],
        { duration: ms, easing: "linear", fill: "both" },
      );
      const frames = [];
      passes.forEach(([o, k], i) => {
        frames.push({
          offset: o,
          transform: `translate(${blades[k][0]}px, ${blades[k][1]}px)`,
        });
        const next = passes[i + 1];
        // A carried puck wobbles on the blade; a pass travels straight.
        if (next && next[1] === k && next[0] - o > 0.08)
          for (let u = o + 0.03; u < next[0] - 0.01; u += 0.03)
            frames.push({
              offset: u,
              transform: `translate(${blades[k][0] + (Math.round(u * 100) % 6 < 3 ? 3 : -2)}px, ${blades[k][1]}px)`,
            });
      });
      anims(set, packPuck, frames, {
        duration: ms,
        easing: "linear",
        fill: "both",
      });
      for (const [i, g] of crewEls.entries()) stride(set, g, 360, crew[i][5]);
      // The pack crosses once and is gone: it never comes back to rest part-way on the strip.
      set[0].finished.then(
        () => {
          pack.setAttribute("visibility", "hidden");
          for (const a of set) a.cancel();
        },
        () => {},
      );
      return set;
    };
    // Off-stage left until the crossing starts.
    pack.setAttribute("transform", "translate(-400 0)");
    const packStill = () => {
      pack.setAttribute(
        "transform",
        `translate(${Math.round((strip.getBoundingClientRect().width - 346) / 2) + 10} 0)`,
      );
    };

    return { packStill, crossOn };
  }
  function game(root = document, single = false) {
    // ---- The end of the page: two plays from the same faceoff ----
    const play = root.querySelector("#play");
    const narrow = !single && innerWidth < 600;
    const S = 1.3;
    const cam = root.querySelector(".benchview .cam");
    if (narrow) cam.ownerSVGElement.setAttribute("viewBox", "0 140 1440 220");
    const depth = (y) => S * (0.84 + (y - 240) * 0.0035);
    const atT = (keys, t) => {
      for (let i = 1; i < keys.length; i++) {
        const a = keys[i - 1];
        const b = keys[i];
        if (t <= b[0]) {
          const u = b[0] === a[0] ? 1 : (t - a[0]) / (b[0] - a[0]);
          return [1, 2, 3].map((j) => a[j] + (b[j] - a[j]) * u);
        }
      }
      return keys.at(-1).slice(1);
    };
    const blade = (keys, t) => {
      const [x, y, f] = atT(keys, t);
      return [x + Math.sign(f) * 27 * depth(y), y - 0.5];
    };
    // Reset formation: a faceoff at centre ice. Every play starts and ends here.
    // Goalies stand at the top of the crease, just out from the goal line.
    const R = {
      ww: [650, 246, 1],
      dd: [880, 240, -1],
      wg: [197, 266, 1],
      dg: [1243, 266, -1],
      wc: [684, 274, 1],
      dc: [756, 274, -1],
      wd: [600, 306, 1],
      dw: [828, 308, -1],
    };
    const A = 11;
    const B = 9;
    const T = A + B;
    const track = (name, ...keys) => [
      [0, ...R[name]],
      ...keys,
      [null, ...R[name]],
    ];
    // Play A: White win the draw, a drop pass, a shot the goalie drops on a beat late. It stays in; sticks up,
    // then everyone glides back to centre for a fresh puck.
    const playA = {
      ww: track(
        "ww",
        [0.6, 650, 246, 1],
        [0.9, 656, 246, 1],
        [2.6, 800, 242, 1],
        [4, 930, 240, 1],
        [5.6, 1060, 244, 1],
        [6.8, 1150, 246, 1],
        [7.8, 1160, 244, 1],
        [8.7, 1100, 300, -1],
        [9.9, 840, 304, -1],
        [10.4, 720, 280, -1],
      ),
      dd: track(
        "dd",
        [0.6, 840, 246, -1],
        [3, 1000, 244, -1],
        [5, 1110, 242, -1],
        [6.4, 1130, 240, -1],
        [8, 1070, 238, -1],
        [10, 900, 242, -1],
      ),
      wg: track("wg", [5, 214, 263, 1], [8, 212, 268, 1]),
      dg: track(
        "dg",
        [5.4, 1243, 266, -1],
        [6, 1241, 267, -1],
        [7.8, 1241, 267, -1],
        [8.4, 1243, 266, -1],
      ),
      wc: track(
        "wc",
        [0.6, 684, 274, 1],
        [2.4, 830, 270, 1],
        [4.4, 980, 266, 1],
        [6.1, 1140, 268, 1],
        [6.6, 1170, 264, 1],
        [7.6, 1182, 258, 1],
        [8.4, 1110, 306, -1],
        [9.6, 800, 316, -1],
        [10.3, 660, 300, -1],
      ),
      dc: track(
        "dc",
        [0.6, 756, 274, -1],
        [1.3, 756, 258, 1],
        [3, 850, 254, 1],
        [5, 960, 288, 1],
        [6.4, 1030, 290, 1],
        [8, 1010, 288, 1],
        [9.4, 930, 284, -1],
      ),
      wd: track(
        "wd",
        [1.5, 680, 304, 1],
        [4, 820, 278, 1],
        [6.2, 980, 280, 1],
        [6.9, 1100, 284, 1],
        [7.9, 1130, 280, 1],
        [8.8, 1000, 310, -1],
        [10, 760, 314, -1],
      ),
      dw: track(
        "dw",
        [0.8, 846, 312, 1],
        [3, 830, 320, 1],
        [5.6, 880, 318, 1],
        [7, 900, 318, 1],
        [9, 860, 316, -1],
      ),
    };
    // Play B: Dark win the draw and rush; the shot is stopped by the pads; White clear it back to centre.
    const playB = {
      ww: track(
        "ww",
        [0.8, 640, 244, -1],
        [3, 560, 236, -1],
        [5, 430, 230, -1],
        [7, 540, 236, 1],
      ),
      dd: track(
        "dd",
        [1, 820, 246, -1],
        [3.4, 700, 250, -1],
        [5.2, 610, 256, -1],
        [7, 620, 250, 1],
        [8.4, 780, 246, 1],
      ),
      wg: track(
        "wg",
        [4.4, 198, 265, 1],
        [4.75, 200, 267, 1],
        [5.8, 200, 267, 1],
        [6.3, 197, 266, 1],
      ),
      dg: track("dg", [4, 1241, 265, -1], [7, 1243, 267, -1]),
      wc: track(
        "wc",
        [0.6, 684, 274, 1],
        [1.1, 690, 278, -1],
        [3.9, 450, 292, -1],
        [4.8, 380, 290, -1],
        [6.4, 370, 288, 1],
        [8.4, 660, 274, 1],
      ),
      dc: track(
        "dc",
        [0.6, 756, 274, -1],
        [2, 630, 268, -1],
        [3.9, 470, 262, -1],
        [4.6, 390, 260, -1],
        [5.4, 330, 254, -1],
        [6.6, 420, 250, 1],
        [8.4, 700, 268, 1],
      ),
      wd: track(
        "wd",
        [0.6, 600, 304, 1],
        [4.4, 380, 314, 1],
        [5.6, 300, 304, 1],
        [6, 310, 302, 1],
        [6.6, 390, 300, 1],
        [7.6, 500, 302, 1],
      ),
      dw: track(
        "dw",
        [0.9, 800, 304, -1],
        [3.2, 600, 256, -1],
        [4.4, 520, 250, -1],
        [5, 510, 248, -1],
        [6.4, 520, 252, 1],
        [8.4, 740, 304, 1],
      ),
    };
    const end = (play, len) => {
      for (const keys of Object.values(play)) keys.at(-1)[0] = len;
    };
    end(playA, A);
    end(playB, B);
    const C = [720, 271];
    // The shot leaves the blade at SHOT; that puck stays in the net and a fresh one is dropped for Play B.
    const SHOT = 6.1;
    const DROP = 0.45;
    const puckA = [
      [0, ...C],
      [0.6, ...C],
      ["carry", "ww", 0.9, 4],
      ["carry", "wc", 4.4, SHOT],
      [A, C[0], C[1] - 9],
    ];
    const puckB = [
      [0, C[0], C[1] - 9],
      [DROP, C[0], C[1] - 9],
      [0.6, ...C],
      ["carry", "dw", 0.9, 3.2],
      ["carry", "dc", 3.9, 4.6],
      [4.85, 222, 267],
      [5.8, 222, 267],
      ["carry", "wd", 6, 6.6],
      [7.4, 690, 272],
      [B, ...C],
    ];
    const puckKeys = (spec, plan) =>
      spec.flatMap((k) => {
        if (k[0] !== "carry") return [k];
        const [, who, t0, t1] = k;
        const out = [];
        for (let t = t0; t < t1 + 0.001; t += 0.1)
          out.push([t, ...blade(plan[who], Math.min(t, t1))]);
        return out;
      });
    // A turn is a short pivot: the figure narrows and opens out the other way over about a seventh of a second.
    // It happens at the end of the leg it belongs to (mid-leg when the leg is short).
    const flips = (keys) =>
      keys.flatMap((k, i) => {
        const prev = keys[i - 1];
        if (!prev || Math.sign(prev[3]) === Math.sign(k[3])) return [k];
        const at = k[0] - prev[0] < 0.4 ? (prev[0] + k[0]) / 2 : k[0] - 0.25;
        const h = Math.min(0.07, (k[0] - prev[0]) / 4);
        return [
          [at - h, ...atT([prev, k], at - h).slice(0, 2), prev[3]],
          [at + h, ...atT([prev, k], at + h).slice(0, 2), k[3]],
          k,
        ];
      });
    // Sticks up for the scorers, and each goalie's butterfly: White's on time, Dark's a beat after the puck is by.
    // Dark's goalie stays down a moment, then stands slumped until the puck drops for the next faceoff.
    const cheer = {
      wc: [6.6, 8.4],
      ww: [6.9, 8.6],
      wd: [7, 8.8],
      dg: [6.36, 7.9],
      wg: [A + 4.68, A + 5.8],
    };
    const slump = { dg: [7.9, A + 0.4] };
    // Track the puck through the save and back up the ice.
    const camA = [
      [0, 720],
      [0.9, 720],
      [2.6, 800],
      [4, 930],
      [5.6, 1060],
      [6.4, 1110],
      [8.8, 1110],
      [10.6, 720],
      [A, 720],
    ];
    const camB = [
      [0, 720],
      [0.9, 720],
      [3.2, 600],
      [4.4, 450],
      [5, 340],
      [5.8, 330],
      [6.6, 400],
      [7.4, 620],
      [8.4, 720],
      [B, 720],
    ];
    const figures = {};
    const nets = svgEl(play, "");
    for (const [x, f] of [
      [190, -1],
      [1250, 1],
    ]) {
      const g = svgEl(nets, netArt);
      g.setAttribute("transform", `translate(${x} 266) scale(${f * S} ${S})`);
    }
    // The goal lamp sits on the far boards behind the net White score on.
    const goalPuck = svgEl(play, puckArt());
    goalPuck.setAttribute("opacity", "0");
    const lamp = svgEl(
      play,
      `<rect x="-7" y="-7" width="14" height="7" rx="2" fill="#46515C"/><rect class="goal-lamp" x="-7" y="-7" width="14" height="7" rx="2" fill="#169B88"/>`,
    );
    lamp.setAttribute("transform", `translate(${1262} 202)`);
    const order = ["ww", "dd", "wg", "dg", "wc", "dc", "wd", "dw"];
    for (const name of order)
      figures[name] = svgEl(
        play,
        name.endsWith("g")
          ? goalieArt(name[0])
          : skaterArt(name[0], name === "ww" ? 1 : 0),
      );
    const thePuck = svgEl(play, puckArt());
    const pose = (x, y, f) =>
      `translate(${(x).toFixed(1)}px, ${y.toFixed(1)}px) scale(${(Math.sign(f) * depth(y)).toFixed(3)}, ${depth(y).toFixed(3)})`;
    for (const name of order) figures[name].style.transform = pose(...R[name]);
    thePuck.style.transform = `translate(${C[0]}px, ${C[1]}px)`;

    // The skate-out: both teams come through the bench door, goalies glide to their creases,
    // skaters take a loop and settle into the faceoff. Each figure: door start, then waypoints [x, y, facing].
    const INTRO = 5;
    const DOOR = [870, 336];
    const skateOut = {
      wg: [
        [846, 300, -1],
        [420, 276, -1],
        [262, 268, -1],
        [236, 267, 1],
        [197, 266, 1],
      ],
      dg: [
        [900, 300, 1],
        [1080, 280, 1],
        [1186, 268, 1],
        [1206, 267, -1],
        [1243, 266, -1],
      ],
      ww: [
        [856, 294, -1],
        [760, 228, -1],
        [610, 234, -1],
        [620, 248, 1],
        [650, 246, 1],
      ],
      dd: [
        [884, 292, 1],
        [1000, 252, 1],
        [960, 226, -1],
        [880, 240, -1],
      ],
      wc: [
        [850, 300, -1],
        [660, 292, -1],
        [620, 276, 1],
        [684, 274, 1],
      ],
      dc: [
        [890, 298, 1],
        [970, 282, 1],
        [900, 262, -1],
        [756, 274, -1],
      ],
      wd: [
        [846, 310, -1],
        [570, 308, -1],
        [550, 298, 1],
        [600, 306, 1],
      ],
      dw: [
        [896, 310, 1],
        [1000, 300, 1],
        [960, 314, -1],
        [828, 308, -1],
      ],
    };
    const introKeys = (name, i) => {
      const t0 = i * 0.3;
      const pts = skateOut[name];
      const span = INTRO - 0.35 - (t0 + 0.45);
      return [
        [0, ...DOOR, pts[0][2]],
        [t0, ...DOOR, pts[0][2]],
        [t0 + 0.45, ...pts[0]],
        ...pts
          .slice(1)
          .map((q, j) => [
            t0 + 0.45 + (span * (j + 1)) / (pts.length - 1),
            ...q,
          ]),
        [INTRO, ...pts.at(-1)],
      ];
    };

    const playSet = [];
    const playOn = () => {
      const bench = root.querySelector(".benchview");
      const ms = T * 1000;
      // The looping study plays A then B. A single showing starts at the save in B and stops on A's celebration.
      const opts = single
        ? {
            duration: ms,
            iterationStart: A / T,
            iterations: (B + 7.45) / T,
            easing: "linear",
            fill: "both",
          }
        : { duration: ms, iterations: Infinity, easing: "linear" };
      const frames = (keys, make) =>
        keys.map((k) => ({ offset: k[0] / T, ...make(k) }));
      for (const name of order) {
        const keys = [
          ...flips(playA[name]),
          ...flips(playB[name]).map(([t, ...r]) => [t + A, ...r]),
        ];
        anims(
          playSet,
          figures[name],
          frames(keys, (k) => ({ transform: pose(k[1], k[2], k[3]) })),
          opts,
        );
        if (!name.endsWith("g")) stride(playSet, figures[name], 380);
        // Each pose shows over its span of the loop; the ready pose (.arm) shows whenever no other does.
        const spans = { ".up": cheer[name], ".low": slump[name] };
        const sw = (c, on) =>
          [
            [0, on ? 0 : 1],
            [c[0] - 0.01, on ? 0 : 1],
            [c[0], on ? 1 : 0],
            [c[1], on ? 1 : 0],
            [c[1] + 0.01, on ? 0 : 1],
            [T, on ? 0 : 1],
          ].map(([t, o]) => ({ offset: t / T, opacity: o }));
        for (const [sel, c] of Object.entries(spans))
          if (c)
            for (const el of figures[name].querySelectorAll(sel))
              anims(playSet, el, sw(c, true), opts);
        const off = [cheer[name], slump[name]].filter(Boolean);
        if (off.length) {
          const c = [
            Math.min(...off.map((r) => r[0])),
            Math.max(...off.map((r) => r[1])),
          ];
          for (const el of figures[name].querySelectorAll(".arm"))
            anims(playSet, el, sw(c, false), opts);
        }
      }
      const pk = [
        ...puckKeys(puckA, playA),
        ...puckKeys(puckB, playB).map(([t, ...r]) => [t + A, ...r]),
      ];
      anims(
        playSet,
        thePuck,
        frames(pk, (k) => ({
          transform: `translate(${(k[1]).toFixed(1)}px, ${k[2].toFixed(1)}px)`,
        })),
        opts,
      );
      const hide = (spans) =>
        spans.map(([t, o]) => ({ offset: t / T, opacity: o }));
      anims(
        playSet,
        thePuck,
        hide([
          [0, 1],
          [SHOT, 1],
          [SHOT + 0.001, 0],
          [A + DROP, 0],
          [A + DROP + 0.001, 1],
          [T, 1],
        ]),
        opts,
      );
      // The goal: off the blade, under the goalie's late pad, into the back of the net, and it stays there.
      const shot = [
        [0, ...C],
        [SHOT, ...blade(playA.wc, SHOT)],
        [SHOT + 0.26, 1258, 266],
        [SHOT + 0.5, 1268, 265],
        [T, 1268, 265],
      ];
      anims(
        playSet,
        goalPuck,
        frames(shot, (k) => ({
          transform: `translate(${(k[1]).toFixed(1)}px, ${k[2].toFixed(1)}px)`,
        })),
        opts,
      );
      anims(
        playSet,
        goalPuck,
        hide([
          [0, 0],
          [SHOT, 0],
          [SHOT + 0.001, 1],
          [A, 1],
          [A + 0.001, 0],
          [T, 0],
        ]),
        opts,
      );
      // Open on the whole sheet. For play, move close enough to see the
      // pass and the net. Constrain pans to the boards at any window size.
      const zoom = 1.56;
      const follow = (x) =>
        `translate(720px,180px) scale(${zoom}) translate(${-x}px,-239px)`;
      const keys = [...camA, ...camB.map(([t, x]) => [t + A, x])];
      const cameraFrames = () => {
        const half =
          Math.min(
            720,
            (bench.clientWidth * 180) / Math.max(1, bench.clientHeight),
          ) / zoom;
        return keys.map(([t, x]) => {
          const aim =
            x > 1050
              ? Math.max(x + 36, 1310 - half)
              : x < 380
                ? Math.min(x - 40, 130 + half)
                : x;
          return {
            offset: t / T,
            transform: single
              ? follow(Math.max(half, Math.min(1440 - half, aim)))
              : `translate(${720 - x}px,0)`,
            easing: "ease-in-out",
          };
        });
      };
      const camera =
        single || narrow ? anims(playSet, cam, cameraFrames(), opts) : null;
      const reframe = () => camera?.effect.setKeyframes(cameraFrames());
      // The goal light comes on with the goal and stays lit until the celebration is over.
      const blink = [
        [0, 0],
        [6.4, 0],
        [6.401, 1],
        [9.2, 1],
        [9.201, 0],
        [T, 0],
      ];
      anims(
        playSet,
        lamp.querySelector(".goal-lamp"),
        blink.map(([t, o]) => ({ offset: t / T, opacity: o })),
        opts,
      );
      // Strides run in both phases, so they keep one clock; the intro plays once per page view.
      const legs = playSet.filter((a) => a.effect.target.closest?.(".lg"));
      const cycle = playSet.filter((a) => !legs.includes(a));
      const introSet = [];
      const once = {
        duration: INTRO * 1000,
        easing: "linear",
        fill: "forwards",
      };
      const introFrames = (keys) =>
        keys.map((k) => ({
          offset: k[0] / INTRO,
          transform: pose(k[1], k[2], k[3]),
        }));
      // Two waves: goalies and the first skaters out first, the rest filing behind.
      ["wg", "dg", "ww", "dd", "wc", "dc", "wd", "dw"].forEach((name, i) => {
        const keys = flips(introKeys(name, i));
        anims(introSet, figures[name], introFrames(keys), once);
        const t0 = (i * 0.3) / INTRO;
        anims(
          introSet,
          figures[name],
          [
            { offset: 0, opacity: 0 },
            { offset: t0, opacity: 0 },
            { offset: Math.min(1, t0 + 0.04), opacity: 1 },
            { offset: 1, opacity: 1 },
          ],
          { ...once, composite: "replace" },
        );
      });
      anims(
        introSet,
        thePuck,
        [
          { offset: 0, opacity: 0 },
          { offset: 0.88, opacity: 0 },
          { offset: 0.9, opacity: 1 },
          { offset: 1, opacity: 1 },
        ],
        once,
      );
      if (single) {
        const wide = "translate(720px,180px) scale(1) translate(-720px,-180px)";
        anims(
          introSet,
          cam,
          [
            { transform: wide },
            { transform: wide, offset: 0.2, easing: "ease-in-out" },
            { transform: follow(720), offset: 0.96 },
            { transform: follow(720) },
          ],
          once,
        );
      }
      for (const g of [...Object.values(figures), thePuck])
        g.style.opacity = "0";

      return { bench, legs, cycle, introSet, figures, thePuck, reframe };
    };
    return playOn;
  }
  return { crossing, game, skaterArt, goalieArt, netArt, puckArt };
}
