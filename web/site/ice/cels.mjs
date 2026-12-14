// The sheet is a same-origin sprite. Each piece has a local pivot so the live
// play and the no-script poster can share both the drawing and its joint angles.
const ink = "#10171c";
const white = "#f5f8f9";
const lime = "#c9fa3d";
const steel = "#8196a4";
const stroke = `stroke="${ink}" stroke-width="1.65" stroke-linejoin="round"`;
const shape = (d, color, attrs = "") =>
  `<path fill="${color}" d="${d}" ${attrs}/>`;
const cut = (d, fill) => shape(d, fill, stroke);
const line = (d, color, width) =>
  shape(d, "none", `stroke="${color}" stroke-width="${width}"`);
const rect = (x, y, w, h, color) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`;
const repeat = (n, make) =>
  Array.from({ length: n }, (_, i) => make(i)).join("");

function kit(light) {
  const color = light ? white : lime;
  const shade = light ? "#c3d3dd" : "#88b325";
  const trim = light ? "#243038" : "#202b31";
  const edge = light ? lime : white;
  const helmet = light ? white : "#34434c";
  return {
    sweater: [
      cut(
        "M-12 2L-10-19L-13-29Q-10-39 5-39L13-35L12-25L9-13L12 1L8 4H-10Z",
        color,
      ),
      shape("M-11 1L-9-19L-12-29L-7-30L-1-21L-3-9L4 2H-9Z", shade),
      shape("M-12-29Q-9-39 5-38L12-35V-31L5-32L-1-28Z", trim),
      shape("M-11-29L-1-28L5-32L12-31V-29L6-30L-1-26L-10-27Z", edge),
      shape("M-11-6L10-7L11-2L-11-1Z", trim),
      line("M-11-4L11-5", edge, 1.5),
      shape("M-8-11L0-23H4L-4-11ZM-2-11L6-23H9L2-11Z", trim),
    ].join(""),
    lid: [
      cut("M-7-2H9L8 7L5 11H-3L-6 6Z", "#243038"),
      cut("M-10-2Q-10-11 1-11Q10-11 11-3L13-2V0H3L1 6H-5L-6 3L-10 2Z", helmet),
      shape(
        "M-9-2Q-9-7-3-9L-4-3L1 0L0 5H-4L-6 2L-9 1Z",
        light ? shade : "#192329",
      ),
      line("M-4-7L5-7", light ? steel : white, 1.3),
      line("M3 0L3 8L8 9L11 5L12 0M3 4H11M7 0V8", "#b6cad2", 1.5),
      line("M-2 1L-2 4", light ? ink : steel, 1.6),
    ].join(""),
    shin: [
      cut("M-5-2L0-5L6-3L7 6L3 23L-4 23L-6 6Z", color),
      shape("M-4-2L-1-3L1 3L-1 22H-3Z", shade),
      shape("M-5 7H6L5 13H-4Z", trim),
      line("M-4 11H5", edge, 1.6),
    ].join(""),
    arm: [
      cut("M-8 1Q-8-8 3-7L8-3L7 9L5 17L-5 18Z", color),
      shape("M-7 1L-4-4L-1 8L-4 16Z", shade),
      shape("M-7 4L7 1V5L-6 8Z", trim),
      line("M-6 8L7 5", edge, 1.6),
    ].join(""),
    cuff: [
      cut("M-6 0L-2-4L5-2L7 6L4 17H-4Z", color),
      shape("M-5 0L-1-2L1 16H-4Z", shade),
      shape("M-5 7L6 5L5 10L-4 12Z", trim),
      line("M-4 11L5 9", edge, 1.5),
    ].join(""),
  };
}

// One unbroken dark profile on the ice. The thin white runner sits below
// the chassis, at the origin, even when the boot rolls up on its toe.
const gear = {
  shorts: [
    cut("M-11-4Q-5-9 9-6L11 6L9 16L-8 17L-12 6Z", "#243139"),
    shape("M-10-3L-3-6L2 6L-2 15H-7Z", "#162127"),
  ].join(""),
  thigh: [
    cut("M-8-2L2-6Q9-4 10 4L9 15L4 21L-8 19L-10 3Z", "#303e47"),
    shape("M-7-2L-2-3L1 7L-1 19L-7 18Z", "#172329"),
    line("M-4 4L-3 15", steel, 1.8),
  ].join(""),
  boot: [
    cut("M-8-4L-10-14L-4-13L-2-15H3L6-10L13-7L14-4Z", "#27343c"),
    shape("M-6-12L2-12L7-8H-4Z", "#4b606d"),
    line("M1-12L-1-10M4-10L2-8", white, 1.2),
    shape("M-6-4H11L9-1H-5Z", white),
    line("M-8-.75H11L15-2.5", ink, 2.1),
  ].join(""),
  glove: [
    cut("M-6-5L-2-7L5-4L7 1L3 7H-4L-7 3Z", "#26333b"),
    shape("M-5-5L-2-6L4-3L5 0H-6Z", "#566d79"),
    line("M-4 2H3", white, 1.5),
  ].join(""),
  shaft: `${rect(-1.7, -5, 3.4, 72, ink)}${rect(-1.2, 34, 1.1, 30, steel)}${rect(-2.1, -5, 4.2, 3.7, lime)}`,
  blade: [
    shape("M-2-4L2-3H9L17-4L18-2L16 .2H2Q-1 .2-2-4", ink),
    line("M0-3H13M10-3V0M12-3V0", "#91a7b2", 1.25),
  ].join(""),
  biscuit: `<path d="M-6-3V0Q0 3 6 0V-3Z" fill="#090e10"/><ellipse cy="-3" rx="6" ry="2.2" fill="#31424c" stroke="#0a1014" stroke-width="1.4"/>`,
  edge: shape("M0 0Q-15-2-30-13L-20-4L-45-8L-30-2Z", "#acccd9"),
  scrape: line("M-48 0Q-23 1 0 0", "#8bafbd", 1.4),
};
const keeper = {
  coat: [
    cut("M-19 1L-16-18L-20-31Q-16-40-4-39L12-37L18-28L17-10L14 2L-11 4Z", lime),
    shape("M-18 0L-15-18L-19-31L-10-36L-4-26L-8-20L-5-7L5 1Z", "#88b325"),
    shape("M-19-31Q-14-40-4-38L12-36L16-29L4-32L-3-27Z", ink),
    shape("M-17-8L15-10V-4L-18-2Z", ink),
    line("M-18-5L15-7", white, 1.6),
  ].join(""),
  collar: cut("M-12 2L-10-8L5-9L10-5L8 5L-4 7Z", "#283943"),
  mask: [
    cut("M-11 3L-12-6Q-10-15 1-15Q12-14 12-4L11 5L6 12L-2 11L-4 6Z", white),
    shape("M-10 2L-11-6L-5-11L-4-1L1 8L-5 4Z", "#b3c5cf"),
    line("M-6-7L-4-8M-6-3L-4-4", ink, 1.5),
    shape("M-1-13L6-12L8-10L1-11Z", lime),
  ].join(""),
  cage: [
    cut("M-7-6L6-6L8 1L3 6H-4L-7 1Z", ink),
    line("M-7-2H7M-6 2H7M-2-6V6M3-6V6", steel, 1.4),
  ].join(""),
  pad: [
    cut("M-10-1L-9-40L-6-46H8L11-42L11-5L10-1Z", white),
    shape("M-9-2L-8-40L-5-45H-2L-3-10L-6-2Z", "#b4c8d4"),
    shape("M-8-41L10-36V-29L-8-34Z", "#25333b"),
    shape("M-7-39L9-35V-33L-7-37Z", lime),
    line("M-7-24H10M-7-20H10M-7-10H10", "#97aeba", 1.6),
  ].join(""),
  goalieSkate: [
    cut("M-8-5L-6-11H5L8-9L15-7V-3H-8Z", "#2b3941"),
    shape("M-5-4H11L8-1H-5Z", white),
    line("M-7-1H10L14-2", ink, 1.9),
  ].join(""),
  // The heel of the catcher is the wrist pivot. The long axis of the
  // laced pocket extends along the forearm, toward negative X.
  trap: [
    cut("M-2-9Q-12-14-22-12Q-33-10-33 1Q-32 13-22 14Q-12 16-3 8Z", white),
    shape("M-32 0Q-27 11-9 6L-5 8Q-13 15-23 13Q-32 11-32 0Z", "#afc4cf"),
    cut("M-11-8Q-27-14-30-1L-28 4L-17 6L-12 2Z", "#263a45"),
    line(
      "M-26-6L-17 4M-21-8L-13 0M-29-2L-24 4M-22 4L-13-5M-28 2L-17-8",
      "#a4b7c0",
      1.45,
    ),
    line("M-17 6Q-10 9-5 6", ink, 1.75),
    cut("M3-10L-8-10L-13 2L-6 10H3Z", "#25333b"),
    shape("M-1-9H-5V9H-1Z", lime),
    shape("M-7-7V6L-11 2Z", white),
  ].join(""),
  blocker: [
    cut("M-9-11L-6-15H9L11-12L8 14H-8Z", white),
    shape("M-8-10L-5-14H-3L-3 12H-7Z", "#bccfd8"),
    shape("M-8-5L9-9L8-2L-8 2Z", "#26343b"),
    line("M-8-2L9-6", lime, 2),
  ].join(""),
  paddle: [
    rect(-2.25, -53, 4.5, 58, ink),
    rect(-1.6, -49, 1.5, 46, steel),
    rect(-3, -53, 6, 5, ink),
    rect(-2, -52, 4, 3, lime),
    cut("M-2 0L5 5V40H-4V4Z", white),
    shape("M-3 11L4 15V26L-3 22Z", "#24323a"),
    line("M-3 14L4 18", lime, 1.7),
  ].join(""),
  goalBlade:
    cut("M4-7L2-1L-24 0L-28-2L-27-6L-6-5L-3-8Z", "#25333c") +
    line("M-19-5V-1M-16-5V-1", steel, 1.3),
};

// The camera follows play along the boards. Vertical glass joints, the
// kickplate and the faceoff circles all share one receding sheet of ice.
const rafters = [
  rect(-400, 0, 2700, 448, "#101517"),
  repeat(26, (i) => line(`M${i * 92 - 370} 39l46-30 46 30`, "#303b42", 5)),
  rect(-400, 6, 2700, 5, "#263038"),
  rect(-400, 36, 2700, 6, "#313b40"),
  rect(-400, 76, 2700, 87, "#151e23"),
  repeat(
    41,
    (i) => `<g transform="translate(${i * 59 - 355} 85)">
   <path d="M0 15V4L4 0H50L54 4V15ZM0 40V29L4 25H50L54 29V40Z" fill="#232f35"/>
   <path d="M0 17H54M0 42H54" stroke="#354149" stroke-width="2"/></g>`,
  ),
  line("M-400 131H2300", "#485762", 4),
  rect(-400, 133, 2700, 39, "#202e35"),
  repeat(22, (i) => rect(i * 118 - 390, 130, 4, 48, "#495d6a")),
].join("");
const lamp = `${line("M-60 36V51M60 36V51", "#44525b", 4)}
${cut("M-89 48H89V66L84 71H-84L-89 66Z", "#37444b")}
${rect(-82, 54, 164, 10, "#151e23")}`;
const lit = repeat(8, (i) => rect(-79 + 20 * i, 54, 18, 10, white));
const sheet = [
  rect(-400, 169, 2700, 49, "#c9d6dc"),
  rect(-400, 173, 2700, 29, white),
  rect(-400, 202, 2700, 8, "#8a9fac"),
  rect(-400, 210, 2700, 199, "#ebf3f6"),
  rect(-400, 210, 2700, 9, "#ccdde5"),
  shape("M758 210H768L698 409H679ZM-16 210H-5L-185 409H-204Z", "#71a9c7"),
  shape("M371 210H381L263 409H245ZM1308 210H1314L1454 409H1444Z", "#d48887"),
  `<g fill="none" stroke="#cba4a4" stroke-width="3">
    <ellipse cx="1101" cy="249" rx="110" ry="25"/><ellipse cx="1101" cy="356" rx="146" ry="37"/></g>
    <ellipse cx="1101" cy="249" rx="12" ry="4" fill="#cb7173"/>
    <ellipse cx="1101" cy="356" rx="15" ry="6" fill="#cb7173"/>
    <ellipse cx="312" cy="303" rx="195" ry="47" fill="none" stroke="#70a2bf" stroke-width="4"/>`,
  line(
    "M1076 237V244H1056M1126 261V254H1146M1076 341V349H1056M1126 371V363H1146",
    "#cb8889",
    3,
  ),
  shape(
    "M1352 269Q1260 264 1233 298Q1220 332 1398 334Z",
    "#b4dcec",
    'stroke="#c95759" stroke-width="2"',
  ),
  repeat(
    7,
    (i) => `<g transform="translate(${i * 365 - 300} 0)">
    ${shape("M0 200L23 175H43L20 200ZM26 200L49 175H57L34 200Z", "#25323b")}
    ${shape("M41 200L64 175H86L63 200Z", lime)}</g>`,
  ),
  rect(-400, 409, 2700, 5, "#566973"),
  rect(-400, 414, 2700, 42, "#171f24"),
].join("");
// The far post sits a little higher and to the left of the near post.
// The net stretches away from the opening on impact, leaving both posts fixed.
const net = [
  shape(
    "M-29-78L-10-83L12-78Q47-42 48-12L50 2L-18-4Z",
    "#edf5f7",
    'stroke="#7e95a2" stroke-width="2"',
  ),
  line(
    "M-21-78L-15-5M-11-81L-5-5M-1-79L6-4M9-74L17-3M20-64L28-2M32-45L39-2M-26-65L19-65M-25-54L29-54M-23-43L35-43M-22-32L41-32M-20-21L45-21M-19-10L48-10",
    "#99acb7",
    1.5,
  ),
  line("M8-83Q46-58 50 1L3 3", "#ac3439", 4.4),
].join("");
const farPost =
  line("M-27-10V-78L-10-83H10", "#ac3439", 4.4) +
  line("M-27-80L-4-83H7", "#ed676b", 2) +
  line("M-27-78L0-65", "#a73036", 6) +
  line("M-27-80L-2-66", "#f55d5f", 2.4);
// Only the near upright hides the puck on its way across the line.
const post = line("M0-66V3", "#a73036", 6) + line("M-2-66V2", "#f55d5f", 2.4);
const signal =
  cut("M-19 1V-20L-14-26H14L19-20V1Z", "#475761") +
  rect(-14, -20, 28, 16, "#202629");
const goal =
  shape("M-14-4V-18L-11-21H11L14-18V-4Z", "#fa4449") +
  rect(-7, -18, 6, 11, "#ffd3c8") +
  line(
    "M-28-15H-42M-20-29L-28-38M0-34V-46M20-29L28-38M28-15H42",
    "#ff5054",
    4.5,
  );
const side = [
  rect(-2400, 0, 4800, 150, "#141b1f"),
  rect(-2400, 9, 4800, 35, "#212d35"),
  repeat(38, (i) => rect(i * 132 - 2440, 8, 3, 51, "#3c4f5a")),
  rect(-2400, 44, 4800, 4, "#51636d"),
  rect(-2400, 48, 4800, 36, "#303d46"),
  rect(-2400, 84, 4800, 5, "#6c8290"),
  rect(-2400, 89, 4800, 61, "#ebf3f6"),
  rect(-2400, 89, 4800, 8, "#c3d7e1"),
  repeat(
    9,
    (
      i,
    ) => `<g transform="translate(${i * 506 - 2024} 0)">${line("M0 9V84", "#587c90", 9)}
  ${shape("M-6 89H6L-72 150H-91Z", "#7dacc4")}
  ${shape("M63 77L83 55H101L81 77ZM88 77L108 55H117L97 77Z", "#64808e")}</g>`,
  ),
].join("");
const snow = [
  rect(0, 121, 2200, 29, "#b9ced9"),
  repeat(14, (i) =>
    line(
      `M${156 * i} 135l67 5M${156 * i + 66} 144l42-6M${156 * i + 120} 130l29-4`,
      "#94aebf",
      2.25,
    ),
  ),
].join("");
const clean =
  rect(-2200, 121, 2200, 29, "#e1f5fc") +
  line("M-2200 126H0M-2200 146H0", white, 3);
const chassis = [
  cut("M-110-33L-108-57H-34L-31-89L-23-99H67L101-67V-19L95-13H-107Z", white),
  shape("M-31-88L-24-98H66L99-66L87-61L59-88Z", "#c7d6df"),
  cut("M-32-90V-32L-24-22H-93L-108-32V-56H-36Z", "#a4bac7"),
  shape("M-109-32H100V-22H-109Z", lime),
  line("M-109-34H100", ink, 3),
  cut("M-16-80H54L69-66H-16Z", "#253540"),
  shape("M-14-79H53L58-74H-14Z", "#45616d"),
  line("M-16-56H26M-16-50H26", "#899fab", 3),
  shape("M43-44L57-59H70L56-44ZM61-44L75-59H82L68-44Z", "#222e37"),
  cut("M79-34L83-44H101V-34Z", "#f4c95b"),
  cut("M-105-58V-87H-99L-94-62H-54V-57Z", "#29363e"),
  line("M-41-55L-47-81M-51-78L-42-81", ink, 4),
  cut("M-27-100V-109L-24-112H-15L-12-109V-100Z", "#f4c95b"),
  rect(-26, -110, 5, 9, white),
].join("");
const driver = [
  cut("M-12 0L-16-25L-12-32L0-35L10-29L12-11L25-6V0Z", "#334a57"),
  shape("M-14-24L-10-32L0-34L6-31V-27L-2-25Z", lime),
  cut("M-3-30L4-34L13-20L27-24L29-18L9-12Z", "#5f7581"),
  cut("M24-25L30-26L32-20L27-17Z", "#24323a"),
].join("");
const cap = [
  cut("M-7-1L-8-14L-3-19H7L10-12L13-7L10-6L8-1L2 2Z", "#b8ccd6"),
  cut("M-10-11Q-11-22 0-22Q9-22 10-15L16-13L15-11Z", lime),
].join("");
const wheel = [
  `<circle r="16" fill="${ink}"/><circle r="11" fill="#3d4c55"/><circle r="7.6" fill="#a2b6c3"/>`,
  shape("M-6-3V-6H0V-3ZM3 3H6V6H0Z", ink),
  `<circle r="2.4" fill="${ink}"/>`,
].join("");
const sledge = [
  line("M5-13L33-25M13-10L34-16", ink, 3.5),
  cut("M-3-2V-12L3-18H24V-3Z", "#869fab"),
  rect(-4, -5, 29, 5, ink),
  line("M-5-.6H25", steel, 1.8),
].join("");

const teams = Object.fromEntries(
  ["home", "away"].flatMap((id, i) =>
    Object.entries(kit(i === 0)).map(([key, value]) => [id + key, value]),
  ),
);
export const cels = {
  ...teams,
  ...gear,
  ...keeper,
  rafters,
  lamp,
  lit,
  sheet,
  net,
  farPost,
  post,
  signal,
  goal,
  side,
  snow,
  clean,
  chassis,
  driver,
  cap,
  wheel,
  sledge,
};
