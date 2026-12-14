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
  // One external reference for the whole save. Changing an external SVG
  // fragment mid-play can leave a blank frame while WebKit reloads it.
  const columns = 8;
  const cells = Array.from({ length: 50 }, (_, index) => {
    const pose = padSave(181 + 2 * index);
    const frame = parts.reduce(
      (drawing, [name, art]) =>
        drawing.replaceAll(art, `<use href="#${name}"/>`),
      pose,
    );
    const x = (index % columns) * 640;
    const y = Math.floor(index / columns) * 426;
    return `<svg x="${x}" y="${y}" width="640" height="426" overflow="hidden"><g transform="translate(-37 111) scale(.56)">${frame}</g></svg>`;
  });
  const defs = parts
    .map(([name, art]) => `<g id="${name}">${art}</g>`)
    .join("");
  const sprite = `<svg xmlns="http://www.w3.org/2000/svg"><defs>${defs}<g id="save">${cells.join("")}</g></defs></svg>`;
  const sheet = writeAsset(sprite, "svg");
  // Start loading the sheet only once Remy accepts the invitation.
  return `<g class="sub-goalie" stroke-linejoin="round" stroke-linecap="round"><use data-frames="${cells.length}" data-columns="${columns}" data-sheet="${sheet}#save"/></g>`;
}
