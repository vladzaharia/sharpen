import { expect, test } from "vitest";
import {
  drillsOf,
  firstSentence,
  groupWord,
  posterLines,
  sessionRows,
  skillRows,
} from "./library-words";

test("a session's name stands on at most two lines and loses no word", () => {
  for (const { session } of sessionRows({}, false)) {
    const lines = posterLines(session.title);
    expect(lines.length).toBeLessThanOrEqual(2);
    expect(lines.join(" ")).toBe(session.title);
  }
});

test("a group is named by its skaters and its goalie", () => {
  expect(groupWord(1, false)).toBe("Solo");
  expect(groupWord(1, true)).toBe("Goalie alone");
});

test("only the first sentence is taken", () => {
  expect(firstSentence("Bend wide. Then go.")).toBe("Bend wide");
});

test("a session keeps the order of its drills", () => {
  const [row] = sessionRows({}, false);
  if (!row) throw new Error("no session");
  const { drills } = row.session;
  expect(drillsOf(drills, row.session.setup).map(({ i }) => i)).toEqual(drills);
});

test("filters only ever take rows away", () => {
  const all = sessionRows({}, false);
  const solo = sessionRows({ group: "Solo" }, false);
  expect(solo.length).toBeGreaterThan(0);
  expect(solo.length).toBeLessThan(all.length);
  expect(skillRows({}, true).length).toBeGreaterThan(0);
});
