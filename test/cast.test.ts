import { expect, it } from "vitest";
import * as cast from "../src/review/cast";

const teams = [
  cast.ICE_OWLS,
  cast.BARN_OWLS,
  cast.NORTHSHORE,
  cast.FOG_HAWKS,
  cast.WOLVES,
  cast.LAKERS,
  cast.GULLWING_LYNX,
];
const lists = [...teams, cast.SUB_GOALIES, cast.SUB_SKATERS];
const everyone: readonly cast.CastPlayer[] = lists.flat();

it("gives one person one team and one name", () => {
  const names = everyone.map((one) => one.name);
  expect(new Set(names).size).toBe(names.length);
});

it("wears no number twice on a team", () => {
  for (const team of teams) {
    const numbers = team.map((one) => one.number);
    expect(new Set(numbers).size).toBe(numbers.length);
  }
});

it("leaves out the names to avoid", () => {
  for (const name of ["Hanson", "Ogilthorpe", "Eruzione", "Craig"])
    expect(JSON.stringify([everyone, cast.STAFF])).not.toContain(name);
});
