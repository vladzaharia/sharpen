import { reflect, shell } from "./gear-geometry.mjs";
import { proFace } from "./pro-gear-face.mjs";
import { proGlove } from "./pro-gear-glove.mjs";
import { proHelmet } from "./pro-gear-helmet.mjs";
import { proSkate } from "./pro-gear-skate.mjs";
import { signatureFace } from "./signature-face.mjs";

/** High-detail equipment for the same skinned mesh and contact points. */
export function proGear(add, low = false, goalie = false, signature = false) {
  const scale = signature && !goalie ? 1.07 : 1;
  const put = (mat, g) => add("head", mat, g.scale(scale, scale, scale));
  const both = (mat, g) => {
    const copy = reflect(g.clone());
    put(mat, g);
    put(mat, copy);
  };
  if (signature) signatureFace(add, put, both, low);
  else proFace(add, put, both, low);
  proHelmet(put, both, low, goalie);
  for (const side of ["L", "R"]) {
    const part = (bone) => (mat, g) =>
      add(bone + side, mat, side === "L" ? g : reflect(g));
    add(
      `fore${side}`,
      "weave",
      shell(
        [
          [-304, 37, 39, -39, 0.55],
          [-271, 50, 50, -50, 0.73],
          [-235, 55, 55, -55, 0.58],
          [-198, 54, 53, -53, 0.48],
        ],
        low ? 7 : 20,
        0.9,
      ),
    );
    proGlove(part("hand"), low, goalie ? side : null);
    proSkate(part("foot"), low, goalie);
  }
}
