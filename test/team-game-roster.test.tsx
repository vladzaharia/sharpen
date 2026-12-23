import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { GameFace } from "../web/apps/office/game-face";
import { LineupView, PeopleByAnswer } from "../web/apps/office/game-people";
import { started } from "../web/apps/office/games-list";
import { rinkLines } from "../web/brand";
import {
  answerGroups,
  headcountOf,
  lineupGroups,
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
  row("b", "out", { suspended: true }),
  row("c", "in"),
  row("d", "waiting", { place: 2 }),
  row("e", "waiting", { place: 1 }),
  row("g", "waiting", { place: 1, position: "G" }),
  row("s", "in", { kind: "sub", position: null }),
  row("x", "in", { kind: "guest", position: null }),
] as never[];
const counts = (extra: object = {}) =>
  ({
    in: 3,
    noReply: 1,
    hasGoalie: false,
    lineup: null,
    skaters: { in: 3, max: 12 },
    goalies: { in: 0, max: 2 },
    waitlist: { skaters: 2, goalies: 1 },
    minDressed: 8,
    maxDressed: null,
    ...extra,
  }) as never;
const show = (extra: object = {}) =>
  renderToStaticMarkup(
    <PeopleByAnswer data={{ roster, counts: counts(extra) } as never} />,
  ).replace(/<!-- -->/g, "");
describe("who's in", () => {
  it("groups by answer in bar order and leaves empty groups out", () => {
    expect(answerGroups(roster).map((group) => group.answer)).toEqual([
      "in",
      "waiting",
      "waiting-goalie",
      "out",
      "none",
    ]);
  });
  it("orders each waitlist by its own seat's place", () => {
    const groups = answerGroups(roster);
    expect(
      groups.find((g) => g.answer === "waiting")?.rows.map((r) => r.personId),
    ).toEqual(["e", "d"]);
    expect(
      groups
        .find((g) => g.answer === "waiting-goalie")
        ?.rows.map((r) => r.personId),
    ).toEqual(["g"]);
  });
  it("takes In, Waitlist and No reply from the read, so the bar matches Game Day", () => {
    expect(headcountOf(roster, counts())).toEqual({
      in: 3,
      waitlist: 3,
      maybe: 0,
      out: 1,
      noReply: 1,
    });
  });
  it("counts a player reconfirming a moved game as No reply, as Game Day does", () => {
    // The read has no answer row for them, so they are a No reply row and not In.
    const reconfirming = [row("r", "none"), row("c", "in")] as never[];
    expect(
      headcountOf(
        reconfirming,
        counts({ in: 1, noReply: 1, waitlist: { skaters: 0, goalies: 0 } }),
      ),
    ).toMatchObject({ in: 1, noReply: 1 });
  });
  it("puts the suspension under Out and a place in words on each waiter", () => {
    const html = show();
    expect(html.match(/1st|2nd|Suspended/g)).toEqual([
      "1st",
      "2nd",
      "1st",
      "Suspended",
    ]);
    expect(html.indexOf("Suspended")).toBeGreaterThan(html.indexOf(">Out"));
  });
  it("names subs and guests", () => {
    const html = show();
    expect(html).toContain("Sub");
    expect(html).toContain("Guest");
  });
  it("shows a Goalie waitlist apart from the Waitlist", () => {
    expect(show()).toContain("Goalie waitlist");
  });
  it("counts seats only against a maximum, and says so when it is 0 or passed", () => {
    expect(show()).toContain("3 of 12");
    expect(show()).toContain("0 of 2");
    expect(
      show({ skaters: { in: 3, max: null }, goalies: { in: 0, max: null } }),
    ).not.toMatch(/\d of \d/);
    expect(show({ skaters: { in: 0, max: 0 } })).toContain("0 of 0");
    expect(show({ skaters: { in: 14, max: 12 } })).toContain("14 of 12");
  });
});

describe("rinks by line", () => {
  it("leaves sparse lines unpaired and keeps the only goalie on the ice", () => {
    const rink = rinkLines(["L1C", "L3W2", "P1R", "G1", "SC1", "S2"], 3);
    expect(rink.options).toEqual([
      { number: 1, label: "Line 1" },
      { number: 3, label: "Line 3" },
    ]);
    expect([...rink.positions]).toEqual([
      ["L3W2", "RW"],
      ["G1", "G"],
    ]);
  });
  it("uses the actual numbers for pairs and multiple goalies and resets a removed selection", () => {
    const rink = rinkLines(["P2L", "P2R", "G3", "G2"], 1);
    expect(rink.line).toBe(2);
    expect(rink.options.map(({ label }) => label)).toEqual([
      "Pair 2",
      "Goalie 3",
    ]);
    expect([...rink.positions]).toEqual([
      ["P2L", "LD"],
      ["P2R", "RD"],
      ["G2", "G"],
    ]);
    expect([...rinkLines(["G2"]).positions]).toEqual([["G2", "G"]]);
    expect(rinkLines(["UN1", "SC2", "S1"]).positions.size).toBe(0);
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
  it("lists only the published skaters on an unpositioned line", () => {
    const value = {
      at: 1,
      lines: [
        {
          kind: "line" as const,
          number: 2,
          slots: [
            { slot: "L2S1", label: "Line 2", personId: "a" },
            { slot: "L2S4", label: "Line 2", personId: "b" },
          ],
        },
      ],
    };
    const html = renderToStaticMarkup(
      <LineupView choose={() => {}} lineup={value} roster={roster} />,
    );
    expect(html).toContain("Line 2");
    expect(html).toContain("<b>A</b>");
    expect(html).toContain("<b>B</b>");
    expect(html).not.toMatch(/Center|Wing|Defense|Open/);
  });
  it("shows a place whose person left the roster as filled, not Open", () => {
    const html = renderToStaticMarkup(
      <LineupView
        choose={() => {}}
        lineup={
          {
            at: 1,
            lines: [
              {
                kind: "line",
                number: 1,
                slots: [{ slot: "L1C", label: "x", personId: "gone" }],
              },
            ],
          } as never
        }
        roster={roster}
      />,
    );
    expect(html).toContain("Player");
    expect(html.match(/data-open/g)?.length).toBe(2);
  });
  it("names each seated person and marks the open places", () => {
    const html = renderToStaticMarkup(
      <LineupView choose={() => {}} lineup={lineup} roster={roster} />,
    );
    expect(html).toContain("<b>A</b>");
    expect(html.match(/data-open/g)?.length).toBe(2);
  });
});

describe("a game's face", () => {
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
  const html = (extra: object) =>
    renderToStaticMarkup(
      <GameFace data={{ ...base, ...extra } as never} now={STARTS + 3600} />,
    );
  it("hides the MVP for a cancelled game and a practice", () => {
    expect(html({})).toContain("MVP Jane Doe");
    expect(html({ status: "cancelled" })).not.toContain("MVP");
    expect(html({ kind: "practice" })).not.toContain("MVP");
  });
  it("counts a game as started at its start time and not before", () => {
    expect(started(STARTS, STARTS)).toBe(true);
    expect(started(STARTS, STARTS - 1)).toBe(false);
  });
});
