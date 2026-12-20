import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { DraftInsights } from "../../../src/team/smartmatch/insights";
import {
  type DraftRoster,
  draftLabels,
  draftReasons,
  draftSummary,
} from "../../../src/team/smartmatch/reasons";
import type { Game } from "../gameday/ops";
import { DraftCheck, DraftReasons } from "./draft";

const linked = vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
  return vi.fn();
});
vi.mock("../../workspace", async (original) => ({
  ...(await original<typeof import("../../workspace")>()),
  useWorkspace: () => ({ guild: "server" }),
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useSearch: () => ({
    team: "stale",
    game: "old",
    player: "private",
    detail: "old",
    replay: "34",
  }),
  Link: ({
    children,
    to,
    search,
  }: {
    children: ReactNode;
    to: string;
    search: object;
  }) => {
    linked(to, search);
    return children;
  },
}));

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
  teamId: "ours",
  opponent: "Kestrels",
  method: "smart",
  honeEnabled: true,
  team: { id: "ours" },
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
      { team: { id: "ours", coaching: false } },
      { team: { id: "ours", hone: "training" } },
      { team: { id: "other", hone: "plus" } },
      { team: null },
      { lineupEnabled: false },
      { honeEnabled: false },
      { draftInsights: null },
    ])
      expect(editor(override)).toBe("");
  });
});

function reviewed(): DraftInsights {
  return {
    ...draft,
    evidenceVersion: -7,
    skaters: 4,
    open: 0,
    lines: [
      {
        slot: "L1S1",
        filled: 3,
        locked: 1,
        vacancies: [],
        connected: {
          slots: ["L1S1", "L1S3"],
          seconds: 73,
          days: 2,
          source: "scrimmage-2030-01-06",
          at: 0,
        },
      },
      { slot: "L2S1", filled: 1, locked: 0, vacancies: [] },
    ],
    units: [
      {
        slots: ["L1S1", "L1S2"],
        key: "press2",
        games: 2,
        hits: 3,
        seen: 4,
        unclear: 1,
        example: { clip: "team-yes", game: "past", at: 37 },
        contrast: { clip: "team-no", game: "past", at: 62 },
      },
    ],
    alternative: { from: "L1S1", to: "L2S1" },
    comparison: {
      gains: [],
      costs: [],
      review: {
        slots: ["L1S1", "L1S3"],
        key: "support",
        games: 3,
        hits: 6,
        seen: 8,
        unclear: 2,
        example: { clip: "new-group", game: "other", at: 73 },
      },
    },
    matchup: {
      reviewedOnly: true,
      pressure: "two",
      games: 3,
      matched: 10,
      attempts: 12,
      unclear: 2,
      examples: [
        {
          kind: "clip",
          subject: "scout",
          pressure: "two",
          opponent: "opponent-id",
          game: "scout-game",
          startsAt: Date.UTC(2030, 0, 7, 2) / 1000,
          at: 79,
          watch: "scout-two",
          key: "scout4",
        },
        {
          kind: "clip",
          subject: "team",
          pressure: "one",
          game: "team-game",
          startsAt: Date.UTC(2030, 0, 13, 20) / 1000,
          at: 48,
          watch: "team-one",
          key: "press1",
        },
      ],
    },
  };
}

function editor(d: DraftInsights, overrides: object = {}): Game {
  return {
    ...game,
    team: { id: "ours", hone: "plus" },
    draftInsights: d,
    roster: {
      ...game.roster,
      slots: [
        ...(game.roster?.slots ?? []),
        { slot: "L1S3", personId: "c" },
        { slot: "L2S1", personId: "d" },
      ],
    },
    people: [
      ...game.people,
      { id: "c", name: "Kris" },
      { id: "d", name: "Alex" },
    ],
    ...overrides,
  } as Game;
}

function render(
  d: DraftInsights,
  g?: Game,
  team?: string,
  roster?: DraftRoster,
) {
  linked.mockClear();
  const html = renderToStaticMarkup(
    <DraftReasons
      draft={d}
      game={g}
      team={team}
      next="next"
      roster={roster}
      opponent="Falcons"
    />,
  ).replace(/<\/?strong>/g, "");
  for (const [to] of linked.mock.calls)
    expect(to).toBe("/apps/gameday/team/$view");
  return { html, links: linked.mock.calls.map(([, search]) => search) };
}

const target = (
  section: string,
  game?: string,
  detail?: string,
  replay?: string,
) => ({
  guild: "server",
  team: "ours",
  section,
  game,
  detail,
  replay,
});

describe("staff lineup evidence", () => {
  it("shows distinct observed skaters, resolves the post-swap slots and opens only the supplied examples", () => {
    const d = reviewed();
    const { html, links } = render(d, editor(d));
    expect(html).toContain(
      "Two skaters in view together for 1:13 across 2 dates",
    );
    expect(html).toContain("Replay 0:00 · #9 Sam, Kris");
    expect(html).toContain("Manual review only");
    expect(html).toContain("Line 1 · #9 Sam, #2 Sam");
    expect(html).toContain("<h4>Controlled exits</h4>");
    expect(html).toContain("3 of 4 exit attempts under two forecheckers");
    expect(html).toContain("2 games · 1 unclear, excluded");
    expect(html).toContain("Example 0:37");
    expect(html).toContain("Contrast 1:02");
    expect(html).toContain("After swap · Line 1 · Alex, Kris");
    expect(html).toContain("Clear outlets before the pass");
    expect(html).toContain("6 of 8 retrievals with the support skater visible");
    expect(html).toContain("Scouting only");
    expect(html).toContain("Pressure from Kestrels");
    expect(html).toContain("Two forecheckers on 10 of 12 reviewed exits");
    expect(html).toContain("3 games · 2 unclear, excluded");
    expect(html).toContain("Two forecheckers · Jan 6 · 1:19");
    expect(html).toContain("One forechecker · Jan 13 · 0:48");
    expect(html).not.toMatch(
      /opponent-id|rating|Taylor|Falcons|press2|scout4|L1S1/i,
    );
    expect(links).toEqual([
      target("scrimmages", "2030-01-06", undefined, "0"),
      target("example", "team-yes", "press2"),
      target("example", "team-no", "press2"),
      target("example", "new-group", "support"),
      target("example", "scout-two", "scout4"),
      target("example", "team-one", "press1"),
      target("matchups"),
      target("1", undefined, "3s"),
    ]);
  });

  it("shows both newly formed groups with their own labels, results and permissions", () => {
    const d = reviewed(),
      roster = editor(d);
    if (!d.comparison || !roster.roster) throw new Error("No comparison");
    const g = {
      ...roster,
      roster: {
        ...roster.roster,
        slots: [...roster.roster.slots, { slot: "L2S2", personId: "extra" }],
      },
      people: [...roster.people, { id: "extra", name: "Kai" }],
    } as Game;
    d.comparison.related = [
      {
        key: "support",
        slots: ["L2S1", "L2S2"],
        games: 2,
        hits: 0,
        seen: 4,
        unclear: 0,
        contrast: { clip: "other-line", game: "past", at: 39 },
      },
    ];
    const result = render(d, g);
    expect(result.html).toContain("After swap · Line 1 · Alex, Kris");
    expect(result.html).toContain("After swap · Line 2 · #9 Sam, Kai");
    expect(result.html).toContain("0 of 4 retrievals");
    expect(result.links).toContainEqual(
      target("example", "other-line", "support"),
    );
    delete d.comparison.review;
    expect(render(d, g).html).toContain("After swap · Line 2 · #9 Sam, Kai");
    const regular = render(
      d,
      editor(d, { team: { id: "ours", hone: "base" } }),
    );
    expect(regular.html).not.toContain("After swap");
    expect(regular.links).not.toContainEqual(
      target("example", "other-line", "support"),
    );
  });

  it("keeps the game clock precise and resolves the other side of an exchange even at version zero", () => {
    const d = reviewed();
    d.evidenceVersion = 0;
    d.alternative = { from: "L2S1", to: "L1S1" };
    const pair = d.lines?.[0]?.connected;
    if (!pair) throw new Error("Missing fixture");
    pair.source = "reel";
    pair.at = 73.125;
    const { html, links } = render(d, editor(d));
    expect(html).toContain("After swap · Line 1 · Alex, Kris");
    expect(links[0]).toEqual(target("replays", "reel", undefined, "73.125"));
  });

  it("uses a matching staff roster in the hub and rejects stale, ambiguous or incomplete labels", () => {
    const d = reviewed();
    const g = editor(d);
    const roster: DraftRoster = {
      team: "ours",
      game: "next",
      revision: d.revision,
      version: d.evidenceVersion,
      labels: draftLabels(g.roster?.slots ?? [], g.people),
    };
    expect(roster.labels).not.toContainEqual(["SC1", "Taylor"]);
    const result = render(d, undefined, "ours", roster);
    expect(result.html).toContain("Line 1 · #9 Sam, #2 Sam");
    expect(result.html).toContain("After swap · Line 1 · Alex, Kris");
    expect(result.html).toContain("Practice together");
    expect(result.links.filter((x) => x.section === "1")).toEqual([
      target("1", undefined, "3s"),
    ]);
    for (const other of [
      { revision: 999 },
      { version: 0 },
      { game: "old" },
      { team: "other" },
    ]) {
      expect(
        render(d, undefined, "ours", { ...roster, ...other }).html,
      ).not.toMatch(/Sam|Alex|Kris/);
    }
    expect(render(d, undefined, undefined, roster).html).not.toMatch(
      /Sam|Alex|Kris|Practice together/,
    );
    const partial = render(d, undefined, "ours", {
      ...roster,
      labels: [["L1S1", "Name alone"]],
    });
    expect(partial.html).not.toContain("Name alone");
    const slots = [{ slot: "P2R", personId: "u" }];
    const one = { id: "u", name: "Skater", number: "0" };
    expect(draftLabels(slots, [one, { ...one, id: "v" }])).toEqual([]);
    expect(draftLabels(slots, [one, { ...one, id: "v", number: "8" }])).toEqual(
      [["P2R", "#0 Skater"]],
    );
  });

  it("keeps the staff hub anonymous without a roster and skips private evidence in ordinary reads", () => {
    const d = reviewed();
    const { html, links } = render(d, undefined, "ours");
    expect(html).toContain("Line 1 · 2 skaters");
    expect(html).toContain("Pressure from Falcons");
    expect(html).not.toMatch(/Sam|Alex|Kris|Lee|Swap players|opponent-id|#9/);
    expect(links).toHaveLength(8);
    const ordinary = render(d, editor(d, { team: { id: "ours" } }), "ours");
    const anonymous = render(d);
    for (const view of [ordinary, anonymous]) {
      expect(view.links).toEqual([]);
      expect(view.html).not.toMatch(
        /Two skaters in view together|Manual review|Scouting|After swap|forechecker|Replay/,
      );
      expect(view.html).toContain("No fixed positions");
    }
  });

  it("never assigns a pair's result to the only known defender or relabels a lone contrast", () => {
    const d: DraftInsights = {
      ...draft,
      lines: [{ slot: "P1L", filled: 2, locked: 1, vacancies: [] }],
      units: [
        {
          slots: ["P1L", "P1R"],
          key: "press1",
          games: 2,
          hits: 0,
          seen: 4,
          unclear: 0,
          contrast: { clip: "other-play", game: "past", at: 8 },
        },
      ],
    };
    const g = editor(d, {
      roster: {
        revision: d.revision,
        slots: [
          { slot: "P1L", personId: "a" },
          { slot: "P1R", personId: "missing" },
        ],
      },
    });
    const { html, links } = render(d, g);
    expect(html).toContain("Pair 1 · 2 skaters");
    expect(html).toContain("0 of 4 exit attempts under one forechecker");
    expect(html).toContain("Contrast 0:08");
    expect(html).not.toMatch(/Pair 1 · #9 Sam|Example/);
    expect(links).toEqual([
      target("example", "other-play", "press1"),
      target("1", undefined, "2s"),
    ]);
  });

  it("leaves only ordinary facts when the evidence version is missing", () => {
    const d = reviewed();
    Reflect.deleteProperty(d, "evidenceVersion");
    const { html, links } = render(d, editor(d));
    expect(html).toContain("No fixed positions");
    expect(html).not.toMatch(/Sam|Kris|Alex|Scouting|Example|Replay|Swap/);
    expect(links).toEqual([]);
  });

  it("keeps unlinked history separate from missing coverage, zero results and legacy matchup totals", () => {
    const d = reviewed();
    d.alternative = null;
    d.units = [
      {
        slots: ["L1S1", "L1S3"],
        key: "retrieval",
        games: 2,
        hits: 0,
        seen: 5,
        unclear: 0,
      },
      {
        slots: ["L1S1", "L1S3"],
        key: "finish",
        games: 3,
        hits: 4,
        seen: 6,
        unclear: 1,
      },
    ];
    d.matchup = { pressure: "one", games: 3, attempts: 12 };
    const { html, links } = render(d, editor(d));
    expect(html).toContain("Completed first passes");
    expect(html).toContain("0 of 5 retrievals with a passing option in view");
    expect(html).toContain("Shots on target");
    expect(html).toContain(
      "4 of 6 visible shot attempts with the goal in view",
    );
    expect(html).toContain("Opponent matchup");
    expect(html).toContain("One forechecker · 12 exits");
    expect(html).not.toMatch(
      /Scouting only|Example|Contrast|After swap|12 of 12/,
    );
    expect(links.slice(-2)).toEqual([
      target("1", undefined, "2s"),
      target("6", undefined, "2s"),
    ]);
    expect(links).toHaveLength(4);
    d.matchup.reviewedOnly = true;
    expect(render(d, editor(d)).html).toContain(
      "One forechecker · 12 reviewed exits",
    );
  });

  it("withdraws links and names on stale versions, mismatched teams and loss of access", () => {
    const d = reviewed();
    for (const mismatch of [
      { roster: { revision: 4 } },
      { draftInsights: { ...d, evidenceVersion: 22 } },
      { team: { id: "other", hone: "plus" } },
      { team: { id: "ours", coaching: false, hone: "plus" } },
      { team: { id: "ours", hone: "training" } },
      { honeEnabled: false },
      { method: "traditional" },
    ]) {
      const { html, links } = render(d, editor(d, mismatch), "ours");
      expect(links).toEqual([]);
      expect(html).not.toMatch(/Sam|Kris|Alex|Scouting|Example|Replay|Swap/);
    }
  });
});
