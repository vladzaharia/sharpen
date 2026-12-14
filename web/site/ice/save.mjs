import { posts, shooter } from "./arena.mjs";
import { writeAsset } from "./assets.mjs";
import { gear } from "./cels.mjs";
import { keeper } from "./crease.ts";
import { keeper as equipment } from "./keeper-ink.mjs";
import {
  edge,
  fill,
  film,
  group,
  ice,
  ink,
  lime,
  navy,
  plates,
  rect,
  repeat,
  shade,
  steel,
  use,
  white,
} from "./rink-ink.mjs";
import { brush, ease, track } from "./skater.ts";

const render = (draw) => {
  let art = "";
  draw((id, transform, alpha) => {
    if (alpha) art += use(id, transform);
  });
  return art;
};

// One exposure for contact. The puck hits the low inside edge of the
// outstretched pad, then leaves the slot. Recover the far leg first.
function stop(f) {
  const follow = track(
    f,
    [0, -0.64],
    [8, -0.81],
    [14, 0.48],
    [21, 0.94],
    [28, 0.98],
    [37, 0.2],
    [49, -0.11],
  );
  const push = track(
    f,
    [0, -0.09],
    [8, -0.3],
    [12, 0.65],
    [18, 0.43],
    [25, 0.12],
    [32, -0.32],
    [39, -0.52],
    [49, 0],
  );
  const x = track(
    f,
    [0, 276],
    [8, 237],
    [11, 246],
    [17, 339],
    [22, 387],
    [28, 387],
    [42, 322],
    [49, 316],
  );
  const y = track(
    f,
    [0, 369],
    [8, 364],
    [16, 360],
    [22, 366],
    [33, 373],
    [49, 369],
  );
  const load = track(
    f,
    [0, 0.22],
    [8, 0.72],
    [12, 0.91],
    [16, 0.52],
    [23, 0.16],
    [37, 0.6],
    [49, 0.24],
  );
  return (
    use("posts") +
    render((paint) => {
      const mark = brush(paint);
      keeper(paint, x, y, 1.13, {
        look: follow,
        push,
        load,
        left: ease(f, 8, 15) - ease(f, 25, 35),
        right: ease(f, 10, 16) - ease(f, 34, 43),
        glove: track(
          f,
          [0, 0.05],
          [8, 0.26],
          [16, 0.71],
          [23, 0.95],
          [31, 0.38],
          [41, 0.08],
          [49, 0.18],
        ),
      });
      const bladeX = track(
        f,
        [0, 51],
        [6, 27],
        [10, 143],
        [13, 180],
        [23, -179],
      );
      const bladeY = track(
        f,
        [0, 408],
        [6, 398],
        [10, 397],
        [14, 371],
        [22, 506],
      );
      const angle = track(f, [0, 0], [6, 13], [10, 5], [15, -17]);
      if (f < 20) mark("shooter", bladeX, bladeY, angle, 1.04);
      if (f < 26) {
        const u = f < 10 ? 0 : (f - 10) / 6;
        const px =
          f < 10
            ? bladeX + 36
            : f <= 16
              ? 179 + (410 - 179) * u ** 0.62
              : 410 + (f - 16) * 34;
        const py =
          f < 10
            ? bladeY - 2
            : f <= 16
              ? 395 - (395 - 347) * u ** 1.6
              : 347 + (f - 16) * 7;
        mark(
          "disc",
          px,
          py,
          0,
          track(f, [0, 3.4], [10, 3.25], [16, 1.96], [23, 3]),
        );
      }
    })
  );
}

function gate() {
  const rail =
    rect(0, 287, 159, 143, white) +
    rect(0, 277, 166, 15, edge) +
    fill("M0 281L145 281L183 260H0Z", shade) +
    rect(146, 272, 17, 154, steel) +
    fill("M26 370L64 311H95L57 370ZM68 370L106 311H121L83 370Z", navy) +
    fill("M25 380H83L64 407H6Z", lime);
  return (
    rect(0, 0, 640, 426, navy) +
    rect(0, 110, 640, 178, steel) +
    rect(147, 0, 346, 416, ink) +
    repeat(2, (i) =>
      group(
        `translate(${156 + 300 * i} 0)`,
        rect(0, 0, 25, 307, edge) + rect(8, 0, 9, 307, shade),
      ),
    ) +
    rect(204, 57, 235, 10, white) +
    repeat(4, (i) => rect(213, 161 + i * 52, 217, 3, navy)) +
    rect(154, 398, 330, 28, ice) +
    repeat(2, (i) =>
      group(
        i ? "translate(640) scale(-1 1)" : "translate(0)",
        rect(4, 81, 13, 193, edge) + rect(128, 85, 10, 195, edge),
      ),
    ) +
    rail +
    group("translate(640) scale(-1 1)", rail) +
    render((paint) =>
      keeper(paint, 301, 449, 1.42, {
        left: 0,
        right: 0,
        look: -0.29,
        push: 0.08,
        load: -0.51,
        glove: 0.34,
      }),
    )
  );
}

export function goalieArt() {
  // The alert and open gate are stills. Don't load the save until invited.
  const still = writeAsset(
    `<svg xmlns="http://www.w3.org/2000/svg"><defs>${plates(equipment, `<g id="vacant">${posts}</g><g id="gate">${gate()}</g><g id="shooter">${shooter}</g>`)}</defs></svg>`,
    "svg",
  );
  const columns = 8;
  const frames = Array.from({ length: 50 }, (_, i) => stop(i));
  const sheet = writeAsset(
    film("save", columns, frames, {
      ...equipment,
      posts,
      shooter,
      disc: gear.disc,
    }),
    "svg",
  );
  return `<g class="warmup">
    <use href="${still}#vacant"/>
    <use class="near-blade" href="${still}#shooter"/>
    <g transform="translate(640) scale(-1 1)"><use class="far-blade" href="${still}#shooter"/></g>
    <use class="slot-shot" href="#warmup-disc"/>
    <use class="point-shot" href="#warmup-disc"/>
  </g>
  <use class="on-bench" href="${still}#gate"/>
  <g class="sub-goalie"><use data-frames="${frames.length}" data-columns="${columns}" data-sheet="${sheet}#save"/></g>`;
}
