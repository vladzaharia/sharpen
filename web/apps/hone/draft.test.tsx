import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { DraftInsights } from "../../../src/team/smartmatch/insights";
import {
  draftReasons,
  draftSummary,
} from "../../../src/team/smartmatch/reasons";
import type { Game } from "../gameday/ops";
import { DraftCheck, DraftReasons } from "./draft";

vi.mock("./entry", () => ({ HoneLink: () => null }));

const draft: DraftInsights = {
  revision: 3,
  evidenceVersion: 10,
  skaters: 2,
  goalies: 1,
  locked: 1,
  open: 1,
  lines: [
    {
      slot: "L1S1",
      filled: 2,
      locked: 1,
      vacancies: ["L1S3"],
      sharedIce: true,
    },
    { slot: "G1", filled: 1, locked: 0, vacancies: [] },
  ],
  alternative: null,
  matchup: null,
  highlights: ["Scoring history for 2 of 2 skaters"],
  tradeoffs: [],
};

const game = {
  id: "next",
  method: "smart",
  honeEnabled: true,
  team: { coaching: true },
  draftInsights: draft,
  roster: {
    revision: 3,
    slots: [
      { slot: "L1S1", personId: "a" },
      { slot: "L1S2", personId: "b" },
      { slot: "G1", personId: "g" },
      { slot: "SC1", personId: "x" },
    ],
  },
  people: [
    { id: "a", name: "Sam", number: "9" },
    { id: "b", name: "Sam", number: "2" },
    { id: "g", name: "Lee" },
    { id: "x", name: "Taylor" },
  ],
} as unknown as Game;

describe("Why these lines", () => {
  it("leaves numbered skaters interchangeable and keeps goalies separate", () => {
    expect(draftSummary(draft)).toBe("1 line · 1 goalie · 1 open");
    expect(draftReasons(draft)).toEqual([
      {
        title: "Line 1",
        facts: [
          "1 spot open",
          "Two teammates shared ice in multiple sessions",
          "1 locked",
          "No fixed positions",
        ],
      },
      { title: "Goalie", facts: ["Starting goalie"] },
    ]);
  });

  it("resolves names only from the matching lineup and distinguishes identical names", () => {
    const reasons = (d: DraftInsights, g?: Game) =>
      renderToStaticMarkup(<DraftReasons draft={d} game={g} />);
    const local = reasons(draft, game);
    expect(local).toContain("#9 Sam, #2 Sam");
    expect(local).toContain("Lee");
    expect(local).not.toContain("Taylor");
    expect(local).toContain("Scoring history for 2 of 2 skaters");
    expect(reasons(draft)).not.toContain("Sam");
    expect(reasons({ ...draft, revision: 4 }, game)).not.toContain("Sam");
    const cached = reasons({ ...draft, lines: undefined }, game);
    expect(cached).toContain("Scoring history for 2 of 2 skaters");
    expect(cached).not.toContain("Sam");
  });

  it("hides the editor action after a method change, a role loss or a stale roster read", () => {
    const editor = (override: object = {}) =>
      renderToStaticMarkup(
        <DraftCheck
          game={{ ...game, ...override }}
          disabled={false}
          onSwap={vi.fn()}
        />,
      );
    expect(editor()).toContain("Why these lines");
    for (const override of [
      { roster: { revision: 4 } },
      { method: "traditional" },
      { team: { coaching: false } },
      { honeEnabled: false },
      { draftInsights: null },
    ])
      expect(editor(override)).toBe("");
  });
});
