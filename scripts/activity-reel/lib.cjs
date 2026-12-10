// Shared drawing for the Sharpen Activity art. Plain script: defines Art for build-art.mjs (Node) and the reel page (browser).
// Every piece is drawn on a 1024 x 576 canvas. The mark's path data is passed in from logo/final/round, never redrawn.
var Art = (() => {
  const C = {
    rafters: "#0F161C",
    boards: "#171D23",
    bench: "#1F262E",
    glass: "#2C353F",
    glassS: "#46515C",
    steel: "#8E9AA5",
    frost: "#C3CCD3",
    ice: "#F2F5F4",
    slate: "#5B6671",
    clock: "#169B88",
    clockL: "#7FD3C2",
    clockD: "#0B6E60",
    amber: "#F3B642",
  };
  let M = [];
  const init = (bars) => {
    M = bars;
  };
  const r = (v) => Math.round(v * 100) / 100;
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  // A flat colour between two palette colours (a lights-up step, never a gradient).
  const mix = (a, b, k) => {
    const A = hex(a),
      B = hex(b);
    return (
      "#" +
      A.map((v, i) =>
        Math.round(v + (B[i] - v) * Math.min(1, Math.max(0, k)))
          .toString(16)
          .padStart(2, "0"),
      ).join("")
    );
  };

  // ---------- Mark and wordmark ----------
  // bars 1 to 3 in ink, bar 4 in Clock; viewBox 0 0 15 15.
  const markBars = (ink, green = C.clock, ids = []) =>
    M.map(
      (d, i) =>
        `<path${ids[i] ? ` id="${ids[i]}"` : ""} d="${d}" fill="${i === 3 ? green : ink}"/>`,
    ).join("");
  const mark = (x, y, h, ink = C.ice, green = C.clock) =>
    `<g transform="translate(${r(x)} ${r(y)}) scale(${r((h / 15) * 1000) / 1000})">${markBars(ink, green)}</g>`;
  const WORD = `font-family="'Big Shoulders', 'Arial Narrow', sans-serif" font-weight="800" style="font-variation-settings:'opsz' 72"`;
  const word = (x, y, size, fill = C.ice, anchor = "start", id = "") =>
    `<text${id ? ` id="${id}"` : ""} x="${r(x)}" y="${r(y)}" font-size="${r(size)}" fill="${fill}" text-anchor="${anchor}" ${WORD}>Sharpen</text>`;
  // The horizontal lockup from four-lockup-horizontal.svg (65 x 15 units: mark 1 em, word at x 18.595, baseline 12), centred on cx, cy.
  const lockup = (cx, cy, h, ink = C.ice) => {
    const s = h / 15,
      x = cx - 32.5 * s,
      y = cy - h / 2;
    return mark(x, y, h, ink) + word(x + 18.595 * s, y + 12 * s, 15 * s, ink);
  };
  // Left-aligned lockup with its top-left at x, y.
  const lockupAt = (x, y, h, ink = C.ice) => {
    const s = h / 15;
    return mark(x, y, h, ink) + word(x + 18.595 * s, y + 12 * s, 15 * s, ink);
  };

  // ---------- Figures (from the website's end scene: flat, facing right, skates at 0,0) ----------
  const TEAM = {
    w: {
      jersey: C.ice,
      trim: C.clock,
      line: C.steel,
      pants: C.glass,
      helmet: C.ice,
      stick: C.bench,
    },
    d: {
      jersey: C.glassS,
      trim: C.steel,
      line: C.bench,
      pants: C.bench,
      helmet: C.glass,
      stick: C.bench,
    },
  };
  const leg = (t, a, cls = "") =>
    `<g${cls ? ` class="${cls}"` : ""} transform="rotate(${r(a)})"><path d="M0 0L-2 9.5L0 18" fill="none" stroke="${t.pants}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M-5 20.6h10" stroke="${C.steel}" stroke-width="1.6" stroke-linecap="round"/><path d="M-3 19h6" stroke="${C.rafters}" stroke-width="3" stroke-linecap="round"/></g>`;
  const armDown = (t) =>
    `<g class="arm"><path d="M4 -12L11 -4" stroke="${t.line}" stroke-width="5" stroke-linecap="round"/><path d="M4 -12L11 -4" stroke="${t.jersey}" stroke-width="3" stroke-linecap="round"/><path d="M9 -7L21 19.5" stroke="${t.stick}" stroke-width="2"/><path d="M20 20h7" stroke="${t.stick}" stroke-width="2.6" stroke-linecap="round"/><circle cx="11" cy="-4" r="2.5" fill="${C.rafters}"/></g>`;
  const armUp = (t) =>
    `<g class="up"><path d="M4 -13L6 -29" stroke="${t.line}" stroke-width="5" stroke-linecap="round"/><path d="M4 -13L6 -29" stroke="${t.jersey}" stroke-width="3" stroke-linecap="round"/><path d="M4 -27L17 -52" stroke="${t.stick}" stroke-width="2"/><path d="M17 -52h6" stroke="${t.stick}" stroke-width="2.6" stroke-linecap="round"/><circle cx="6" cy="-29" r="2.5" fill="${C.rafters}"/></g>`;
  // legs: [front, back] angles in degrees. arms: "down", "up" or "both" (both drawn, for the reel to switch).
  const skater = (team, legs = [22, -24], arms = "down") => {
    const t = TEAM[team];
    const a =
      arms === "up"
        ? armUp(t)
        : arms === "both"
          ? armDown(t) + armUp(t)
          : armDown(t);
    return `<g transform="translate(0 -21)">${leg(t, legs[0], "lg")}${leg(t, legs[1], "lg")}<g transform="rotate(16)"><rect x="-6.5" y="-18" width="13" height="20" rx="4" fill="${t.jersey}" stroke="${t.line}" stroke-width="1.2"/><rect x="-6" y="-6" width="12" height="3" fill="${t.trim}"/></g><circle cx="7" cy="-20" r="4.6" fill="${t.helmet}" stroke="${t.line}" stroke-width="1.2"/><path d="M9 -21.5h3" stroke="${t.trim}" stroke-width="2"/>${a}</g>`;
  };
  const goalie = (team) => {
    const t = TEAM[team];
    return `<g transform="translate(0 -18)"><rect x="-8" y="1" width="7" height="17" rx="2" fill="${t.jersey}" stroke="${t.line}" stroke-width="1.2"/><rect x="1" y="1" width="7" height="17" rx="2" fill="${t.jersey}" stroke="${t.line}" stroke-width="1.2"/><rect x="-9" y="-15" width="18" height="18" rx="5" fill="${t.jersey}" stroke="${t.line}" stroke-width="1.2"/><rect x="-8.5" y="-4" width="17" height="3" fill="${t.trim}"/><circle cx="2" cy="-19" r="5.4" fill="${t.helmet}" stroke="${t.line}" stroke-width="1.2"/><path d="M4.5 -21h3.5M4.5 -18h3.5" stroke="${t.line}" stroke-width="1"/><circle cx="-9" cy="-6" r="4" fill="${t.trim}"/><rect x="7" y="-7" width="5" height="7" rx="1" fill="${t.trim}"/><path d="M11 0L13 17.5h11" fill="none" stroke="${t.stick}" stroke-width="2.6"/></g>`;
  };
  // Mouth faces left (posts at x 0); mirror it for the left end.
  const net = `<path d="M0 0V-19H14L23 0Z" fill="${C.ice}" stroke="${C.frost}" stroke-width="1"/><path d="M5 -19L6 0M10 -19L12 0M15 -16L18 0M0 -13H17M0 -6.5H20" stroke="${C.frost}" stroke-width="1"/><path d="M0 0V-19H14" fill="none" stroke="${C.steel}" stroke-width="2.5"/>`;
  const puck = (stroke = "") =>
    `<ellipse rx="4.2" ry="1.9" fill="${C.rafters}"${stroke ? ` stroke="${stroke}" stroke-width="1.2"` : ""}/>`;
  const place = (x, y, k, f = 1, inner = "", attrs = "") =>
    `<g transform="translate(${r(x)} ${r(y)}) scale(${r(f * k * 1000) / 1000} ${r(k * 1000) / 1000})"${attrs}>${inner}</g>`;
  // Water bottle on the near boards, from the website's bench (22 x 54, base at 0,0).
  const bottle = (x, y, k = 1) =>
    `<g transform="translate(${r(x)} ${r(y)}) scale(${k})"><rect x="0" y="-36" width="22" height="36" rx="4" fill="${C.steel}"/><rect x="0" y="-26" width="22" height="3" fill="${C.frost}"/><rect x="-1" y="-44" width="24" height="10" rx="2" fill="${C.clock}"/><rect x="8" y="-54" width="6" height="11" rx="2" fill="${C.frost}"/></g>`;

  // ---------- The arena, seen from the bench ----------
  // L: layout in canvas px. k: how lit the sheet is (0 dark, 1 lit). on: per-bank lights.
  const defs = () =>
    `<pattern id="truss" width="40" height="16" patternUnits="userSpaceOnUse"><path d="M0 1H40M0 15H40M0 15L20 1L40 15" fill="none" stroke="${C.bench}" stroke-width="2"/></pattern>` +
    `<pattern id="seats" width="26" height="18" patternUnits="userSpaceOnUse"><rect x="3" y="3" width="20" height="9" rx="2" fill="${C.boards}"/></pattern>`;
  const bank = (cx, y, w, on, id = "") => {
    const cw = (w - 10 - 20) / 6;
    let cells = "";
    for (let i = 0; i < 6; i++)
      cells += `M${r(cx - w / 2 + 5 + i * (cw + 4))} ${y + 5}h${r(cw)}v10h${-r(cw)}z`;
    return `<path d="M${cx - w / 2 + 18} ${y - 14}V${y}M${cx + w / 2 - 18} ${y - 14}V${y}" stroke="${C.glass}" stroke-width="2"/><rect x="${cx - w / 2}" y="${y}" width="${w}" height="20" rx="3" fill="${C.bench}"/><path${id ? ` id="${id}"` : ""} d="${cells}" fill="${on ? C.ice : C.glass}"/>`;
  };
  // Sheet colours for a lit level k.
  const sheetTones = (k) => ({
    ice: mix(C.glass, C.ice, k),
    line: mix(C.glassS, C.frost, k),
    centre: mix(C.clockD, C.clock, k),
    kick: mix(C.glass, C.frost, k),
    rim: mix(C.bench, C.steel, k),
    dot: mix(C.glassS, C.frost, k),
  });
  // Perspective: a far-side offset u (from the centre) spreads by P toward the near side.
  const P = 1.8;
  const at = (L, u, d) => [
    L.cx + u * (1 + (P - 1) * d),
    L.y0 + d * (L.y1 - L.y0),
  ];
  const band = (L, u, w) => {
    const [a] = at(L, u - w / 2, 0),
      [b] = at(L, u + w / 2, 0),
      [c] = at(L, u + w / 2, 1),
      [e] = at(L, u - w / 2, 1);
    return `M${r(a)} ${L.y0}H${r(b)}L${r(c)} ${L.y1}H${r(e)}Z`;
  };
  // The sheet markings; ids let the reel recolour them.
  const sheet = (L, k = 1, ids = false) => {
    const T = sheetTones(k),
      id = (n) => (ids ? ` id="${n}"` : "");
    const mid = (L.y0 + L.y1) / 2,
      sc = 1 + (P - 1) * 0.5;
    const dots = [
      [-L.dotU, 0.28],
      [L.dotU, 0.28],
      [-L.dotU * 1.02, 0.78],
      [L.dotU * 1.02, 0.78],
    ]
      .map(([u, d]) => {
        const [x, y] = at(L, u, d),
          s = 1 + (P - 1) * d;
        return `<ellipse cx="${r(x)}" cy="${r(y)}" rx="${r(7 * s)}" ry="${r(3 * s)}"/>`;
      })
      .join("");
    return (
      `<rect${id("kick")} x="0" y="${L.y0 - 14}" width="${L.W}" height="10" fill="${T.kick}"/><rect${id("rim")} x="0" y="${L.y0 - 4}" width="${L.W}" height="4" fill="${T.rim}"/>` +
      `<rect${id("ice")} x="0" y="${L.y0}" width="${L.W}" height="${L.y1 - L.y0}" fill="${T.ice}"/>` +
      `<path${id("blue")} d="${band(L, -L.blueU, 6)}${band(L, L.blueU, 6)}" fill="${T.line}"/>` +
      `<ellipse${id("circle")} cx="${L.cx}" cy="${r(mid)}" rx="${r(L.circleU * sc)}" ry="${r((L.y1 - L.y0) * 0.19)}" fill="none" stroke="${T.line}" stroke-width="3"/>` +
      `<g${id("dots")} fill="${T.dot}">${dots}<ellipse cx="${L.cx}" cy="${r(mid)}" rx="${r(8 * sc)}" ry="${r(3.4 * sc)}"/></g>` +
      `<path${id("centre")} d="${band(L, 0, 6)}" fill="${T.centre}"/>`
    );
  };
  const arena = (
    L,
    { k = 1, on = [1, 1, 1, 1, 1], ids = false, seats = true } = {},
  ) => {
    let s = `<rect width="${L.W}" height="576" fill="${C.rafters}"/><rect y="${L.truss}" width="${L.W}" height="16" fill="url(#truss)"/>`;
    L.banks.forEach((cx, i) => {
      s += bank(cx, L.bankY, L.bankW, on[i], ids ? `bank${i}` : "");
    });
    if (seats) {
      s += `<rect y="${L.seats0}" width="${L.W}" height="${L.seats1 - L.seats0}" fill="url(#seats)"/>`;
      for (let x = 78; x < L.W; x += 160)
        s += `<rect x="${x}" y="${L.seats0}" width="4" height="${L.seats1 - L.seats0}" fill="${C.bench}"/>`;
    }
    s += `<rect y="${L.seats1}" width="${L.W}" height="6" fill="${C.glassS}"/><rect y="${L.seats1 + 6}" width="${L.W}" height="${L.y0 - 14 - L.seats1 - 6}" fill="${C.glass}"/>`;
    s += sheet(L, k, ids);
    return s;
  };
  const near = (L) =>
    `<rect y="${L.y1}" width="${L.W}" height="8" fill="${C.glass}"/><rect y="${L.y1 + 8}" width="${L.W}" height="${576 - L.y1 - 8}" fill="${C.boards}"/>`;
  // Figure scale by depth on the sheet.
  const depth = (L, y, base) =>
    base * (0.8 + ((y - L.y0) / (L.y1 - L.y0)) * 0.4);

  // ---------- The rink from above (the approved banner's drawing) ----------
  // Outer ring 480 x 204 at scale s; options: lit sheet, centre medallion radius (banner 36) and mark.
  const rinkTop = (
    x,
    y,
    s,
    {
      lit = true,
      medal = 36,
      markInk = C.rafters,
      clip = "rk",
      centreCircle = false,
    } = {},
  ) => {
    const ice = lit ? C.ice : C.boards,
      line = lit ? C.steel : C.glass,
      blue = lit ? C.clock : C.clockD;
    const px = (v) => r(x + (v - 170) * s),
      py = (v) => r(y + (v - 18) * s),
      ps = (v) => r(v * s);
    let g = `<defs><clipPath id="${clip}"><rect x="${px(178)}" y="${py(26)}" width="${ps(464)}" height="${ps(188)}" rx="${ps(58)}"/></clipPath></defs>`;
    g += `<rect x="${px(170)}" y="${py(18)}" width="${ps(480)}" height="${ps(204)}" rx="${ps(66)}" fill="${C.boards}" stroke="${C.glassS}" stroke-width="${ps(2)}"/>`;
    g += `<rect x="${px(178)}" y="${py(26)}" width="${ps(464)}" height="${ps(188)}" rx="${ps(58)}" fill="${ice}"/>`;
    g += `<g clip-path="url(#${clip})"><rect x="${px(202.5)}" y="${py(26)}" width="${ps(2.5)}" height="${ps(188)}" fill="${line}"/><rect x="${px(615.5)}" y="${py(26)}" width="${ps(2.5)}" height="${ps(188)}" fill="${line}"/>`;
    g += `<rect x="${px(349)}" y="${py(26)}" width="${ps(6)}" height="${ps(188)}" fill="${blue}"/><rect x="${px(465)}" y="${py(26)}" width="${ps(6)}" height="${ps(188)}" fill="${blue}"/><rect x="${px(408)}" y="${py(26)}" width="${ps(4)}" height="${ps(188)}" fill="${line}"/>`;
    g +=
      `<g fill="none" stroke="${line}" stroke-width="${ps(2.5)}">` +
      [
        [250, 69],
        [250, 171],
        [570, 69],
        [570, 171],
      ]
        .map(
          ([cx, cy]) =>
            `<circle cx="${px(cx)}" cy="${py(cy)}" r="${ps(34.8)}"/>`,
        )
        .join("") +
      `</g>`;
    g +=
      `<g fill="${line}">` +
      [
        [250, 69],
        [250, 171],
        [570, 69],
        [570, 171],
      ]
        .map(
          ([cx, cy]) => `<circle cx="${px(cx)}" cy="${py(cy)}" r="${ps(5)}"/>`,
        )
        .join("") +
      `</g>`;
    if (centreCircle)
      g += `<circle cx="${px(410)}" cy="${py(120)}" r="${ps(34.8)}" fill="none" stroke="${line}" stroke-width="${ps(2.5)}"/><circle cx="${px(410)}" cy="${py(120)}" r="${ps(5)}" fill="${blue}"/>`;
    g += `</g>`;
    if (medal) {
      const m = medal * s,
        mk = (m * (15 * 2.8)) / 36;
      g += `<circle cx="${px(410)}" cy="${py(120)}" r="${r(m)}" fill="${ice}" stroke="${C.clock}" stroke-width="${r(3 * s * Math.max(1, medal / 36) ** 0.5)}"/>`;
      g += mark(
        x + (410 - 170) * s - mk / 2,
        y + (120 - 18) * s - mk / 2,
        mk,
        markInk,
      );
    }
    return g;
  };

  // ---------- Top-down players for the lineup ----------
  // Facing right at 0,0; R is the shoulder half-width.
  const topSkater = (
    R,
    t = {
      jersey: C.ice,
      trim: C.clock,
      line: C.frost,
      stick: C.steel,
      helmet: C.ice,
    },
  ) =>
    `<path d="M${r(0.15 * R)} ${r(0.62 * R)}L${r(1.95 * R)} ${r(0.42 * R)}" stroke="${t.stick}" stroke-width="${r(0.16 * R)}" stroke-linecap="round"/><path d="M${r(1.95 * R)} ${r(0.42 * R)}L${r(2.02 * R)} ${r(-0.12 * R)}" stroke="${t.stick}" stroke-width="${r(0.26 * R)}" stroke-linecap="round"/>` +
    `<rect x="${r(-0.5 * R)}" y="${-R}" width="${r(0.9 * R)}" height="${r(2 * R)}" rx="${r(0.45 * R)}" fill="${t.jersey}" stroke="${t.line}" stroke-width="${r(0.08 * R)}"/>` +
    `<path d="M${r(-0.05 * R)} ${r(-0.98 * R)}v${r(0.36 * R)}M${r(-0.05 * R)} ${r(0.62 * R)}v${r(0.36 * R)}" stroke="${t.trim}" stroke-width="${r(0.5 * R)}"/>` +
    `<circle cx="${r(0.12 * R)}" cy="0" r="${r(0.42 * R)}" fill="${t.helmet}" stroke="${t.line}" stroke-width="${r(0.08 * R)}"/><path d="M${r(0.44 * R)} ${r(-0.22 * R)}v${r(0.44 * R)}" stroke="${t.trim}" stroke-width="${r(0.12 * R)}" stroke-linecap="round"/>`;
  const topGoalie = (
    R,
    t = {
      jersey: C.ice,
      trim: C.clock,
      line: C.frost,
      stick: C.steel,
      helmet: C.ice,
    },
  ) =>
    `<rect x="${r(0.55 * R)}" y="${r(-0.95 * R)}" width="${r(0.42 * R)}" height="${r(0.85 * R)}" rx="${r(0.14 * R)}" fill="${t.jersey}" stroke="${t.line}" stroke-width="${r(0.08 * R)}"/><rect x="${r(0.55 * R)}" y="${r(0.1 * R)}" width="${r(0.42 * R)}" height="${r(0.85 * R)}" rx="${r(0.14 * R)}" fill="${t.jersey}" stroke="${t.line}" stroke-width="${r(0.08 * R)}"/>` +
    `<path d="M${r(1.12 * R)} ${r(-0.7 * R)}V${r(0.55 * R)}" stroke="${t.stick}" stroke-width="${r(0.24 * R)}" stroke-linecap="round"/>` +
    `<rect x="${r(-0.6 * R)}" y="${r(-1.15 * R)}" width="${r(1.05 * R)}" height="${r(2.3 * R)}" rx="${r(0.5 * R)}" fill="${t.jersey}" stroke="${t.line}" stroke-width="${r(0.08 * R)}"/>` +
    `<circle cx="${r(0.05 * R)}" cy="${r(-1.25 * R)}" r="${r(0.34 * R)}" fill="${t.trim}"/><rect x="${r(-0.25 * R)}" y="${r(0.95 * R)}" width="${r(0.6 * R)}" height="${r(0.5 * R)}" rx="${r(0.1 * R)}" fill="${t.trim}"/>` +
    `<circle cx="${r(0.05 * R)}" cy="0" r="${r(0.46 * R)}" fill="${t.helmet}" stroke="${t.line}" stroke-width="${r(0.08 * R)}"/><path d="M${r(0.38 * R)} ${r(-0.24 * R)}v${r(0.48 * R)}" stroke="${t.trim}" stroke-width="${r(0.12 * R)}" stroke-linecap="round"/>`;

  // A jersey seen from the front, centred on 0,0 and about 2R wide: the lineup's player token (no number).
  const jersey = (R, fill = C.ice, trim = C.clock, line = C.frost) => {
    const k = R / 22;
    return (
      `<g transform="scale(${r(k * 1000) / 1000})"><path d="M-6 -17Q0 -10 6 -17L14 -15L22 2L15 5L12 -3V18H-12V-3L-15 5L-22 2L-14 -15Z" fill="${fill}" stroke="${line}" stroke-width="1.2" stroke-linejoin="round"/>` +
      `<path d="M-12 11H12M20 -2.25L14.25 3M-20 -2.25L-14.25 3" stroke="${trim}" stroke-width="3.2"/><path d="M-6 -17Q0 -10 6 -17" fill="none" stroke="${trim}" stroke-width="2.4"/></g>`
    );
  };

  // A defensive-zone half rink drawn dark (the app's rink), its left end rounded; w wide, h tall, cut at centre ice.
  const halfRink = (
    x,
    y,
    w,
    h,
    { ground = C.bench, line = C.glassS, blue = C.clock } = {},
  ) => {
    const rad = h * 0.33,
      len = w; // len is half the rink length
    const gx = x + len * 0.11,
      bx = x + len * 0.75,
      cy = y + h / 2;
    const cr = h * 0.176,
      fx = x + len * 0.31,
      fy1 = y + h * 0.241,
      fy2 = y + h * 0.759;
    let g = `<path d="M${r(x + w)} ${y}H${r(x + rad)}A${r(rad)} ${r(rad)} 0 0 0 ${x} ${r(y + rad)}V${r(y + h - rad)}A${r(rad)} ${r(rad)} 0 0 0 ${r(x + rad)} ${y + h}H${r(x + w)}" fill="${ground}" stroke="${C.glassS}" stroke-width="4"/>`;
    const inset = rad - Math.sqrt(rad * rad - (rad - (gx - x)) ** 2) + 3;
    g += `<path d="M${r(gx)} ${r(y + inset)}V${r(y + h - inset)}" stroke="${line}" stroke-width="3"/>`;
    g += `<path d="M${r(gx)} ${r(cy - h * 0.07)}A${r(h * 0.07)} ${r(h * 0.07)} 0 0 1 ${r(gx)} ${r(cy + h * 0.07)}Z" fill="${C.glass}" stroke="${line}" stroke-width="2.5"/>`;
    g += `<path d="M${r(gx)} ${r(cy - h * 0.035)}h${r(-h * 0.045)}v${r(h * 0.07)}h${r(h * 0.045)}" fill="none" stroke="${C.steel}" stroke-width="3"/>`;
    g += `<g fill="none" stroke="${line}" stroke-width="3"><circle cx="${r(fx)}" cy="${r(fy1)}" r="${r(cr)}"/><circle cx="${r(fx)}" cy="${r(fy2)}" r="${r(cr)}"/><path d="M${r(x + w)} ${r(cy - cr)}A${r(cr)} ${r(cr)} 0 0 0 ${r(x + w)} ${r(cy + cr)}"/></g>`;
    g += `<g fill="${line}"><circle cx="${r(fx)}" cy="${r(fy1)}" r="6"/><circle cx="${r(fx)}" cy="${r(fy2)}" r="6"/><circle cx="${r(x + len * 0.8)}" cy="${r(fy1)}" r="5"/><circle cx="${r(x + len * 0.8)}" cy="${r(fy2)}" r="5"/></g>`;
    g += `<rect x="${r(bx - 5)}" y="${y + 2}" width="10" height="${h - 4}" fill="${blue}"/>`;
    g += `<rect x="${r(x + w - 4)}" y="${y + 2}" width="8" height="${h - 4}" fill="${line}"/>`;
    return g;
  };

  // ---------- The skate (the website's Sharpening drawing, without the jersey label) ----------
  const skate = (sparks = true, sk = 1) =>
    `<path d="M84 206C72 206 64 198 64 186C64 164 69 144 73 124C76 108 76 92 72 76L58 24C56 17 60 12 67 12H86C92 12 96 16 97 22L106 62C134 70 166 70 194 60L200 22C201 15 206 11 212 11H230C237 11 241 16 240 23L236 60C266 78 318 104 366 128C400 144 428 160 432 184C434 198 430 206 420 206Z" fill="${C.glass}"/>` +
    `<path d="M66 168C120 152 210 160 300 186L306 206H84C72 206 64 198 64 186Z" fill="${C.glassS}"/><path d="M66 168C120 152 210 160 300 186" fill="none" stroke="${C.clock}" stroke-width="2.5"/>` +
    `<path d="M58 24C56 17 60 12 67 12H86C92 12 96 16 97 22L106 62C97 68 86 70 76 69C76 54 69 40 58 24Z" fill="${C.glassS}"/><path d="M104 64C134 72 166 72 196 62" fill="none" stroke="${C.glassS}" stroke-width="7" stroke-linecap="round"/>` +
    `<path d="M200 22C201 15 206 11 212 11H230C237 11 241 16 240 23L236 60C226 64 210 66 197 63Z" fill="${C.glassS}"/>` +
    mark(211, 22, 18, C.frost) +
    `<path d="M366 128C400 144 428 160 432 184C434 198 430 206 420 206H374C364 184 360 152 366 128Z" fill="${C.glassS}"/>` +
    `<path d="M242 73l14-2.5M260 83l14-3M278 92l14-2.7M296 101l14-2.3M314 111l14-2.9M332 120l14-2.5M350 130l12-4.5" stroke="${C.frost}" stroke-width="3.5" stroke-linecap="round"/>` +
    `<path d="M242 73h.01M260 83h.01M278 92h.01M296 101h.01M314 111h.01M332 120h.01M350 130h.01" stroke="${C.steel}" stroke-width="6" stroke-linecap="round"/>` +
    `<rect x="72" y="198" width="362" height="11" rx="4" fill="${C.bench}"/><path d="M100 203.5h.01M124 203.5h.01M390 203.5h.01M412 203.5h.01" stroke="${C.steel}" stroke-width="4.5" stroke-linecap="round"/>` +
    `<path d="M92 209H416L420 216Q414 234 404 246H114Q102 232 94 216ZM148 218H236Q242 218 239 224L230 238H158Q151 238 150 232ZM264 218H366Q372 218 369 224L360 238H277Q270 238 269 232Z" fill="${C.glassS}" fill-rule="evenodd"/>` +
    `<path d="M100 245H422Q434 246 433 254Q431 262 414 262A2310 2310 0 0 1 118 262Q101 262 98 254Q97 246 100 245Z" fill="${C.frost}"/><path d="M108 250H424" stroke="${C.ice}" stroke-width="2" stroke-linecap="round"/>` +
    `<path d="M118 262A2310 2310 0 0 0 414 262" fill="none" stroke="${C.clock}" stroke-width="3.5" stroke-linecap="round"/><circle cx="414" cy="262" r="4.5" fill="${C.ice}"/>` +
    (sparks
      ? [
          [-80, 15, 0],
          [-66, 12, 1],
          [-55, 17, 0],
          [-44, 11, 0],
          [-34, 16, 1],
          [-25, 13, 0],
          [-16, 18, 0],
          [-8, 10, 1],
          [0, 14, 0],
          [9, 10, 0],
          [-50, 8, 1],
          [-20, 8, 0],
        ]
          .map(
            ([a, l, g], i) =>
              `<g transform="translate(418 262) scale(${sk}) rotate(${a})"><path d="M${6 + (i % 3) * 9} 0h${l}" stroke="${g ? C.clockL : C.ice}" stroke-width="3" stroke-linecap="round"/></g>`,
          )
          .join("")
      : "");

  return {
    C,
    init,
    mix,
    r,
    mark,
    markBars,
    word,
    lockup,
    lockupAt,
    WORD,
    TEAM,
    skater,
    goalie,
    net,
    puck,
    place,
    bottle,
    defs,
    bank,
    sheetTones,
    sheet,
    arena,
    near,
    at,
    band,
    depth,
    rinkTop,
    topSkater,
    topGoalie,
    jersey,
    halfRink,
    skate,
  };
})();
if (typeof module !== "undefined") module.exports = Art;
