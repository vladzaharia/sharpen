import { expect, test } from "vitest";
import khl from "../../../src/team/rules/books/khl/2026-09-15-r2.json";
import usah from "../../../src/team/rules/books/usah/2025-29-r2.json";
import type { RuleFacts } from "../../../src/team/rules/facts";
import { claimOf, FACT_RULES, frontFacts, numberOf } from "./facts";

const entries = (set: string, file: typeof khl | typeof usah) =>
  file.entries.map((entry) => ({
    key: entry.key,
    rule_set_id: set,
    title: entry.title,
    body: entry.summary,
    edited: false,
  }));
const league = entries("league", khl);
const national = entries("usah", usah);
const claims = {
  penalty_length: { set: "league", value: khl.claims.penalty_length.value },
  three_penalty_limit: {
    set: "league",
    value: khl.claims.three_penalty_limit.value,
  },
  start_minimum: { set: "usah", value: usah.claims.start_minimum.value },
} as RuleFacts["claims"];
const name = (id: string) => (id === "league" ? "The league" : "USA Hockey");

test("every number is tied to a rule that is in a book", () => {
  const keys = new Set([...league, ...national].map((entry) => entry.key));
  for (const rule of Object.values(FACT_RULES).flat())
    expect(keys, rule).toContain(rule);
});

test("the front shows the decided numbers and leaves out the rest", () => {
  const shown = frontFacts([...league, ...national], claims, name);
  expect(shown.map((fact) => [fact.name, fact.lines])).toEqual([
    ["Minor", ["3 min"]],
    ["Third penalty", ["3 and out"]],
    ["Goalie subs", ["Same level", "or lower"]],
    ["To start", ["6 to start"]],
  ]);
  expect(shown[0]).toMatchObject({
    count: 180,
    fine: "The league, 2 in the third",
  });
});

test("a book without a decided number has no facts", () => {
  expect(frontFacts(national, {}, name)).toEqual([]);
  expect(frontFacts(national, undefined, name)).toEqual([]);
});

test("a goalie rule that was edited no longer speaks for the book", () => {
  const edited = league.map((entry) => ({ ...entry, edited: true }));
  expect(frontFacts(edited, {}, name)).toEqual([]);
});

test("a number belongs to its own book alone", () => {
  const rule = { key: "penalty-lengths", rule_set_id: "usah" };
  expect(claimOf(rule, claims, "penalty_length")).toBeUndefined();
  const same = national.find((entry) => entry.key === "penalty-lengths");
  expect(same && numberOf(same, claims)).toBeUndefined();
});
