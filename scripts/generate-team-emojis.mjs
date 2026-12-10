// Team-management emoji set, in one command:
//   npm run generate:team-emojis
// Writes <name>.svg and <name>.png (128 x 128, as scripts/register-emojis.ts requires) into assets/emojis/ for:
//   - every team glyph (families unprefixed: pos_, rank_, answer_, roll_, result_, line_, pair_, link_, jersey_,
//     pen_, susp_, elig_; singletons as sharpen_<key>, like generate-profile-emojis.mjs);
//   - the jersey numbers number_00 ... number_99 and the score digits number_0 ... number_9;
//   - the keyline retrofit (T39) of the shipped glyphs the team messages reuse, read from assets/emojis.
// House style: 64-unit viewBox, white body, Clock accent, Rafters keyline (a 2.5-unit dilation of the whole
// glyph) so one artwork works on Discord's dark and light themes, amber for caution, red only for negative facts.
// Shape carries the meaning and colour confirms it; a dashed outline means missing or not yet known.
// All lettering is Anton (SIL OFL 1.1) outlined to paths in anton.json by outline-anton.mjs: no font ships or is read.
import fs from "node:fs/promises";
import { Resvg } from "@resvg/resvg-js";

const out = new URL("../assets/emojis/", import.meta.url);

const W = "#fff"; // body
const G = "#169B88"; // accent (Clock)
const N = "#0F161C"; // keyline and dark ink (Rafters)
const A = "#f3b642"; // caution
const P = "#ffcd8e"; // soft orange
const R = "#e46b70"; // negative facts only

const KEY = 2.5;
const keylineOf = (radius) =>
  `<filter id="k" filterUnits="userSpaceOnUse" x="-6" y="-6" width="76" height="76"><feMorphology in="SourceAlpha" operator="dilate" radius="${radius}" result="d"/><feFlood flood-color="${N}"/><feComposite in2="d" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;
// Bare white digits carry the keyline alone, so the jersey numbers get a heavier one (still inside the safe area).
const KEY_NUMBER = 3.5;
const svg = (title, body, radius = KEY) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><title>${title}</title><defs>${keylineOf(radius)}</defs><g filter="url(#k)">${body}</g></svg>`;
const round = 'stroke-linecap="round" stroke-linejoin="round"';
const line = (d, color = W, width = 6) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" ${round}/>`;

// ---------------------------------------------------------------------------------------------------------------
// Lettering: Anton outlines. `height` is the cap height in viewBox units; runs are centred on x.
// ---------------------------------------------------------------------------------------------------------------
const anton = JSON.parse(
  await fs.readFile(new URL("anton.json", import.meta.url), "utf8"),
).glyphs;
const CAP = 1760;
const runUnits = (str, track) =>
  [...str].reduce((w, ch) => w + anton[ch].advance + track, 0) -
  track -
  anton[str[0]].box[0] -
  (anton[str.at(-1)].advance - anton[str.at(-1)].box[2]);
const run = (
  str,
  { x = 32, baseline, height, fill = W, track = 40, attrs = "", sx = 1 },
) => {
  const s = height / CAP;
  let offset = -anton[str[0]].box[0];
  const paths = [...str].map((ch) => {
    const markup = `<path transform="translate(${+offset.toFixed(1)} 0)" d="${anton[ch].d}"/>`;
    offset += anton[ch].advance + track;
    return markup;
  });
  const left = x - (runUnits(str, track) * s * sx) / 2;
  return `<g transform="translate(${+left.toFixed(2)} ${+baseline.toFixed(2)}) scale(${+(s * sx).toFixed(5)} ${+s.toFixed(5)})" fill="${fill}"${attrs}>${paths.join("")}</g>`;
};
// The largest run that fits a w x h box centred on (cx, cy).
const fitText = (
  str,
  { cx = 32, cy = 32, w, h, fill = W, track = 40, attrs },
) => {
  const height = Math.min(h, (w * CAP) / runUnits(str, track));
  return run(str, {
    x: cx,
    baseline: cy + height / 2,
    height,
    fill,
    track,
    attrs,
  });
};

// ---------------------------------------------------------------------------------------------------------------
// Shared marks. The corner badge sits at 46,46 r15 across the set.
// ---------------------------------------------------------------------------------------------------------------
const badge = (fill, inner) =>
  `<circle cx="46" cy="46" r="15" fill="${fill}"/>${inner}`;
const badgeCheck = (fill = G) =>
  badge(fill, line("m38.5 46.5 5 5 9-10.5", W, 4.5));
const badgeX = (fill = R) =>
  badge(fill, line("m40.5 40.5 11 11m0-11-11 11", W, 4.5));
const badgeMinus = (fill = R) => badge(fill, line("M39 46h14", W, 5));
const badgeBang = (fill = R) =>
  badge(
    fill,
    `${line("M46 38v9", W, 5)}<circle cx="46" cy="54" r="2.7" fill="${W}"/>`,
  );
const badgeQuestion = (fill = A, ink = N) =>
  badge(
    fill,
    `${line("M41 42c0-7 11-7 11 0 0 4-6 4-6 8", ink, 4)}<circle cx="46" cy="55" r="2.4" fill="${ink}"/>`,
  );
const badgeBan = (fill = R) =>
  badge(
    fill,
    `<circle cx="46" cy="46" r="8" fill="none" stroke="${W}" stroke-width="3.5"/>${line("m40.5 51.5 11-11", W, 3.5)}`,
  );
const badgeArrow = (fill = G) =>
  badge(fill, line("M38 46h15m-6-6 6 6-6 6", W, 4.5));

// ---------------------------------------------------------------------------------------------------------------
// Families
// ---------------------------------------------------------------------------------------------------------------
const glyphs = {}; // name -> [title, body]
const add = (name, title, body) => (glyphs[name] = [title, body]);

// Answers: the ring family. In fills it green with a check, Maybe half amber, Out a red bar, No reply dashed.
const ring = (extra = "") =>
  `<circle cx="32" cy="32" r="24" fill="none" stroke="${W}" stroke-width="6"${extra}/>`;
add(
  "answer_in",
  "In",
  `${ring()}<circle cx="32" cy="32" r="21.5" fill="${G}"/>${line("m21.5 32.5 7 7 14-15", W, 6)}`,
);
add(
  "answer_maybe",
  "Maybe",
  `${ring()}<path d="M32 10.5a21.5 21.5 0 0 0 0 43z" fill="${A}"/>${line("M32 9v46", W, 4)}`,
);
add("answer_out", "Out", `${ring()}${line("M20 32h24", R, 7)}`);
add(
  "answer_none",
  "No reply",
  ring(` stroke-dasharray="25.7 12" transform="rotate(-60 32 32)"`),
);
add(
  "answer_late",
  "Running late",
  `<circle cx="32" cy="32" r="26" fill="${W}"/><path d="M32 32V11a21 21 0 0 1 18.2 31.5z" fill="${A}"/>${line("M32 32V16m0 16 11 7", N, 5)}`,
);
add(
  "answer_early",
  "Leaving early",
  `${line("M29 8H11v48h18", W, 7)}${line("M24 32h29m-10.5-11.5L54 32 42.5 43.5", A, 7)}`,
);

// Roll call: map pins (a place: were they at the rink).
const pin = (fill) =>
  fill
    ? `<path d="M32 60S9 37.5 9 25a23 23 0 0 1 46 0c0 12.5-23 35-23 35z" fill="${fill}"/>`
    : `<path d="M32 56S12 36 12 25a20 20 0 0 1 40 0c0 11-20 31-20 31z" fill="none" stroke="${W}" stroke-width="5.5" stroke-dasharray="14 6"/>`;
add("roll_here", "Here", pin(G) + line("m20.5 25 8 8 15-16", W, 6.5));
add(
  "roll_late",
  "Arrived late",
  pin(W) +
    `<circle cx="32" cy="25" r="14" fill="${A}"/>${line("M32 17v8l6 4", N, 4.5)}`,
);
add(
  "roll_noshow",
  "No-show",
  pin(W) + line("m24.5 17.5 15 15m0-15-15 15", R, 7),
);
add("roll_excused", "Excused", pin(W) + line("M22 25h20", N, 7));
add("roll_unmarked", "Not marked", pin(null));

// Positions: the formation board, a diamond seen from above and cut in four by two navy lines through the midpoints
// of its sides: the top cell is the centre, the side cells the wings (a wing lights both, as a lineup slot is just W),
// the bottom cell defence. The played cell is lit. The board's colour is the rank: a green board with the cell lit
// white is a first choice, a white board with the cell lit navy a lower choice. The goalie's board is flatter and sits
// over the crease, which is what lights; a skater lights the four cells over a dark crease. A blank white board is a
// member with nothing ranked. No other family is a diamond, and no letter has to be read at 22 px.
const BOARD = { full: [32, 26.5, 26.5], goalie: [21.5, 25, 16.5] }; // [cy, rx, ry]
const CREASE = { rx: 19, ry: 12, base: 59, inset: 4.5 }; // a low, wide half-ellipse, as the painted crease is
const board = ({
  c,
  w,
  d,
  g,
  rank = c || w || d || g || 2,
  crease = g !== undefined,
  ink: override = {},
}) => {
  const body = rank === 1 ? G : W;
  const ink = rank === 1 ? W : N;
  const [cy, rx, ry] = crease ? BOARD.goalie : BOARD.full;
  const diamondPath = `M32 ${cy - ry} ${32 + rx} ${cy} 32 ${cy + ry} ${32 - rx} ${cy}z`;
  const piece = (fill) =>
    `fill="${fill}" stroke="${fill}" stroke-width="5" stroke-linejoin="round"`;
  // Each cell is the board clipped to the wedge between the two cuts, so a lit cell keeps the board's rounded edge.
  const wedge = {
    c: [-1, -1, 1, -1],
    e: [1, -1, 1, 1],
    d: [1, 1, -1, 1],
    o: [-1, 1, -1, -1],
  };
  const lit = { c, e: w, o: w, d, ...override };
  let out = `<defs>${Object.entries(wedge)
    .map(
      ([k, [ax, ay, bx, by]]) =>
        `<clipPath id="cell_${k}"><path d="M32 ${cy}l${ax * rx * 3} ${ay * ry * 3}L${32 + bx * rx * 3} ${cy + by * ry * 3}z"/></clipPath>`,
    )
    .join("")}</defs><path d="${diamondPath}" ${piece(body)}/>`;
  for (const [k, v] of Object.entries(lit))
    if (v)
      out += `<g clip-path="url(#cell_${k})"><path d="${diamondPath}" ${piece(typeof v === "string" ? v : ink)}/></g>`;
  const [ex, ey] = [rx * 0.56, ry * 0.56];
  out += `<path d="M${32 - ex} ${cy - ey}L${32 + ex} ${cy + ey}M${32 + ex} ${cy - ey}L${32 - ex} ${cy + ey}" stroke="${N}" stroke-width="2.6"/>`;
  if (crease) {
    const { rx: cx_, ry: cy_, base, inset } = CREASE;
    const dome = (x, y, b) => `M${32 - x} ${b}A${x} ${y} 0 0 1 ${32 + x} ${b}z`;
    out += `<path d="${dome(cx_, cy_, base)}" ${piece(body)}/>`;
    if (g)
      out += `<path d="${dome(cx_ - inset, cy_ - inset, base - 1.5)}" fill="${ink}"/>`;
  }
  return out;
};
// Centre, wing and defence are told apart by silhouette, not by a lit cell: the faceoff circle, a lane along the
// boards, and the blue line in front of the net. A first choice is a green body with white marks, a lower choice a
// white body with navy marks, as on the board.
const place3 = {
  c: (body, ink) =>
    `<circle cx="32" cy="32" r="26.5" fill="${body}"/><circle cx="32" cy="32" r="15" fill="none" stroke="${ink}" stroke-width="3"/><circle cx="32" cy="32" r="5.5" fill="${ink}"/><path d="M32 17V11M32 47V53" stroke="${ink}" stroke-width="3" stroke-linecap="round"/>`,
  w: (body, ink) =>
    `<path d="M10 7V57" stroke="${body}" stroke-width="6" stroke-linecap="round"/><rect x="19" y="5.5" width="28" height="53" rx="14" fill="${body}"/><path d="M26 41 33 31 40 41M26 29 33 19 40 29" fill="none" stroke="${ink}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>`,
  d: (body, ink) =>
    `<rect x="5.5" y="9" width="53" height="19" rx="5" fill="${body}"/><path d="M12 18.5H52" stroke="${ink}" stroke-width="3.4" stroke-linecap="round"/><path d="M17 58V41Q17 33 25 33H39Q47 33 47 41V58z" fill="${body}" stroke="${body}" stroke-width="5" stroke-linejoin="round"/><path d="M25 52V43H39V52" fill="none" stroke="${ink}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>`,
};
for (const [key, name] of [
  ["c", "Centre"],
  ["w", "Wing"],
  ["d", "Defence"],
]) {
  add(`pos_${key}`, name, place3[key](G, W));
  add(`pos_${key}_alt`, `${name}, not first choice`, place3[key](W, N));
}
add("pos_g", "Goalie", board({ g: 1 }));
add("pos_g_alt", "Goalie, not first choice", board({ g: 2 }));
add(
  "pos_s",
  "Skater",
  `<path d="M32 4 55 27 32 50 9 27Z" fill="${W}" stroke="${W}" stroke-width="4" stroke-linejoin="round"/><path d="M18.5 13.5 45.5 40.5M45.5 13.5 18.5 40.5" stroke="${G}" stroke-width="3.2"/><path d="M9 58H49Q57 58 57 50" fill="none" stroke="${G}" stroke-width="5.5" ${round}/>`,
);
add("pos_any", "No positions ranked", board({}));
// The ranking (the Positions button): the board holding a ranking, the first choice green, two lower choices navy,
// the last unlit.
add(
  "sharpen_positions",
  "Positions",
  board({ rank: 2, ink: { c: G, e: N, o: N } }),
);

// Ranks: the captain's and alternate's letter as tackle twill sewn on a jersey, white letter on a green border with a
// stitched edge. It is the letter alone, with no tile or disc behind it.
// One piece of lettering with the jersey numbers: the same Anton face at FACE units tall. The twill border is 3 units
// outside the face, then the set keyline, so the whole letter (face + 2 x 3 + 2 x 2.5) is 57 units: 3.5 units clear.
const FACE = 46;
const twill = (letter) => {
  const s = FACE / CAP;
  const k = (u) => +(u / s).toFixed(1);
  const base = { x: 32, baseline: 32 + FACE / 2, height: FACE };
  return (
    run(letter, {
      ...base,
      fill: G,
      attrs: ` stroke="${G}" stroke-width="${k(6)}" stroke-linejoin="round"`,
    }) +
    run(letter, { ...base, fill: W }) +
    run(letter, {
      ...base,
      fill: "none",
      attrs: ` stroke="${N}" stroke-width="${k(1.1)}" stroke-dasharray="${k(2.2)} ${k(1.6)}"`,
    })
  );
};
add("rank_c", "Captain", twill("C"));
add("rank_a", "Alternate captain", twill("A"));

// Results: the standings letter W, L or T on a disc. Win is a green disc with a white W, loss a white disc with a navy
// L, tie half amber with a navy T; overtime or a shootout adds a clock tab. Discs with letters are only ever results.
const result = (mark, style, ot) => {
  const [cx, cy, r] = ot ? [29, 35, 25] : [32, 32, 27];
  const disc =
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${style === "win" ? G : W}"/>` +
    (style === "tie"
      ? `<path d="M${cx} ${cy - r}a${r} ${r} 0 0 0 0 ${2 * r}z" fill="${A}"/>`
      : "");
  const ink = style === "win" ? W : N;
  const letter = fitText(mark, {
    cx,
    cy: cy + 0.5,
    w: mark === "W" ? (ot ? 26 : 29) : 21,
    h: ot ? 26 : 29,
    fill: ink,
  });
  const tab = ot
    ? `<circle cx="51" cy="13" r="12" fill="${P}"/>${line("M51 7v6.5l4.5 3", N, 3.2)}`
    : "";
  return disc + letter + tab;
};
add("result_win", "Win", result("W", "win"));
add("result_loss", "Loss", result("L", "loss"));
add("result_tie", "Tie", result("T", "tie"));
add("result_otw", "Overtime or shootout win", result("W", "win", true));
add("result_otl", "Overtime or shootout loss", result("L", "loss", true));

// Jersey numbers: the number alone, white Anton on a transparent ground, FACE units tall like the rank letters, with
// the set keyline so the white survives Discord's light theme. 01 to 09 show one digit, as a jersey does; 00 shows
// both zeros (jersey 0 and 00 share number_00). Two digits are tracked tight and condensed to fit 46 units across.
const NUM_MAX_W = 46;
const jerseyNumber = (label) => {
  const natural = (runUnits(label, 55) * FACE) / CAP;
  return run(label, {
    baseline: 32 + FACE / 2,
    height: FACE,
    track: 55,
    sx: Math.min(1, NUM_MAX_W / natural),
  });
};
for (let n = 0; n < 100; n++) {
  const pad = String(n).padStart(2, "0");
  add(
    `number_${pad}`,
    `Jersey ${n === 0 ? "0 or 00" : n}`,
    jerseyNumber(n > 0 && n < 10 ? String(n) : pad),
  );
}

// Score digits: a lit seven-segment cell on a navy scoreboard face with a white bezel; unlit segments ghosted.
// The 1 is the scoreboard's narrow 1, centred in the cell with a flag, so it no longer reads as a stray bar at the
// right edge.
const T = 3.4;
const GAP = 1;
const hSeg = (y, x1 = 20.5, x2 = 43.5) =>
  `M${x1 + GAP} ${y}l${T} ${-T}H${x2 - GAP - T}l${T} ${T}-${T} ${T}H${x1 + GAP + T}z`;
const vSeg = (x, y1, y2) =>
  `M${x} ${y1 + GAP}l${T} ${T}V${y2 - GAP - T}l${-T} ${T}-${T}-${T}V${y1 + GAP + T}z`;
const SEG = {
  a: hSeg(14),
  g: hSeg(32),
  d: hSeg(50),
  f: vSeg(20.5, 14, 32),
  b: vSeg(43.5, 14, 32),
  e: vSeg(20.5, 32, 50),
  c: vSeg(43.5, 32, 50),
};
const LIT = {
  0: "abcdef",
  2: "abged",
  3: "abgcd",
  4: "fgbc",
  5: "afgcd",
  6: "afgedc",
  7: "abc",
  8: "abcdefg",
  9: "abcdfg",
};
const cell = `<rect x="9" y="3" width="46" height="58" rx="9" fill="${N}" stroke="${W}" stroke-width="2.5"/>`;
for (let n = 0; n < 10; n++) {
  const segs =
    n === 1
      ? Object.values(SEG)
          .map((d) => `<path d="${d}" fill="${A}" opacity=".14"/>`)
          .join("") +
        `<path d="${vSeg(33, 14, 32)}${vSeg(33, 32, 50)}" fill="${A}"/><path d="M33 13.6 24.5 20.5v3.6l8.5-5.6z" fill="${A}"/>`
      : Object.entries(SEG)
          .map(
            ([k, d]) =>
              `<path d="${d}" fill="${A}"${LIT[n].includes(k) ? "" : ' opacity=".14"'}/>`,
          )
          .join("");
  add(`number_${n}`, `Score ${n}`, cell + segs);
}

// Lines and pairs (owner's choice: the ordinal tag, number only). A line is a green tag pointing up the ice with an
// eyelet at its point; a pair is a white shield. The number fills the body.
const tag = `<path d="M9 9h33.5a4 4 0 0 1 3.1 1.5L60 32 45.6 53.5a4 4 0 0 1-3.1 1.5H9a6 6 0 0 1-6-6V15a6 6 0 0 1 6-6z" fill="${G}"/><circle cx="49.5" cy="32" r="3.2" fill="${N}"/>`;
// Four forward lines (a team can dress a fourth), three defence pairs.
for (const n of [1, 2, 3, 4])
  add(
    `line_${n}`,
    `Line ${n}`,
    tag + fitText(String(n), { cx: 24, cy: 32, w: 30, h: 38 }),
  );
const shield = `<path d="M8 7h48v25c0 14-10 22-24 27C18 54 8 46 8 32z" fill="${W}"/>`;
for (const n of [1, 2, 3])
  add(
    `pair_${n}`,
    `Defence pair ${n}`,
    shield + fitText(String(n), { cx: 32, cy: 29, w: 28, h: 34, fill: N }),
  );

// Penalty classes: an octagon, the referee's stop of play. Severity is the colour:
// white for the minor kinds, amber for a major or misconduct, red when it removes the player from the game.
const oct = (fill, dashed) => {
  const r = 28;
  const pts = [...Array(8)].map((_, i) => {
    const a = (Math.PI / 8) * (2 * i + 1);
    return `${(32 + r * Math.cos(a)).toFixed(2)} ${(32 + r * Math.sin(a)).toFixed(2)}`;
  });
  return dashed
    ? `<path d="M${pts.join("L")}z" fill="none" stroke="${W}" stroke-width="5" stroke-linejoin="round" stroke-dasharray="8.5 5"/>`
    : `<path d="M${pts.join("L")}z" fill="${fill}" stroke="${fill}" stroke-width="4" stroke-linejoin="round"/>`;
};
// Inside, a mark that survives 22 px with no text beside it (the early-warning line lists bare glyphs): tallies for
// a minor and a double minor (minutes differ between leagues, a count does not), the bench for a bench minor, PS for
// a penalty shot, the fixed minutes 5 and 10 for a major and a misconduct, GM for a game misconduct, an X for a match.
const bar = (x) =>
  `<rect x="${x - 3.5}" y="18" width="7" height="28" rx="1.5" fill="${N}"/>`;
const bench = `${line("M17 27h30", N, 6)}${line("M21 30v13M43 30v13", N, 5)}${line("M17 19h30", N, 4)}`;
for (const [key, title, fill, mark] of [
  ["minor", "Minor penalty", W, bar(32)],
  ["double", "Double minor", W, bar(25.5) + bar(38.5)],
  ["bench", "Bench minor", W, bench],
  [
    "shot",
    "Penalty shot",
    W,
    fitText("PS", { cy: 32.5, w: 42, h: 34, fill: N, track: 40 }),
  ],
  [
    "major",
    "Major penalty",
    A,
    fitText("5", { cy: 32, w: 24, h: 30, fill: N }),
  ],
  [
    "misconduct",
    "Misconduct",
    A,
    fitText("10", { cy: 32, w: 32, h: 30, fill: N, track: 60 }),
  ],
  [
    "game",
    "Game misconduct",
    R,
    fitText("GM", { cy: 32, w: 36, h: 27, fill: W, track: 70 }),
  ],
  ["match", "Match penalty", R, line("m22.5 22.5 19 19m0-19-19 19", W, 7)],
]) {
  add(`pen_${key}`, title, oct(fill) + mark);
}
add(
  "pen_unknown",
  "Penalty class unknown",
  oct(null, true) + fitText("?", { cy: 32, w: 20, h: 26 }),
);
// Ejected on the third penalty of a game: the red octagon with the exit, sent to the dressing room.
add(
  "sharpen_ejected",
  "Ejected",
  oct(R) +
    line("M30 19H20v26h10", W, 5) +
    line("M27 32h18m-6.5-6.5L45 32l-6.5 6.5", W, 5),
);

// People: a player (as roster_sub) with a state badge.
const person = `<circle cx="22" cy="17" r="11" fill="${W}"/><path d="M3 58v-8c0-12 8-20 19-20s19 8 19 20v8z" fill="${W}"/>`;
// Not yet decided: the same player drawn open (a solid outline; dashes beaded into noise on the light theme).
const personOpen = `<circle cx="22" cy="17" r="8.25" fill="none" stroke="${W}" stroke-width="5.5"/><path d="M5.75 55.25v-8c0-12 5.25-17.25 16.25-17.25s16.25 5.25 16.25 17.25v8z" fill="none" stroke="${W}" stroke-width="5.5" stroke-linejoin="round"/>`;
add("susp_active", "Suspended", person + badgeBan());
add("susp_likely", "Likely suspension", personOpen + badgeBan(A));
add("susp_served", "Suspension served", person + badgeCheck());

// The league: a pennant. Its badges say what the league holds about a player.
const pennant = `${line("M10 6v54", G, 6)}<path d="M13 8l46 15-46 15z" fill="${W}" stroke="${W}" stroke-width="2" stroke-linejoin="round"/><path d="M13 18l22 7-22 7z" fill="${G}"/>`;
const pennantSmall = `${line("M9 5v52", G, 5.5)}<path d="M12 7l40 13-40 13z" fill="${W}" stroke="${W}" stroke-width="2" stroke-linejoin="round"/><path d="M12 15l19 6-19 6z" fill="${G}"/>`;
add("sharpen_league", "League", pennant);
add(
  "sharpen_league_decides",
  "The league decides",
  pennantSmall + badgeQuestion(),
);
add("elig_roster", "Not on the league roster", pennantSmall + badgeMinus());
add("elig_approved", "League approval noted", pennantSmall + badgeCheck());
add(
  "elig_restricted",
  "On the league's restricted list",
  pennantSmall + badgeBan(),
);
// Playoff games counter: the cup.
add(
  "elig_playoff",
  "Playoff games",
  `${line("M17 13H9.5v4c0 7 4.5 11 10.5 11M47 13h7.5v4c0 7-4.5 11-10.5 11", W, 4.5)}<path d="M15 6h34v14c0 11-7.5 18-17 18S15 31 15 20z" fill="${W}"/><path d="M15 12h34" stroke="${G}" stroke-width="5"/><rect x="28" y="36" width="8" height="12" fill="${W}"/><rect x="17" y="47" width="30" height="11" rx="3" fill="${G}"/>`,
);
// Two-division rule: three division steps and a jump over one of them.
add(
  "elig_division",
  "Division gap",
  `<path d="M4 58V46h17V34h17V22h22v36z" fill="${W}" stroke="${W}" stroke-width="2" stroke-linejoin="round"/><path d="M38 34h-2v-1M21 46h-2" stroke="${N}" stroke-width="0"/>${line("M10 38C12 20 30 9 47 13", R, 5)}${line("m39.5 7 8.5 6-6 8", R, 5)}`,
);

// Jerseys: one silhouette, light or dark body; luminance, not hue, tells them apart.
const jersey = (body, trim) =>
  `<path d="M22 6h20l18 9-6 16-8-4v31H18V27l-8 4-6-16z" fill="${body}"/><path d="M22 6c2 7 18 7 20 0" fill="none" stroke="${trim}" stroke-width="4"/><path d="M18 44h28" stroke="${trim}" stroke-width="5"/><path d="M8 20l6 3m42-3-6 3" stroke="${trim}" stroke-width="4" stroke-linecap="round"/>`;
add("jersey_light", "Light jerseys", jersey(W, G));
add(
  "jersey_dark",
  "Dark jerseys",
  jersey(N, G).replace(
    `fill="${N}"`,
    `fill="${N}" stroke="${W}" stroke-width="3.5" stroke-linejoin="round"`,
  ),
);

// Links between a Discord member, a Sharpen person and a league player: a chain.
// A suggested link is not closed yet: its second link is open, with one break showing above the badge (the old run of
// dashes beaded into noise on the light theme).
const chain = (left, right, openRight) =>
  `<rect x="5" y="22" width="30" height="20" rx="10" fill="none" stroke="${left}" stroke-width="7" transform="rotate(-35 20 32)"/><rect x="29" y="22" width="30" height="20" rx="10" fill="none" stroke="${right}" stroke-width="7"${openRight ? ' stroke-dasharray="33 8.4" stroke-dashoffset="20"' : ""} transform="rotate(-35 44 32)"/>`;
add("link_linked", "Linked", chain(W, G));
add("link_suggested", "Link suggested", chain(W, W, true) + badgeQuestion());
add("link_conflict", "Link conflict", chain(W, W) + badgeBang());
add(
  "link_unlinked",
  "Not linked",
  `<rect x="1" y="26" width="26" height="18" rx="9" fill="none" stroke="${W}" stroke-width="7" transform="rotate(-35 14 35)"/><rect x="37" y="20" width="26" height="18" rx="9" fill="none" stroke="${W}" stroke-width="7" transform="rotate(-35 50 29)"/>${line("M30 12l2 7m6-5-3 6M26 52l3-6m6 8-2-7", A, 3.5)}`,
);

// ---------------------------------------------------------------------------------------------------------------
// Singletons
// ---------------------------------------------------------------------------------------------------------------
const sticks = (dx = 0) =>
  `<path d="M${14 + dx} 6l22 36" stroke="${W}" stroke-width="7" stroke-linecap="round"/><path d="M${50 + dx} 6 ${28 + dx} 42" stroke="${W}" stroke-width="7" stroke-linecap="round"/>${line(`M${36 + dx} 42c1 5 5 7 12 7h8`, G, 7)}${line(`M${28 + dx} 42c-1 5-5 7-12 7H${8 + dx}`, G, 7)}`;
const puck = (cx = 32, cy = 50, r = 12, fill = N) => {
  const ry = +(r * 0.42).toFixed(1);
  const h = +(r * 0.45).toFixed(1);
  return `<path d="M${cx - r} ${cy}v${h}a${r} ${ry} 0 0 0 ${2 * r} 0v-${h}z" fill="${fill}" stroke="${W}" stroke-width="2.5" stroke-linejoin="round"/><ellipse cx="${cx}" cy="${cy}" rx="${r}" ry="${ry}" fill="${fill}" stroke="${W}" stroke-width="2.5"/>`;
};
const calendar = `<rect x="5" y="11" width="44" height="40" rx="7" fill="${W}"/><path d="M5 23h44" stroke="${G}" stroke-width="5"/><path d="M16 6v11m22-11v11" stroke="${G}" stroke-width="6" stroke-linecap="round"/><g fill="${G}"><circle cx="15" cy="32" r="2.6"/><circle cx="25" cy="32" r="2.6"/><circle cx="35" cy="32" r="2.6"/><circle cx="15" cy="41" r="2.6"/></g>`;
const clipboard = `<rect x="7" y="9" width="38" height="50" rx="6" fill="${W}"/><rect x="16" y="4" width="20" height="10" rx="3" fill="${G}"/><path d="M15 26h22M15 36h22M15 46h12" stroke="${N}" stroke-width="4.5" stroke-linecap="round"/>`;
const bell = `<path d="M32 6c-11 0-17 8-17 18v12l-6 9h46l-6-9V24c0-10-6-18-17-18z" fill="${W}"/><path d="M25 50a7 7 0 0 0 14 0z" fill="${G}"/>`;
const net = `<path d="M6 54V22c0-8 6-12 14-12h24c8 0 14 4 14 12v32" fill="none" stroke="${W}" stroke-width="6" ${round}/><path d="M14 22h36M14 32h36M14 42h36M22 16v38M32 14v40M42 16v38" stroke="${W}" stroke-width="2" opacity=".7"/><path d="M3 56h58" stroke="${G}" stroke-width="5" stroke-linecap="round"/>`;
const slot = (extra = "") =>
  `<rect x="9" y="9" width="46" height="46" rx="10" fill="none" stroke="${W}" stroke-width="6"${extra}/>`;
const syncArrows = (head = G, failed = false) =>
  `${line("M13 29A20 20 0 0 1 49 20", W, 7)}${line("M36 20h14V6", head, 7)}${failed ? "" : line("M51 35A20 20 0 0 1 15 44", W, 7)}${line(failed ? "M28 44H14v14" : "M28 44H14v14", head, 7)}${failed ? line("M30 50.5A20 20 0 0 1 15 44", W, 7) : ""}`;

const singles = {
  game: ["Game", sticks() + puck(32, 47, 12)],
  game_manage: [
    "Manage game",
    `<path d="M10 7l22 34" stroke="${W}" stroke-width="7" stroke-linecap="round"/><path d="M46 7 24 41" stroke="${W}" stroke-width="7" stroke-linecap="round"/>${line("M32 41c0 4 3 6 10 6", G, 7)}${line("M24 41c0 4-3 6-10 6H6", G, 7)}` +
      badge(
        G,
        `<rect x="38.5" y="38" width="15" height="17.5" rx="2.5" fill="${W}"/><rect x="42" y="35.5" width="8" height="5.5" rx="1.5" fill="${N}"/><path d="M42 46h8M42 51h5" stroke="${N}" stroke-width="2.6" stroke-linecap="round"/>`,
      ),
  ],
  game_day: [
    "Game day",
    `<path d="M4 22h16M8 32h14M4 42h16" stroke="${G}" stroke-width="5" stroke-linecap="round"/><ellipse cx="42" cy="38" rx="19" ry="8" fill="${N}" stroke="${W}" stroke-width="3"/><path d="M23 38v-8h38v8" fill="${N}"/><path d="M23 30v8m38-8v8" stroke="${W}" stroke-width="3"/><ellipse cx="42" cy="30" rx="19" ry="8" fill="${N}" stroke="${W}" stroke-width="3"/><path d="M34 29h16" stroke="${G}" stroke-width="3" stroke-linecap="round"/>`,
  ],
  game_live: [
    "In progress",
    `<circle cx="32" cy="32" r="10" fill="${R}"/>${line("M17 17a21 21 0 0 0 0 30M47 17a21 21 0 0 1 0 30", W, 6)}${line("M9 9a32 32 0 0 0 0 46M55 9a32 32 0 0 1 0 46", G, 5)}`,
  ],
  game_final: [
    "Final",
    `${line("M12 6v54", G, 6)}<path d="M15 8h40v30H15z" fill="${W}"/><path d="M15 8h10v10H15zm20 0h10v10H35zM25 18h10v10H25zm20 0h10v10H45zM15 28h10v10H15zm20 0h10v10H35z" fill="${N}"/>`,
  ],
  game_forfeit: [
    "Forfeit",
    `${line("M12 6v54", G, 6)}<path d="M15 9c10-4 16 4 26 0s12-2 16-2v28c-4 0-6-2-16 2s-16-4-26 0z" fill="${W}"/>`,
  ],
  game_cancelled: ["Cancelled", calendar + badgeX()],
  game_moved: ["Moved", calendar + badgeArrow()],
  game_home: [
    "Home",
    `<path d="M32 6 4 30h8v26h40V30h8z" fill="${W}" stroke="${W}" stroke-width="2" stroke-linejoin="round"/><rect x="26" y="38" width="12" height="18" rx="2" fill="${G}"/>`,
  ],
  game_away: [
    "Away",
    `<path d="M8 20h40c5 0 9 4 9 9v19H8z" fill="${W}" stroke="${W}" stroke-width="2" stroke-linejoin="round"/><path d="M14 26h9v9h-9zm14 0h9v9h-9zm14 0h9v9h-9z" fill="${N}"/><path d="M8 41h49" stroke="${G}" stroke-width="3"/><circle cx="19" cy="50" r="6" fill="${G}"/><circle cx="46" cy="50" r="6" fill="${G}"/>`,
  ],
  rink: [
    "Rink",
    `<rect x="5" y="12" width="54" height="40" rx="18" fill="none" stroke="${W}" stroke-width="6"/><path d="M32 15v34" stroke="${R}" stroke-width="3.5"/><path d="M20 15v34m24-34v34" stroke="${G}" stroke-width="3.5"/><circle cx="32" cy="32" r="6" fill="none" stroke="${G}" stroke-width="3"/>`,
  ],
  locker: [
    "Locker room",
    `<rect x="6" y="6" width="23" height="52" rx="3.5" fill="${W}"/><rect x="35" y="6" width="23" height="52" rx="3.5" fill="${W}"/><path d="M11 14h13M11 19.5h13M11 25h13M40 14h13M40 19.5h13M40 25h13" stroke="${N}" stroke-width="2.6" ${round}/><rect x="22" y="35" width="3.6" height="11" rx="1.8" fill="${G}"/><rect x="39" y="35" width="3.6" height="11" rx="1.8" fill="${G}"/>`,
  ],
  venue: [
    "Venue",
    `<path d="M6 27Q32 5 58 27V57H6Z" fill="${W}" stroke="${W}" stroke-width="2" stroke-linejoin="round"/><path d="M11 32Q32 15 53 32" fill="none" stroke="${G}" stroke-width="4.2" ${round}/><rect x="24.5" y="39" width="15" height="18" rx="2.5" fill="${N}"/>`,
  ],
  lineup_draft: [
    "Lineup draft",
    clipboard + badge(P, `<path d="m39.5 52.5 2-7 9-9 5 5-9 9z" fill="${N}"/>`),
  ],
  lineup_published: ["Lineup published", clipboard + badgeCheck()],
  lineup_rebuild: [
    "Rebuild lineup",
    clipboard +
      badge(
        A,
        `${line("M53 47a7 7 0 1 1-2.2-5.1", N, 4)}<path d="M53.5 36.5v7h-7z" fill="${N}" stroke="${N}" stroke-width="2" stroke-linejoin="round"/>`,
      ),
  ],
  goalie_start: [
    "Starting goalie",
    `<path d="M32 4c-15 0-23 10-23 25 0 17 12 30 23 31 11-1 23-14 23-31C55 14 47 4 32 4z" fill="${W}"/><path d="M19 30h26M19 40h26M26 24v26m12-26v26" stroke="${G}" stroke-width="4" stroke-linecap="round"/>${line("M19 24h26v8c0 12-6 18-13 18s-13-6-13-18z", G, 4)}`,
  ],
  roster_spare: [
    "Spare",
    `<rect x="4" y="26" width="56" height="10" rx="4" fill="${W}"/><rect x="4" y="12" width="56" height="9" rx="4" fill="${W}"/><path d="M12 36v18m40-18v18" stroke="${G}" stroke-width="7" stroke-linecap="round"/>`,
  ],
  roster_sub: [
    "Sub",
    person + badge(G, line("M38 43h14l-4-4M54 50H40l4 4", W, 4)),
  ],
  roster_short: [
    "Open slot",
    slot(' stroke-dasharray="30 11.71" stroke-dashoffset="22.85"') +
      line("M21 32h22", A, 8),
  ],
  roster_full: [
    "Lineup full",
    `<rect x="9" y="9" width="46" height="46" rx="10" fill="${W}"/><rect x="16.5" y="16.5" width="31" height="31" rx="5" fill="${G}"/>${line("m22.5 32.5 6.5 6.5 12.5-13.5", W, 5.5)}`,
  ],
  roster_scratch: ["Scratched", slot() + line("M44 20 20 44", A, 7)],
  mvp: [
    "MVP",
    `<path d="M32 3l8.5 18.5L61 24 46 38.5 50 59 32 49 14 59l4-20.5L3 24l20.5-2.5z" fill="${A}" stroke="${A}" stroke-width="2" stroke-linejoin="round"/>${line("M32 16l4 9", W, 4)}`,
  ],
  stat_goal: ["Goal", net + puck(32, 40, 13)],
  stat_assist: [
    "Assist",
    `${line("M18 40C22 22 34 14 50 14", W, 6)}${line("m40 5 12 9-11 10", G, 6)}${puck(18, 48, 13)}`,
  ],
  // Penalty minutes: the referee's whistle.
  stat_penalty: [
    "Penalty minutes",
    `<circle cx="25" cy="38" r="17" fill="${W}"/><path d="M25 21h31a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H38z" fill="${W}"/><circle cx="25" cy="38" r="6.5" fill="${G}"/><path d="M47 21v14" stroke="${N}" stroke-width="3"/>`,
  ],
  stat_save: ["Save", net + badgeCheck()],
  stat_shutout: [
    "Shutout",
    net + badge(G, fitText("0", { cx: 46, cy: 46, w: 14, h: 18 })),
  ],
  sync: ["Sync", syncArrows()],
  sync_failed: ["Sync failed", syncArrows(W, true) + badgeX()],
  reminder: ["Reminder", bell],
  reminder_off: [
    "Reminders off",
    `${bell}<path d="M8 8l48 48" stroke="${N}" stroke-width="10" stroke-linecap="round"/><path d="M8 8l48 48" stroke="${R}" stroke-width="5" stroke-linecap="round"/>`,
  ],
  quiet: [
    "Quiet hours",
    `<path d="M38 5a27 27 0 1 0 21 38A22 22 0 0 1 38 5z" fill="${W}"/>${line("M41 15h10l-10 11h10", G, 4)}`,
  ],
  dm_blocked: [
    "DMs blocked",
    `<rect x="4" y="12" width="46" height="34" rx="5" fill="${W}"/>${line("m8 16 19 16 19-16", G, 4.5)}${badgeMinus()}`,
  ],
  note: [
    "Note",
    `<path d="M8 8h48v36H30l-14 12v-12H8z" fill="${W}" stroke="${W}" stroke-width="2" stroke-linejoin="round"/><path d="M17 20h30M17 31h20" stroke="${G}" stroke-width="5" stroke-linecap="round"/>`,
  ],
  // The rulebook: a green-spined book with a bookmark.
  rules: [
    "Rules",
    `<rect x="11" y="5" width="42" height="54" rx="5" fill="${W}"/><path d="M11 10a5 5 0 0 1 5-5h4v54h-4a5 5 0 0 1-5-5z" fill="${G}"/><path d="M38 5v20l5.5-4.5L49 25V5z" fill="${G}"/><path d="M26 34h20M26 43h20M26 52h13" stroke="${N}" stroke-width="3.5" stroke-linecap="round"/>`,
  ],
  // An appeal and its deadline: the gavel.
  appeal: [
    "Appeal",
    `<rect x="12" y="13" width="30" height="15" rx="3.5" fill="${W}" transform="rotate(-40 27 20.5)"/><path d="M14.5 26.5 26.5 12.6" stroke="${G}" stroke-width="3.5"/><path d="M27.5 33.5 39.5 19.6" stroke="${G}" stroke-width="3.5"/>${line("M33 31 55 50", W, 6.5)}<rect x="5" y="51" width="32" height="8" rx="3" fill="${G}"/>`,
  ],
};
for (const [key, [title, body]] of Object.entries(singles))
  add(`sharpen_${key}`, title, body);

// ---------------------------------------------------------------------------------------------------------------
// The app's own emoji: the final mark (four bars) on the set's grid.
const MARK = [
  "M3.897 0.103A0.351 0.351 0 0 1 4.145 0L14.649 0A0.351 0.351 0 0 1 15 0.351L15 2.649A0.351 0.351 0 0 1 14.649 3L1.847 3A0.351 0.351 0 0 1 1.599 2.401ZM0 4.351A0.351 0.351 0 0 1 0.351 4L3.855 4A0.351 0.351 0 0 1 4.103 4.103L6.401 6.401A0.351 0.351 0 0 1 6.153 7L0.351 7A0.351 0.351 0 0 1 0 6.649ZM15 10.649A0.351 0.351 0 0 1 14.649 11L11.145 11A0.351 0.351 0 0 1 10.897 10.897L8.599 8.599A0.351 0.351 0 0 1 8.847 8L14.649 8A0.351 0.351 0 0 1 15 8.351Z",
  "M11.103 14.897A0.351 0.351 0 0 1 10.855 15L0.351 15A0.351 0.351 0 0 1 0 14.649L0 12.351A0.351 0.351 0 0 1 0.351 12L13.153 12A0.351 0.351 0 0 1 13.401 12.599Z",
];
// The Sharpening module: a blade edge with sparks flying off it.
add(
  "sharpen_sharpening",
  "Sharpening",
  `<path d="M8 40H50Q58 40 58 28" fill="none" stroke="${W}" stroke-width="8" ${round}/><path d="M12 50H46" fill="none" stroke="${G}" stroke-width="4" stroke-linecap="round"/><path d="M20 22 24 29M32 16 34 26M44 20 41 27" fill="none" stroke="${G}" stroke-width="3.4" stroke-linecap="round"/>`,
);
add(
  "sharpen",
  "Sharpen",
  `<g transform="translate(5.5 5.5) scale(3.4)"><path d="${MARK[0]}" fill="${W}"/><path d="${MARK[1]}" fill="${G}"/></g>`,
);

// ---------------------------------------------------------------------------------------------------------------
// Keyline retrofit (T39): the shipped glyphs the team messages reuse, wrapped in the same keyline so their white
// parts survive the light theme. Same names, same art; the few that reach the edge shrink a little to fit the line.
// ---------------------------------------------------------------------------------------------------------------
const RETROFIT = {
  team: 1,
  calendar: 1,
  stats: 1,
  people: 0.95,
  activity: 0.94,
  next: 1,
  back: 1,
  warning: 0.92,
  privacy: 1,
  // The rest of the older white-bodied set: white parts vanished on the light theme.
  blade: 1,
  cycles: 1,
  dashboard: 1,
  cancel: 1,
  help: 1,
  history: 1,
  label: 1,
  pool: 1,
  left_skate: 1,
  right_skate: 1,
  radius: 1,
  register: 1,
  request: 1,
  reserved: 1,
  skipped: 1,
  ring_low: 1,
  servers: 1,
  settings: 1,
  scan: 1,
  waitlist: 1,
  hollow_change: 1,
};
for (const [key, k] of Object.entries(RETROFIT)) {
  const file =
    key === "sharpen" || key.startsWith("hollow_") ? key : `sharpen_${key}`;
  const source = await fs.readFile(new URL(`${file}.svg`, out), "utf8");
  const title = source.match(/<title>(.*?)<\/title>/)?.[1] ?? key;
  // A glyph already retrofitted (a rerun) is unwrapped as it stands, so the keyline and the shrink apply once.
  const done = source.match(/<g filter="url\(#k\)">([\s\S]*)<\/g><\/svg>\s*$/);
  let inner = done
    ? done[1]
    : source
        .replace(/^[\s\S]*?<svg[^>]*>/, "")
        .replace(/<\/svg>\s*$/, "")
        .replace(/<title>.*?<\/title>/, "");
  // The app mark is drawn on a 352-unit canvas, not 64: map it onto the set's canvas first.
  const box = source.match(/viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) /);
  if (!done && box && +box[3] !== 64)
    inner = `<g transform="scale(${+(64 / +box[3]).toFixed(5)}) translate(${-box[1]} ${-box[2]})">${inner}</g>`;
  const wrapper =
    /^<g transform="translate\([^"]*\) scale\([^"]*\)">([\s\S]*)<\/g>$/;
  while (done && wrapper.test(inner)) inner = inner.replace(wrapper, "$1");
  add(
    file,
    title,
    k === 1
      ? inner
      : `<g transform="translate(32 32) scale(${k}) translate(-32 -32)">${inner}</g>`,
  );
}

// Hollow sizes (T39): the fraction in white Anton with the set keyline, a green fraction bar and the inch marks. Whole number
// on the left, numerator above, denominator below, so 1-1/2 reads as one and a half, not eleven over two.
const HOLLOW = {
  1: ["1 inch", "1"],
  "1_1_2": ["1-1/2 inch", "1", "1", "2"],
  "1_1_4": ["1-1/4 inch", "1", "1", "4"],
  "1_1_8": ["1-1/8 inch", "1", "1", "8"],
  "1_3_4": ["1-3/4 inch", "1", "3", "4"],
  "1_2": ["1/2 inch", "", "1", "2"],
  "1_4": ["1/4 inch", "", "1", "4"],
  "3_4": ["3/4 inch", "", "3", "4"],
  "3_8": ["3/8 inch", "", "3", "8"],
  "5_8": ["5/8 inch", "", "5", "8"],
  "7_8": ["7/8 inch", "", "7", "8"],
  "5_16": ["5/16 inch", "", "5", "16"],
  "7_16": ["7/16 inch", "", "7", "16"],
  "9_16": ["9/16 inch", "", "9", "16"],
  "11_16": ["11/16 inch", "", "11", "16"],
  "13_16": ["13/16 inch", "", "13", "16"],
  "15_16": ["15/16 inch", "", "15", "16"],
};
const inchMarks = line("M49 8v8M55 8v8", G, 3.5);
for (const [key, [label, whole, num, den]] of Object.entries(HOLLOW)) {
  let body;
  if (!num) {
    body = fitText(whole, { cx: 27, cy: 33, w: 30, h: 46 }) + inchMarks;
  } else {
    // Stacked fraction: numerator, green bar, denominator; a whole number stands to its left.
    const cx = whole ? 41 : 29;
    const w = whole ? 16 : 30;
    body =
      (whole
        ? fitText(whole, { cx: 14, cy: 33, w: 14, h: 44, track: 20 })
        : "") +
      fitText(num, { cx, cy: 19, w, h: 20, track: 20 }) +
      line(`M${cx - w / 2} 33h${w}`, G, 4) +
      fitText(den, { cx, cy: 47, w, h: 20, track: 20 }) +
      inchMarks;
  }
  add(`hollow_${key}`, `${label} hollow`, body);
}

// ---------------------------------------------------------------------------------------------------------------
// Safe area. The keyline is a 2.5-unit dilation, so a body reaching the edge loses its outline to the canvas. Every
// glyph keeps 3 units (6 px at 128) clear of the canvas on every side, keyline included: the body must sit inside
// [5.5, 58.5]. Each family is scaled by one factor and shifted by one offset (the largest that fits its widest member),
// so a row of the family keeps an even size, weight and baseline; a family that already fits is left alone.
// ---------------------------------------------------------------------------------------------------------------
const SAFE = [KEY + 3, 64 - KEY - 3];
const extent = (body) => {
  const probe = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-16 -16 96 96">${body}</svg>`;
  const img = new Resvg(probe, {
    fitTo: { mode: "width", value: 768 },
    font: { loadSystemFonts: false },
  }).render();
  const px = img.pixels;
  let [x0, y0, x1, y1] = [768, 768, -1, -1];
  for (let y = 0; y < 768; y++)
    for (let x = 0; x < 768; x++)
      if (px[(y * 768 + x) * 4 + 3] > 20) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x + 1);
        y1 = Math.max(y1, y + 1);
      }
  return [x0 / 8 - 16, y0 / 8 - 16, x1 / 8 - 16, y1 / 8 - 16];
};
const familyOf = (name) => {
  // The redrawn skater fits on its own, so the position boards keep their shared fit.
  if (name === "pos_s") return "pos_s";
  if (/^pos_[cwd](_alt)?$/.test(name)) return "pos_cwd";
  if (/^number_\d$/.test(name)) return "score";
  if (/^number_\d\d$/.test(name)) return "jersey_number";
  const m = name.match(/^sharpen_(game|stat|roster|reminder|sync|lineup|link)/);
  if (m) return `sharpen_${m[1]}`;
  return name.startsWith("sharpen_") ? name : name.split("_")[0];
};
const span = SAFE[1] - SAFE[0];
const place = (u, k) => {
  const sx = [32 + (u[0] - 32) * k, 32 + (u[2] - 32) * k];
  const sy = [32 + (u[1] - 32) * k, 32 + (u[3] - 32) * k];
  const shift = (lo, hi) =>
    lo < SAFE[0] ? SAFE[0] - lo : hi > SAFE[1] ? SAFE[1] - hi : 0;
  const [dx, dy] = [shift(...sx), shift(...sy)];
  return {
    dx,
    dy,
    transform: `translate(${+(dx + 32 * (1 - k)).toFixed(3)} ${+(dy + 32 * (1 - k)).toFixed(3)}) scale(${+k.toFixed(4)})`,
  };
};
const families = {};
const fitLog = {};
const extents = {};
for (const name of Object.keys(glyphs)) {
  extents[name] = extent(glyphs[name][1]);
  const u = extents[name];
  const k = Math.min(1, span / (u[2] - u[0]), span / (u[3] - u[1]));
  // A glyph far wider than the safe area (cut by the canvas as drawn) is fitted alone, so it does not shrink its family.
  if (k < 0.85) {
    const { dx, dy, transform } = place(u, k);
    glyphs[name][1] = `<g transform="${transform}">${glyphs[name][1]}</g>`;
    fitLog[name] = {
      scale: +k.toFixed(3),
      dx: +dx.toFixed(2),
      dy: +dy.toFixed(2),
      alone: true,
    };
  } else {
    const family = familyOf(name);
    families[family] ??= [];
    families[family].push(name);
  }
}
for (const [fam, names] of Object.entries(families)) {
  const boxes = names.map((n) => extents[n]);
  const u = [
    Math.min(...boxes.map((b) => b[0])),
    Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])),
    Math.max(...boxes.map((b) => b[3])),
  ];
  const k = Math.min(1, span / (u[2] - u[0]), span / (u[3] - u[1]));
  const { dx, dy, transform: t } = place(u, k);
  if (k === 1 && !dx && !dy) continue;
  for (const n of names)
    glyphs[n][1] = `<g transform="${t}">${glyphs[n][1]}</g>`;
  fitLog[fam] = {
    scale: +k.toFixed(3),
    dx: +dx.toFixed(2),
    dy: +dy.toFixed(2),
    members: names.length,
  };
}

// ---------------------------------------------------------------------------------------------------------------
await fs.mkdir(out, { recursive: true });
let largest = 0;
for (const [name, [title, body]] of Object.entries(glyphs)) {
  if (name.length > 32 || !/^[a-z0-9_]+$/.test(name))
    throw new Error(`Bad emoji name ${name}`);
  const source = svg(
    title,
    body,
    /^number_\d\d$/.test(name) ? KEY_NUMBER : KEY,
  );
  const png = new Resvg(source, {
    fitTo: { mode: "width", value: 128 },
    font: { loadSystemFonts: false },
  })
    .render()
    .asPng();
  largest = Math.max(largest, png.length);
  await fs.writeFile(new URL(`${name}.svg`, out), source);
  await fs.writeFile(new URL(`${name}.png`, out), png);
}
const retro = Object.keys(RETROFIT).length;
console.log(
  `Generated ${Object.keys(glyphs).length} emojis (${retro} keyline retrofits of shipped glyphs); largest PNG ${largest} bytes.`,
);
