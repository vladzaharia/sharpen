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

/** A captain's strengths and weaknesses of the Hogs and of us, every row told.
 * @type {import("../../src/team/strength/shown").Strengths} */
export const shownStrength = (() => {
  const rows = /** @param {"They" | "We"} who
   * @returns {import("../../src/team/strength/shown").StrengthRow[]} */ (
    who,
  ) => [
    {
      key: "goalsFor",
      name: `${who} score a lot`,
      value: "5.1 a game",
      usual: "usual 3.9",
      side: "high",
    },
    {
      key: "goalsAgainst",
      name: `${who} give up goals`,
      value: "5.4 a game",
      usual: "usual 3.9",
      side: "high",
    },
    {
      key: "penaltyMinutes",
      name: `${who} take penalties`,
      value: "14 min a game",
      usual: "usual 9",
      side: "high",
    },
  ];
  return {
    teams: [
      {
        id: "hogs",
        lead: {
          word: "Stronger so far",
          detail: "+1.4 goals a game, ours +0.2",
        },
        rows: rows("They"),
      },
    ],
    ours: { rows: rows("We") },
  };
})();
