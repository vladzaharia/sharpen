import { alternateGlove } from "./alternate-gear-glove.mjs";
import { alternateHelmet } from "./alternate-gear-helmet.mjs";
import { alternateSkate } from "./alternate-gear-skate.mjs";
import { reflect, shell } from "./gear-geometry.mjs";

/** Both looks share the original rig's wrist, grip and ice contacts. */
export function alternateGear(
  add,
  low = false,
  goalie = false,
  style = "toon",
) {
  const toon = style === "toon";
  const put = (paint, g) => add("head", paint, g);
  const both = (paint, g) => {
    put(paint, g);
    put(paint, reflect(g.clone()));
  };
  alternateHelmet(put, both, low, goalie, toon);
  add(
    "neck",
    toon ? "black" : "skin",
    shell(
      [
        [-59, 73, 66, -77, 0.65],
        [-29, 67, 55, -74, 0.86],
        [35, 65, 34, -85, 0.65],
        [75, 71, 32, -94, 0.43],
      ],
      low ? 8 : 20,
    ),
  );
  add(
    "neck",
    toon ? "black" : "team",
    shell(
      [
        [-101, 83, 78, -90, 0.45],
        [-50, 82, 74, -88, 0.74],
        [-26, 74, 64, -83],
        [-20, 68, 54, -77, 0.57],
      ],
      low ? 8 : 20,
    ),
  );
  if (!low)
    add(
      "neck",
      toon ? "trim" : "cream",
      shell(
        [
          [-37, 80, 70, -87, 0.75],
          [-31, 78, 68, -86],
        ],
        20,
        1,
        false,
      ),
    );
  for (const side of ["L", "R"]) {
    const part = (bone) => (paint, g) =>
      add(bone + side, paint, side === "L" ? g : reflect(g));
    add(
      `fore${side}`,
      toon ? "black" : "hide",
      shell(
        [
          [-304, 38, 40, -40, 0.6],
          [-268, 52, 53, -53, 0.8],
          [-205, 56, 54, -54, 0.6],
        ],
        low ? 7 : 14,
        0.87,
      ),
    );
    alternateGlove(part("hand"), low, goalie ? side : null, toon);
    alternateSkate(part("foot"), low, goalie, toon);
  }
}
