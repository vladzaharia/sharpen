import { reflect, shell } from "./gear-geometry.mjs";
import { glove } from "./gear-glove.mjs";
import { helmet } from "./gear-helmet.mjs";
import { skate } from "./gear-skate.mjs";

/** Equipment is rigid to a single joint. Add positions are bone-local, in metres. */
export function gear(add, low = false, goalie = false) {
  helmet(add, low, goalie);
  for (const side of ["L", "R"]) {
    const part = (name) => (material, geometry) =>
      add(name + side, material, side === "L" ? geometry : reflect(geometry));
    // Soft wrist protection follows the forearm into the rigid gauntlet.
    add(
      `fore${side}`,
      "black",
      shell(
        [
          [-304, 37, 39, -39, 0.55],
          [-271, 50, 50, -50, 0.73],
          [-235, 55, 55, -55, 0.58],
          [-198, 54, 53, -53, 0.48],
        ],
        low ? 7 : 14,
        0.9,
      ),
    );
    glove(part("hand"), low, goalie ? side : null);
    skate(part("foot"), low, goalie);
  }
}
