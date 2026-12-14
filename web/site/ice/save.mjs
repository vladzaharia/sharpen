import {
  blocker,
  catcher,
  chest,
  legPad,
  mask,
  skate,
} from "../../../scripts/activity-reel/equipment.mjs";
import { padSave } from "../../../scripts/activity-reel/reel-src.js";
import { writeAsset } from "./assets.mjs";

// Draw on twos, like a cel sequence. Reuse the same parts and contact
// frames as the Discord film. Reserve a frame for the instant of impact.
export function goalieArt() {
  const equipment = {
    chest: chest(),
    pads: legPad(),
    mask: mask(true),
    skate: skate(),
    blocker: blocker(),
    catcher: catcher(),
  };
  const parts = Object.entries(equipment);
  const cells = Array.from({ length: 50 }, (_, index) => {
    const pose = padSave(181 + 2 * index);
    const frame = parts.reduce(
      (drawing, [name, art]) =>
        drawing.replaceAll(art, `<use href="#${name}"/>`),
      pose,
    );
    return `<g id="save${index}">${frame}</g>`;
  });
  const defs = parts
    .map(([name, art]) => `<g id="${name}">${art}</g>`)
    .join("");
  const sprite = `<svg xmlns="http://www.w3.org/2000/svg"><defs>${defs}${cells.join("")}</defs></svg>`;
  const sheet = writeAsset(sprite, "svg");
  // Start loading the sheet only once Remy accepts the invitation.
  return `<g class="sub-goalie" stroke-linejoin="round" stroke-linecap="round" transform="translate(-37 111) scale(.56)"><use data-frames="${cells.length}" data-sheet="${sheet}"/></g>`;
}
