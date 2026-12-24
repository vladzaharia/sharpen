import { type Sides, sidePart } from "../../shell/area";

const person = sidePart(async () => (await import("./person-side")).PersonSide);

/** What opens beside any place of the Front Office: `side=person/<ref>`. */
export const officeSides: Sides = {
  person: { title: "Person", Side: person },
};
