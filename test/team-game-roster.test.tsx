import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GameSummary, started } from "../web/team/game";
import {
  answerGroups,
  headcountOf,
  LineupSheet,
  lineupGroups,
  WhosIn,
} from "../web/team/game-roster";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example" });
});

const row = (personId: string, answer: string, extra: object = {}) => ({
  personId,
  name: personId.toUpperCase(),
  number: personId.length === 1 ? "7" : "88",
  kind: "member",
  position: "W",
  mark: null,
  answer,
  place: null,
  answeredAt: null,
  suspended: false,
  ...extra,
});
const roster = [
  row("a", "none"),
  row("b", "out"),
  row("c", "in"),
  row("d", "waiting", { place: 2 }),
  row("e", "waiting", { place: 1 }),
  row("f", "in", { suspended: true }),
] as never[];
const counts = {
  in: 2,
  noReply: 1,
  hasGoalie: false,
  lineup: null,
  skaters: { in: 2, max: 12 },
  goalies: { in: 0, max: null },
  waitlist: { skaters: 2, goalies: 0 },
  minDressed: 8,
  maxDressed: null,
} as never;

describe("who's in", () => {
  it("groups by answer in bar order and leaves empty groups out", () => {
    expect(answerGroups(roster).map((group) => group.answer)).toEqual([
      "in",
      "waiting",
      "out",
      "none",
    ]);
  });
  it("orders the waitlist by place", () => {
    const waiting = answerGroups(roster).find((g) => g.answer === "waiting");
    expect(waiting?.rows.map((r) => r.personId)).toEqual(["e", "d"]);
  });
  it("counts the bar from the rows", () => {
    expect(headcountOf(roster)).toEqual({
      in: 2,
      waitlist: 2,
      maybe: 0,
      out: 1,
      noReply: 1,
    });
  });
  it("shows a waitlist place and a suspension as the only badges", () => {
    const html = renderToStaticMarkup(
      <WhosIn roster={roster} counts={counts} open />,
    );
    expect(html.match(/class="badge /g)?.length).toBe(4);
    expect(html).toContain("1 of 2");
    expect(html).toContain("Suspended");
    expect(html).toContain("No goalie");
    expect(html).toContain("Skaters");
    expect(html).not.toContain("Goalies <b>");
    expect(html).not.toContain("Maybe <span");
  });
  it("does not warn about a goalie once the game is over", () => {
    expect(
      renderToStaticMarkup(
        <WhosIn roster={roster} counts={counts} open={false} />,
      ),
    ).not.toContain("No goalie");
  });
});

describe("lineup", () => {
  const lineup = {
    at: 1,
    lines: [
      {
        kind: "line",
        number: 1,
        slots: [
          { slot: "L1W1", label: "Line 1 wing", personId: "a" },
          { slot: "L1C", label: "Line 1 center", personId: "b" },
        ],
      },
      {
        kind: "pair",
        number: 1,
        slots: [{ slot: "P1R", label: "D pair 1", personId: "c" }],
      },
      {
        kind: "goal",
        number: 1,
        slots: [{ slot: "G1", label: "Goalie", personId: "d" }],
      },
      {
        kind: "scratch",
        number: 1,
        slots: [{ slot: "SC1", label: "Scratch", personId: "e" }],
      },
    ],
  } as never;
  it("lays lines and pairs out in places and keeps the open ones", () => {
    const groups = lineupGroups(lineup);
    expect(groups.map((g) => g.title)).toEqual([
      "Line 1",
      "Pair 1",
      "Goalies",
      "Scratch",
    ]);
    expect(groups[0]?.places.map((p) => p.personId)).toEqual(["a", "b", null]);
    expect(groups[1]?.places.map((p) => p.personId)).toEqual([null, "c"]);
  });
  it("names each seated person and marks the open places", () => {
    const html = renderToStaticMarkup(
      <LineupSheet lineup={lineup} roster={roster} />,
    );
    expect(html).toContain("<strong>A</strong>");
    expect(html.match(/game-seat--open/g)?.length).toBe(2);
  });
});

describe("game page fixes", () => {
  const STARTS = Date.UTC(2026, 11, 13, 3, 15) / 1000;
  const base = {
    starts_at: STARTS,
    timeZone: "America/Los_Angeles",
    kind: "game",
    status: "scheduled",
    home: 1,
    rink: "",
    locker_room: "",
    jersey: null,
    season: null,
    opponent: "Northshore",
    opponentTeam: null,
    opponentLogo: null,
    team: { id: "t", name: "Ice Owls", logo_emoji_id: null },
    goals_for: null,
    goals_against: null,
    decided_in: null,
    previous_starts_at: null,
    resultInfo: { score: null, mvp: "Jane Doe" },
  };
  const html = (extra: object, cancelled = false) =>
    renderToStaticMarkup(
      <GameSummary
        data={{ ...base, ...extra } as never}
        cancelled={cancelled}
        now={STARTS + 3600}
      />,
    );
  it("hides the MVP for a cancelled game and a practice", () => {
    expect(html({})).toContain("MVP Jane Doe");
    expect(html({ status: "cancelled" }, true)).not.toContain("MVP");
    expect(html({ kind: "practice" })).not.toContain("MVP");
  });
  it("counts a game as started at its start time and not before", () => {
    expect(started(STARTS, STARTS)).toBe(true);
    expect(started(STARTS, STARTS - 1)).toBe(false);
    expect(html({})).toContain("No result");
  });
});
