import { writeAsset } from "./assets.mjs";
import { digits, gear } from "./cels.mjs";
import {
  blue,
  cut,
  fill,
  film,
  group,
  ice,
  ink,
  lime,
  line,
  navy,
  number,
  oval,
  rect,
  repeat,
  shade,
  steel,
  use,
  white,
} from "./rink-ink.mjs";
import { blend, ease, fixed, skate, track } from "./skater.ts";

const glove =
  fill("M-17-22H15L22-10V7L15 19L-10 18L-21 8L-24-13Z") +
  cut("M-18-17H11L18-9L16 6L-16 7L-20-10Z", steel, 3) +
  line("M-9-14L-8 7M0-15L1 7M8-11L10 6", ink, 4) +
  line("M-17-11L-15 3", lime, 3);
function drawStick(color, n) {
  return (
    cut("M-162-380L-20-16L4-4L-128-383Z", navy, 4) +
    line("M-100-270L-4-19", steel, 6) +
    line("M-86-229L-67-181", color === white ? white : lime, 5) +
    cut("M-9-34L12-14L71-23Q89-23 85-6L78 2L1 4L-11-2L-22-25Z", ink, 3) +
    fill("M5-9L63-18L57-11L9-4Z", steel) +
    repeat(5, (i) =>
      group(
        `translate(${35 + i * 7} -3)`,
        line(`M0 0L2-${10 + i}`, color === white ? shade : steel, 3.5),
      ),
    ) +
    cut("M-258-325L-181-390L-79-284L-119-224L-236-227Z", color, 4) +
    fill(
      "M-172-310L-116-330L-104-317L-168-288Z",
      color === white ? navy : lime,
    ) +
    group(
      "translate(-148 -266) scale(2.4)",
      number(n, color === white ? navy : lime),
    ) +
    group("translate(-88 -237) rotate(-30) scale(1.6)", glove)
  );
}

const low = {
  dropIce:
    rect(0, 0, 640, 426, navy) +
    repeat(7, (i) => rect(i * 100 + 15, 0, 5, 182, steel)) +
    rect(0, 153, 640, 6, shade) +
    rect(0, 160, 640, 51, white) +
    rect(0, 211, 640, 12, shade) +
    rect(0, 223, 640, 203, ice) +
    fill("M313 223L327 223L377 426H263Z", "#ce6b71") +
    fill(
      "M318 230H322L324 255H316ZM315 267H325L328 302H312ZM309 349H331L334 409H306Z",
      white,
    ) +
    oval(320, 337, 138, 30, "#588ea8") +
    line("M0 393Q295 460 640 392", white, 6) +
    repeat(2, (i) =>
      group(
        i ? "translate(640) scale(-1 1)" : "",
        cut("M158-1H259L229 180L186 229H135L153 153Z", ink, 4) +
          fill("M173 0H197L175 178L150 192Z", navy) +
          use("boot", "translate(160 258) scale(4.2)"),
      ),
    ),
  left: drawStick(navy, 19),
  right: drawStick(white, 8),
  ref:
    cut("M-122-185L-37-221L27-31L4-6L-39-10Z", ink, 5) +
    fill("M-106-176L-85-182L-21-29H-38ZM-69-186L-51-192L8-36L-7-26Z", white) +
    cut("M-93-118L-16-150L-1-111L-78-80Z", "#fa8138", 4) +
    cut(
      "M-35-18L9-26L36-2L41 23Q39 33 29 28L23 14L-8 21L-20 12L-35 2Z",
      "#bd764a",
      4,
    ) +
    fill("M-23-8L-6 2L23-1L29 18L-15 22Z", "#824532"),
  fingers:
    cut(
      "M-31-9L-5 0L-9 15L-22 18L-17 28Q-19 36-27 32L-39 18L-38 2Z",
      "#d9966b",
      4,
    ) + line("M-32 7L-24 16M-24 3L-17 11", ink, 3),
  dropPuck:
    cut("M-26-7Q0-20 26-7V7Q0 20-26 7Z", ink, 4) +
    oval(0, -7, 24, 7, steel) +
    line("M-17-7Q-10-11 8-10", shade, 2),
};

const tx = (id, x, y, r = 0, scale = 1) =>
  use(
    id,
    `translate(${fixed(x)} ${fixed(y)})${r ? `rotate(${fixed(r)})` : ""}${scale === 1 ? "" : `scale(${scale})`}`,
  );
function drop(f) {
  const lift = ease(f, 9, 18);
  const handX = 312 + 94 * lift;
  const handY = 104 + 24 * ease(f, 2, 8) - 241 * lift;
  const x = track(f, [0, 320], [18, 320], [20, 287], [23, 101]);
  const fall = ease(f, 2, 8);
  const y =
    f < 9
      ? 124 + 24 * fall
      : f < 16
        ? 148 + 178 * ((f - 9) / 7) ** 2
        : track(f, [16, 326], [17, 314], [18, 329], [23, 345]);
  const pull = track(
    f,
    [0, 180],
    [8, 194],
    [14, 172],
    [18, 248],
    [20, 220],
    [23, 57],
  );
  const check = track(f, [0, 452], [14, 467], [19, 431], [22, 373]);
  return (
    use("dropIce") +
    tx("ref", handX, handY, 6 - 25 * lift) +
    tx(
      "right",
      check,
      324 - 12 * ease(f, 13, 17),
      -6 * ease(f, 16, 22),
      " -1 1",
    ) +
    tx(
      "left",
      pull,
      338 + 29 * ease(f, 19, 23),
      -8 * ease(f, 14, 18) + 15 * ease(f, 18, 23),
    ) +
    tx("dropPuck", x, y, -7 + 9 * ease(f, 8, 17)) +
    tx("fingers", handX - 17 * ease(f, 8, 11), handY + 4, 6 - 34 * lift)
  );
}

const drawRink =
  rect(-120, 0, 1000, 426, navy) +
  fill("M-100 45L895 5V426H-100Z", steel) +
  repeat(10, (i) => rect(i * 96 - 40, 0, 5, 105, navy)) +
  fill("M-110 76L899 30V426H-110Z", white) +
  fill("M-110 119L895 56V426H-110Z", shade) +
  fill("M-110 126L895 63V426H-110Z", ice) +
  fill("M390 94L402 93L276 426H250Z", "#cc676e") +
  repeat(7, (i) =>
    group(
      `translate(${384 - 16 * i} ${123 + 41 * i})`,
      fill("M-2 0H2L-10 29H-14Z", white),
    ),
  ) +
  group(
    "translate(344 230) rotate(-5)",
    oval(0, 0, 23, 13, blue) +
      line("M-212 0A212 123 0 1 1 212 0A212 123 0 1 1-212 0", blue, 4),
  ) +
  fill("M669 77H685L754 426H723Z", blue) +
  repeat(5, (i) =>
    group(
      `translate(${i * 210 - 12} ${85 - i * 11})`,
      fill("M0 22L15 1H27L12 22ZM18 22L33 1H40L25 22Z", steel) +
        fill("M34 22L49 1H61L46 22Z", lime),
    ),
  ) +
  fill("M107 111H96L-78 393H-43Z", blue);

function teamView(f, parts) {
  const pan = track(f, [0, 0], [17, 12], [40, 104], [47, 131]);
  const run = `translate(${fixed(-pan)})`;
  // The wingers accelerate as the draw comes back. Cache complete strides
  // rather than placing all their joints in every frame of the film.
  function player(n, x, y, scale, phase, drive, load = 0, reach = 0) {
    const name = `p${n}-${phase}-${Math.round(load * 10)}-${Math.round(reach * 10)}`;
    let body = "";
    const puck = skate(
      (id, transform, visible) => {
        if (visible) body += use(id, transform);
      },
      n,
      0,
      0,
      1,
      n === 8 ? -1 : 1,
      {
        stride: phase / 12,
        drive,
        load,
        reach,
        low: n === 19 ? 0.64 : n === 8 ? 0.86 : 0,
        glance: n === 7 ? -10 : n === 4 ? 6 : 0,
      },
    );
    parts[name] = body;
    return {
      body: tx(name, x, y, 0, scale),
      contact: [x + scale * puck[0], y + scale * puck[1]],
    };
  }
  const kim = player(
    19,
    263 + 94 * ease(f, 5, 48),
    233,
    1.13,
    (f + 7) % 12,
    0.51,
  );
  const check = player(
    8,
    463 - 43 * ease(f, 1, 24) + 110 * ease(f, 24, 54),
    218,
    1.03,
    (f + 1) % 12,
    0.47,
  );
  const sam = player(
    7,
    112 + 179 * ease(f, -13, 55),
    143 - 19 * ease(f, 0, 47),
    0.95,
    f % 12,
    0.71,
  );
  const feed = player(
    4,
    79 + f * 2.55,
    236 + f * 0.8,
    1.26,
    0,
    0,
    track(f, [0, 0], [8, 0], [13, 0.6], [16, 0]),
    track(f, [13, 0], [16, 0.75], [21, 0]),
  );
  const moe = player(
    88,
    188 + 8.6 * f,
    396 - 28 * ease(f, 20, 56),
    1.39,
    (f + 4) % 12,
    0.72,
  );
  const from = [246, 234],
    pass = 16,
    receive = 32;

  // Bank off the near boards below the winger's skates.
  const bank = [393, 404];
  const pt =
    f <= pass
      ? blend(from, feed.contact, Math.min(f / 8, 1))
      : f < 24
        ? blend([219, 247], bank, (f - pass) / 8)
        : f < receive
          ? blend(bank, [555, 385], (f - 24) / 8)
          : moe.contact;
  return (
    group(
      run,
      use("drawRink") +
        sam.body +
        check.body +
        kim.body +
        feed.body +
        moe.body +
        tx("disc", pt[0] + 6, pt[1] + 5, 0, 2.12),
    ) +
    rect(0, 413, 640, 7, shade) +
    rect(0, 420, 640, 6, navy)
  );
}

export function faceoffArt() {
  const parts = { ...gear, ...digits, ...low, drawRink };
  const frames = Array.from({ length: 72 }, (_, f) =>
    f < 24 ? drop(f) : teamView(f - 24, parts),
  );
  const path = writeAsset(film("draw", 9, frames, parts), "svg");
  return `<g class="draw-rows"><use class="draw-column" href="${path}#draw"/></g>`;
}
