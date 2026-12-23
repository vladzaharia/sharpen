import { expect, it } from "vitest";
import {
  batchWords,
  cellsOf,
  columns,
  inOrder,
  type LabelRow,
  pages,
  papersOf,
  playerLabels,
  searchedLabels,
  tally,
} from "../web/apps/sharpening/label-list";

const row = (code: string, more: Partial<LabelRow> = {}): LabelRow => ({
  code,
  label: "Skates",
  created_at: 1,
  revoked_at: null,
  profile_id: null,
  player_name: null,
  player_number: null,
  batch_id: "a",
  ...more,
});
const rows = [
  row("1"),
  row("2", { revoked_at: 5, profile_id: "p", player_name: "Bo" }),
  row("3", { profile_id: "q", player_name: "Kim" }),
  row("4", { profile_id: "p", player_name: "Bo", label: "Old pair" }),
];
const batch = { batch_id: "a", count: 4, created_at: 1 };

it("draws the cells of a batch only when every label was read", () => {
  expect(cellsOf(batch, rows)).toEqual([
    "assigned",
    "assigned",
    "revoked",
    "unassigned",
  ]);
  expect(cellsOf({ ...batch, count: 5 }, rows)).toBeUndefined();
});

it("says how much of a batch is in use", () => {
  expect(batchWords(4, cellsOf(batch, rows))).toBe("2 of 4 in use");
  expect(batchWords(2, ["revoked", "revoked"])).toBe("All revoked");
  expect(batchWords(4)).toBeUndefined();
});

it("puts players first, then free labels, then revoked ones", () => {
  expect(inOrder(rows).map(({ code }) => code)).toEqual(["4", "3", "1", "2"]);
  expect(tally(rows)).toEqual({ assigned: 2, unassigned: 1, revoked: 1 });
});

it("keeps an older batch on the page while it is chosen", () => {
  const all = Array.from({ length: 7 }, (_, index) => ({
    ...batch,
    batch_id: String(index),
  }));
  expect(papersOf(all)).toHaveLength(5);
  expect(papersOf(all, "6").at(-1)?.batch_id).toBe("6");
  expect(papersOf(all, "2")).toHaveLength(5);
});

it("finds a player's label by its name or code", () => {
  expect(searchedLabels(rows, " old ").map(({ code }) => code)).toEqual(["4"]);
  expect(searchedLabels(rows)).toHaveLength(4);
});

it("counts columns and pages", () => {
  expect([6, 24, 50, 200].map(columns)).toEqual([6, 8, 12, 25]);
  expect([0, 35, 36, 200].map(pages)).toEqual([0, 1, 2, 6]);
});

it("offers a player's search the free labels as well", () => {
  const own = [row("1", { label: "Old pair", profile_id: "p" })];
  const free = [row("2"), row("3", { label: "Spare" })];
  const codes = (query: string) =>
    playerLabels(own, free, query).map(({ code }) => code);
  expect(codes("")).toEqual(["1"]);
  expect(codes("spare")).toEqual(["3"]);
  expect(codes("2")).toEqual(["2"]);
});
