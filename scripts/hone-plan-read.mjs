// Hone+ team reads with a plan and shared sessions in them, for the layout and no-flash checks.
const roster = [
  { id: "p1", name: "Alex Kim", number: "8" },
  { id: "p2", name: "Sam Ortiz", number: "17" },
  { id: "p3", name: "Priya Raghunathan", number: "91" },
];

const plan = {
  people: 2,
  goalie: false,
  minutes: 30,
  drills: [0, 1, 2],
  participants: roster.slice(0, 2),
};

/** `read` with a built plan and two shared sessions, one your own and one a teammate's, or with
 * none of them. @template {{practice: object}} T @param {T} read @param {"empty"|"full"} state
 * @param {number} now */
export function planRead(read, state, now) {
  const full = state === "full";
  return {
    ...read,
    practice: {
      ...read.practice,
      roster,
      self: roster[0],
      plan: full ? plan : null,
      shared: full
        ? [
            { ...plan, id: "mine", mine: true, owner: roster[0].name, at: now },
            {
              ...plan,
              id: "theirs",
              mine: false,
              owner: roster[2].name,
              at: now - 3600,
              people: 3,
              participants: roster,
            },
          ]
        : [],
    },
  };
}
