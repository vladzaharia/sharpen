import { readFileSync } from "node:fs";
import postcss from "postcss";
import {
  APP_ACCENT,
  APP_SNOW,
  APP_THEME,
  interfaceMarkPath,
} from "../../../src/core/app-names.ts";
import { rinkArt, rinkStyles, scenes } from "../scenes.mjs";
import { browserModule, renderModule } from "./compile.mjs";
import { result } from "./game.ts";

const file = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const [{ rack }, playback] = await Promise.all([
  renderModule("locker.tsx"),
  browserModule("playback.ts"),
]);

// Preserve the geometry of the Rinkside drawings. Map the old inks once
// here so Guides, the public page and the motion viewer all use one edition.
const inks = {
  "#169b88": APP_ACCENT,
  "#7fd3c2": APP_ACCENT,
  "#0b6e60": "#638000",
  "#f2f5f4": APP_SNOW,
  "#0f161c": APP_THEME,
  "#1f262e": "#222629",
  "#171d23": "#181b1e",
  "#2c353f": "#303539",
};
export const ink = (source) =>
  source.replace(
    /#[a-f0-9]{6}\b/gi,
    (value) => inks[value.toLowerCase()] ?? value,
  );

const icon = interfaceMarkPath("launcher", "snow");
const figures = new Map(
  scenes.map(({ key, rinkside }) => {
    if (key === "bench") {
      const board = result(null);
      const svg = file("bench.svg")
        .replaceAll(/>\s+</g, "><")
        .trim()
        .replaceAll("{{mark}}", icon)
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
    const art = rinkArt(key, { name: "Pip", icon });
    if (key === "phone") {
      label =
        "Pip’s reminder for Thursday’s game arrives. Pip taps In, replacing Maybe.";
    }
    if (key === "bin") {
      label =
        "Sky’s Discord thread is quiet at 7:59 AM. At 8 AM a private reminder arrives showing Maybe.";
    }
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
        content: `<div class="scene rinkside-art" aria-hidden="true"><div class="art-frame">${ink(art)}</div></div>`,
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
const sheet = postcss.parse(ink(rinkStyles));
sheet.walkRules((rule) => {
  if (rule.parent.type === "rule" || rule.parent.name === "keyframes") return;
  rule.selectors = rule.selectors.map(
    (selector) => `:where(.ice-art) ${selector}`,
  );
});
export const iceStyles = [
  sheet.toString(),
  file("drawings.css"),
  file("bench.css"),
].join("\n");
export const icePlayback = playback;
