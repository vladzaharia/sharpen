import { expect, it } from "vitest";
import * as cast from "../src/review/cast";
import page from "../web/site/home/page.html?raw";
import share from "../web/site/home/share.html?raw";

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

it("writes cast names and numbers on the site's sweaters", () => {
  const worn: Record<string, readonly cast.CastPlayer[]> = {
    "ice-owls": [...cast.ICE_OWLS, ...cast.SUB_GOALIES],
    northshore: cast.NORTHSHORE,
  };
  const sweaters = [
    ...`${page}${share}`.matchAll(/<s-(?:sweater|plate)\b[^>]*>/g),
  ]
    .map(([tag]) => ({
      team: /\bteam="([^"]*)"/.exec(tag)?.[1],
      name: /\bname="([^"]*)"/.exec(tag)?.[1],
      number: /\bn="([^"]*)"/.exec(tag)?.[1],
    }))
    .filter((one) => one.name && one.number);
  expect(sweaters.length).toBeGreaterThan(15);
  for (const { team, name, number } of sweaters)
    expect(
      (team ? worn[team] : everyone)?.find((one) => one.name === name)?.number,
      name,
    ).toBe(number);
});
