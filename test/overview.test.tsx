import { describe, expect, it } from "vitest";
import { clock } from "../src/core/game-clock";
import type { Attempt, SyncSource } from "../src/sync-history";
import { syncOverview } from "../web/office-home";

const source = (id: string, ...attempts: Attempt["outcome"][]): SyncSource => ({
  id,
  name: "North Shore",
  task: id === "members" ? "Members" : "Results",
  attempts: attempts.map((outcome, index) => ({
    id: String(index),
    outcome,
    at: Date.parse("2030-01-01T12:00:00Z") - index * 60_000,
  })),
});
const failing = source('["team","results"]', "Failed", "Failed");

describe("Sync summaries", () => {
  it("distinguishes skipped, recovered, retrying, missing and unavailable histories", () => {
    const rows = [
      failing,
      source("past", "Updated", "Skipped", "Retrying"),
      source("retry", "Retrying", "Failed"),
      source("skipped", "Skipped", "Failed"),
      source("empty"),
      { ...source("private", "Failed"), unavailable: true },
    ];
    const summary = syncOverview(rows);
    expect(summary.failed).toBe(1);
    expect(summary.unavailable).toBe(1);
    expect(summary.sources.map((row) => row.status)).toEqual([
      "Failed",
      "Recovered",
      "Retrying",
      "Skipped",
      "No sync yet",
      "Unavailable",
    ]);
    expect(summary.sources.at(-1)?.attempts).toEqual([]);
  });
  it("reads a trace oldest first without truncating or reordering the full log", () => {
    const row = source("members", ...Array<"Updated">(12).fill("Updated"));
    const summary = syncOverview([row]);
    expect(summary.sources[0]?.attempts.map((a) => a.id)).toEqual([
      "9",
      "8",
      "7",
      "6",
      "5",
      "4",
      "3",
      "2",
      "1",
      "0",
    ]);
    expect(row.attempts).toHaveLength(12);
    expect(row.attempts[0]?.id).toBe("0");
  });
});

describe("club clock", () => {
  it("keeps the correct period across midnight and noon", () => {
    const at = (local: string) =>
      clock(Date.parse(`2030-01-01T${local}:00-08:00`) / 1000);
    expect(at("21:30")).toEqual("9:30\u00a0PM");
    expect(at("00:05")).toEqual("12:05\u00a0AM");
    expect(at("12:00")).toEqual("12:00\u00a0PM");
  });
});
