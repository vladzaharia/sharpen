// @ts-check
// The scouting data of scripts/hone-browser-check.mjs.

/** @param {number[]} values */
export const told = (values) =>
  ["shift", "gap", "length", "width"].map((id, i) => ({
    id: /** @type {"shift"} */ (id),
    value: values[i] ?? 0,
    minutes: 14,
  }));
export const skatingFigures = [
  {
    id: "hogs",
    name: "Northshore",
    state: /** @type {const} */ ("figures"),
    game: { at: 1797800400, vs: "Bears" },
    theirs: told([48, 32, 71, 38]),
    ours: told([65, 28, 64, 41]),
  },
];
