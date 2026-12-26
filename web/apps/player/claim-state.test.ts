import { describe, expect, it } from "vitest";
import type { LeagueSuggestion } from "../../../src/player/views";
import { type Claimed, merged, saidOf } from "./claim-state";
import { subDeadline } from "./next/sub-words";

const row = (target: string, more: Partial<LeagueSuggestion> = {}) =>
  ({ target, name: "Bo", ...more }) as LeagueSuggestion;
const kept = (...all: Claimed[]) =>
  Object.fromEntries(all.map((one) => [one.row.target, one]));
const words = (rows: ReturnType<typeof merged>) =>
  rows.map((one) => `${one.row.target} ${one.said ?? "open"}`);

describe("league claims", () => {
  it("knows a waiting claim from the server", () => {
    expect(saidOf(row("a"))).toBeUndefined();
    expect(saidOf(row("a", { contested: true }))).toBeUndefined();
    expect(saidOf(row("a", { claimed: true }))).toBe("asked");
    expect(saidOf(row("a", { claimed: true, contested: true }))).toBe(
      "contested",
    );
  });

  it("keeps an ended record where it stood", () => {
    expect(
      words(
        merged(
          [row("b"), row("d")],
          kept(
            { row: row("c"), said: "taken", at: 2 },
            { row: row("a"), said: "linked", at: 0 },
          ),
        ),
      ),
    ).toEqual(["a linked", "b open", "c taken", "d open"]);
  });

  it("lets the server's word win and drops a claim decided elsewhere", () => {
    expect(
      words(
        merged(
          [row("a", { claimed: true, contested: true })],
          kept(
            { row: row("a"), said: "asked", at: 0 },
            { row: row("b"), said: "asked", at: 1 },
          ),
        ),
      ),
    ).toEqual(["a contested"]);
  });
});

describe("the end of a sub request", () => {
  const zone = "America/Los_Angeles";
  const now = Date.parse("2026-12-11T01:45:00Z") / 1000;
  const until = now + 2 * 3600;

  it("ends with my turn while the invitation lasts longer", () => {
    expect(
      subDeadline({ until, closesAt: until + 60 }, now, zone, zone),
    ).toMatch(/^Answer by 7:45\sPM$/u);
  });

  it("names the last moment to answer, with its day", () => {
    const later = until + 86400;
    expect(
      subDeadline({ until: later, closesAt: later }, now, zone, zone),
    ).toMatch(/^Answer by Fri 7:45\sPM$/u);
  });

  it("names the rink's zone to a reader who is in another", () => {
    const later = until + 86400;
    expect(
      subDeadline(
        { until: later, closesAt: later },
        now,
        zone,
        "America/New_York",
      ),
    ).toMatch(/^Answer by Fri 7:45\sPM\sPT$/u);
  });
});
