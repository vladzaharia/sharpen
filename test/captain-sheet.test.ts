/** The names on a changed league sheet are written as the league writes them, each once. */

import { expect, it } from "vitest";
import { sheetChanges } from "../src/team/captain/sheet";
import { normalizeName } from "../src/team/league/util";

const changed = (name: string, others: string[] = []) =>
  sheetChanges({
    league: [`${normalizeName(name)} 2 G 0 A 0 PIM`],
    yours: [`${normalizeName(name)} 1 G 0 A 0 PIM`],
    sheet: {
      players: [name, ...others].map((one) => ({ name: one })),
      goalies: [],
    } as never,
  });

it.each([
  ["that holds a shorter one", "Kathleen Moss", ["Lee", "Moss"]],
  ["beside one without a letter", "Pat Ortiz", ["???"]],
  ["with signs in it", "Pat $& Ortiz", []],
])("keeps the spelling of a name %s", (_, name, others) =>
  expect(changed(name, others)).toMatchObject([
    { label: name, value: "2 goals, was 1 goal" },
  ]),
);

it("names the scorer and the assists of a goal", () => {
  const players = ["Lee", "Kathleen Moss", "Pat Ortiz"];
  const [goal] = sheetChanges({
    league: ["2 9:02 kathleen moss lee, pat ortiz"],
    yours: ["2 9:02 kathleen moss "],
    sheet: {
      players: players.map((name) => ({ name })),
      goalies: [],
    } as never,
  });
  expect(goal?.value).toContain("Kathleen Moss from Lee, Pat Ortiz");
});

it("never grows a line, whatever stands in many names", () => {
  const words = [..."abcdefghijkl"];
  const [line] = changed(
    words.join(" "),
    words.map((one) => `${one.toUpperCase()} $\` $'`),
  );
  expect(`${line?.label}${line?.value}`.length).toBeLessThan(200);
});
