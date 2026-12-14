import { readFileSync } from "node:fs";
import postcss from "postcss";
import { interfaceMarkPath } from "../../../src/core/app-names.ts";
import { rinkArt, scenes, sharedRinkStyles } from "../scenes.mjs";
import { browserModule, renderModule } from "./compile.mjs";
import { result, seats } from "./game.ts";
import { ink } from "./ink.ts";

const file = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const [{ rack, cover }, playback] = await Promise.all([
  renderModule("locker.tsx"),
  browserModule("playback.ts"),
]);

const icon = interfaceMarkPath("launcher", "snow");
const closeups = new Map([
  ["phone", "reminder.svg"],
  ["bin", "quiet.svg"],
  ["board", "changes.svg"],
]);
// Work from the wings towards Lu's reserved seat. The goalie is the
// last arrival. The shirt numbers stay in sync with the rest of the week.
function players() {
  // Number, arrival, shoulder height, lean, taped stick, helmet.
  const team = [
    [19, 1, 0, -2, 1],
    [9, 3, 6, 2, 0, "#bacbd6"],
    [7, 5, -6, 1],
    [88, 7, 2, -2, 1],
    [12, 9, -2, -3],
    [27, 12, 0, -1],
    [44, 10, 5, 3],
    [14, 8, 1, 0, -1],
    [4, 6, -5, -2, 0, "#bacbd6"],
    [2, 4, 3, 2],
    [55, 2, -3, -1, -1],
    [31, 11, -4, 1],
  ];
  return team
    .map(([n, order, rise, lean, stick, lid], index) => {
      const arrival = 1410 + (order - 1) * 157 + (order === seats ? 178 : 0);
      const x = 28 + index * 53;
      const style = `--arrival:${arrival}ms;--tilt:${index % 2 ? -6 : 7}deg${lid ? `;--lid:${lid}` : ""}`;
      const mask = n === 31;
      const braid =
        n === 9 || n === 44
          ? `<use href="#bench-braid"${n === 44 ? ' style="--hair:#c38853"' : ""}/>`
          : "";
      const number = n === 27 ? ' fill="#c9fa3d"' : "";
      const shaft = stick
        ? `<g transform="scale(${stick} 1)"><g class="stick-wrist"><use transform="rotate(${n === 88 ? -10 : n === 14 ? -7 : 1} 21 -60)" href="#bench-stick"/></g></g>`
        : "";
      return `<g transform="translate(${x} 394) rotate(${lean}) scale(${mask ? 1.14 : 1} ${(146 - rise) / 146})">
      <g class="s-bench-pl${n === 27 ? " lu-seat" : ""}" data-order="${order}" style="${style}">
        ${shaft}<use href="#bench-pad"/>
        <text class="s-jn" y="-43"${number}>${n}</text>
        <g class="nod"><use href="#bench-${mask ? "mask" : "helmet"}"/>${braid}</g>
      </g>
    </g>`;
    })
    .join("");
}

const figures = new Map(
  scenes.map(({ key, rinkside }) => {
    if (key === "bench") {
      const board = result(null);
      const svg = file("bench.svg")
        .replaceAll(/>\s+</g, "><")
        .trim()
        .replaceAll("{{mark}}", icon)
        .replace("{{players}}", players())
        .replace(
          "{{ticks}}",
          Array.from(
            { length: seats + 1 },
            (_, index) =>
              `<path class="arena-tick" d="M${303 + index * 13} 117h10l-3 6h-10Z" fill="${index < seats ? "#c9fa3d" : "#394349"}"/>`,
          ).join(""),
        )
        .replace("{{count}}", String(board.count))
        .replace("{{tally}}", board.tally)
        .replace("{{status}}", board.status);
      return [
        key,
        {
          label: board.description,
          content: `<div class="bench" data-playing="false" aria-hidden="true">${svg}</div>${rack}`,
        },
      ];
    }
    let label = rinkside.description;
    const drawing = closeups.get(key);
    const art = drawing
      ? file(drawing)
          .replace("{{mark}}", icon)
          .replaceAll(/>\s+</g, "><")
          .trim()
      : rinkArt(key, { name: "Pip", icon });
    const resultArt =
      key === "net" ? cover : key === "sharpener" ? file("receipt.svg") : "";
    if (key === "phone") {
      label =
        "Pip’s reminder for Thursday’s game arrives. Pip taps In, replacing Maybe.";
    }
    if (key === "bin")
      label =
        "Reminders are paused at 7:59 AM. Quiet hours end at 8 AM and Sky gets a private reminder for Thursday.";
    if (key === "sharpener")
      label =
        "Jo’s half-inch hollow takes four passes per blade. Sharpening both blades uses eight cycles.";
    if (key === "locker")
      label =
        "Rink 2, room 3. The door opens to reveal Sam’s dark number 7 jersey.";
    if (key === "board")
      label =
        "Ice Owls vs Wolves moves from Monday at 9 PM to Tuesday at 10:15 PM. Barn Owls vs Lakers is cancelled.";
    return [
      key,
      {
        label,
        content: `<div class="scene rinkside-art" aria-hidden="true"><div class="art-frame">${ink(art)}</div>${resultArt}</div>`,
      },
    ];
  }),
);

export function renderIceScene(name) {
  const drawing = figures.get(name);
  if (!drawing) throw new Error(`Unknown ice scene: ${name}`);
  return `<figure class="ice-art" data-scene="${name}" data-once role="img" aria-label="${drawing.label}">${drawing.content}</figure>`;
}

// Leave the study's selectors and keyframes intact. Only selectors that
// begin a rule tree need a boundary, nested rules inherit one.
const sheet = postcss.parse(ink(sharedRinkStyles));
sheet.walkRules((rule) => {
  if (rule.parent.type === "rule" || rule.parent.name === "keyframes") return;
  rule.selectors = rule.selectors.map(
    (selector) => `:where(.ice-art) ${selector}`,
  );
});
const drawings = [file("drawings.css"), file("replays.css")].join("\n");
const bench = file("bench.css");
export const iceStyles = [sheet.toString(), drawings, bench].join("\n");

// Guide chapters show a small subset of the site's scenes. Only drop plain
// class selectors for props absent from the rendered artwork.
// Runtime states (run, primed, done) and compound selectors stay intact.
function figureClasses(names) {
  const classes = new Set(["run", "primed", "done"]);
  for (const key of names) {
    const markup = figures.get(key).content;
    for (const [, list] of markup.matchAll(/\bclass="([^"]+)"/g))
      for (const name of list.split(/\s+/)) classes.add(name);
  }
  return classes;
}

export function sceneStyles(names) {
  const classes = figureClasses(names);
  const selected = sheet.clone();
  selected.walkRules((rule) => {
    const kept = rule.selectors.filter((selector) => {
      const name = /^(?::where\(\.ice-art\) )?\.([\w-]+)$/.exec(selector)?.[1];
      return !name || classes.has(name);
    });
    if (!kept.length) rule.remove();
    else if (kept.length !== rule.selectors.length) rule.selectors = kept;
  });
  const motions = new Set();
  selected.walkDecls(/^animation(-name)?$/, (decl) => {
    for (const word of decl.value.match(/[\w-]+/g) ?? []) motions.add(word);
  });
  selected.walkAtRules("keyframes", (rule) => {
    if (!motions.has(rule.params)) rule.remove();
  });
  return [
    selected.toString(),
    drawings,
    names.has("bench") || names.has("net") ? bench : "",
  ].join("\n");
}
export const icePlayback = playback;

export { ink };
