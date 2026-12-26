import { type Sides, sidePart } from "../../shell/area";

const person = sidePart(async () => (await import("./person-side")).PersonSide);

const record = sidePart(
  async () => (await import("./suspension-side")).RecordSide,
);

const league = sidePart(
  async () => (await import("./league-feeds")).LeagueSide,
);

/** What opens beside any place of the Front Office: `side=person/<ref>`,
 * `side=record/<team>/<person>`, `side=league/<team>/<source>`. */
export const officeSides: Sides = {
  person: { title: "Person", Side: person },
  record: { title: "Suspension", Side: record },
  league: { title: "Team", Side: league },
};
