import { expect, test } from "vitest";
import { BOOKS } from "../../../src/team/rules/books/books";
import usah from "../../../src/team/rules/books/usah/2025-29-r2.json";
import type { RuleFacts } from "../../../src/team/rules/facts";
import { claimOf, FACT_RULES, frontFacts, numberOf } from "./facts";

interface BookFile {
  entries: { key: string; title: string; summary: string }[];
  claims: Record<string, { value?: unknown }>;
}
/** The newest book of the first league that has one. */
const leagueId = BOOKS.find((book) => book.kind === "league")?.id;
const files = import.meta.glob<BookFile>(
  "../../../src/team/rules/books/*/*.json",
  { eager: true, import: "default" },
);
const [newest] = Object.keys(files)
  .filter((path) => path.includes(`/books/${leagueId}/`))
  .sort()
  .reverse();
const book = files[newest ?? ""] as BookFile;

const entries = (set: string, file: Pick<BookFile, "entries">) =>
  file.entries.map((entry) => ({
    key: entry.key,
    rule_set_id: set,
    title: entry.title,
    body: entry.summary,
    edited: false,
  }));
const league = entries("league", book);
const national = entries("usah", usah);
const claims = {
  penalty_length: { set: "league", value: book.claims.penalty_length?.value },
  three_penalty_limit: {
    set: "league",
    value: book.claims.three_penalty_limit?.value,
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
