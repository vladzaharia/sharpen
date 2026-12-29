import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PracticeState } from "../../../src/team/coaching/practice-api";
import { keyOf } from "../../../src/team/coaching/report-key";
import type { HoneData } from "../../../src/team/coaching/view";
import { activity, drills, groupFit } from "../../../src/training/practice";
import { StageContext } from "../../shell/stage";
import { drillDestination } from "./bookmark";
import {
  firstSession,
  honeEntry,
  honeHistory,
  opened,
  type Visit,
} from "./data";
import { dated, honeSearch, reviewTarget, viewPosition } from "./links";
import { Practice } from "./practice";
import { ReviewSurface } from "./review";
import {
  type ReviewProps,
  type ReviewReturn,
  returnPage,
  reviewScope,
} from "./review/model";
import { inReviews } from "./reviews/model";
import type { Desk } from "./video/api";
import { Fixtures } from "./video/fixtures";

const linked = vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
  return vi.fn();
});
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useSearch: () => ({ team: "other", section: "video", game: "stale" }),
  Link: (props: object) => {
    linked(props);
    return null;
  },
}));
vi.mock("../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));
vi.mock("./learn/coaching.css?url", () => ({ default: "/coaching.css" }));
vi.mock("./review/review.css?url", () => ({ default: "/review.css" }));
vi.mock("./practice/practice.css?url", () => ({ default: "/practice.css" }));
vi.mock("./library.css?url", () => ({ default: "/library.css" }));
vi.mock("./drill-page.css?url", () => ({ default: "/drill-page.css" }));
vi.mock("./film/still", async (original) => ({
  ...(await original<object>()),
  FilmStill: () => null,
}));
vi.mock("./review/frame.css?url", () => ({ default: "/frame.css" }));
vi.mock("./review/finding.css?url", () => ({ default: "/finding.css" }));
vi.mock("./review/bench.css?url", () => ({ default: "/bench.css" }));
vi.mock("./lesson/lesson.css?url", () => ({ default: "/lesson.css" }));
vi.mock("./film/reel.css?url", () => ({ default: "/reel.css" }));
vi.mock("./film/clip.css?url", () => ({ default: "/clip.css" }));
vi.mock("./replay/jersey-frames.css?url", () => ({
  default: "/jersey-frames.css",
}));
vi.mock("./film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./film/still.css?url", () => ({ default: "/still.css" }));
vi.mock("./film/ruler.css?url", () => ({ default: "/ruler.css" }));
vi.mock("./film/drills.css?url", () => ({ default: "/drills.css" }));
vi.mock("../../shell/side.css?url", () => ({ default: "/side.css" }));
vi.mock("./prep.css?url", () => ({ default: "/prep.css" }));
vi.mock("./prep-mine.css?url", () => ({ default: "/prep-mine.css" }));
vi.mock("./team-lesson.css?url", () => ({ default: "/team-lesson.css" }));
vi.mock("./replay/rink.css?url", () => ({ default: "/rink.css" }));
vi.mock("./observations.css?url", () => ({ default: "/observations.css" }));
vi.mock("./film/gap.css?url", () => ({ default: "/gap.css" }));
vi.mock("./film/moments.css?url", () => ({ default: "/moments.css" }));
vi.mock("./mark.css?url", () => ({ default: "/mark.css" }));
vi.mock("./replay/answer.css?url", () => ({ default: "/answer.css" }));

describe("Hone navigation", () => {
  it("keeps a skater review in its own position through dates, examples, a reload and replays only", () => {
    const start: Visit = { page: "findings", detail: "skater" };
    const dated = reviewTarget(start, {
      page: "findings",
      filters: { subject: "personal", game: "day" },
    });
    const goal: Visit = { page: "findings", detail: "goalie" };
    expect(viewPosition(dated)).toBe("skater");
    for (const visit of [
      dated,
      reviewTarget(dated, { page: "review", game: "day" }),
      reviewTarget(dated, {
        page: "review",
        film: "personal",
        detail: "touch",
        game: "day",
      }),
      reviewTarget(dated, {
        page: "coaching",
        filters: { subject: "personal" },
      }),
      reviewTarget(dated, { page: "focus", detail: "drill" }),
      reviewTarget(dated, {
        page: "replays",
        game: "video",
        at: 1,
        detail: "0.9",
      }),
      reviewTarget(dated, { page: "team", game: "day" }),
    ]) {
      expect(viewPosition(honeEntry(honeSearch(visit)))).toBe("skater");
    }
    expect(reviewTarget(dated, goal)).toEqual(goal);
    expect(viewPosition(reviewTarget(goal, start))).toBe("skater");
    for (const page of ["hub", "plan", "away", "onice", "video", 0] as const)
      expect(reviewTarget(dated, { page })).toEqual({ page });
    expect(
      viewPosition(honeEntry({ section: "review", role: "other" })),
    ).toBeUndefined();
  });

  it("opens scheduled skater footage directly even for a player who trains in goal", () => {
    const data = {
      replays: [
        { id: "match", kind: "game" as const },
        { id: "drop", kind: "scrimmage" as const },
        { id: "stick", kind: "practice" as const, sessionId: "a".repeat(32) },
      ].map((r) => ({
        game: "day",
        seconds: 60,
        startsAt: 1,
        opponent: "Home",
        ...r,
      })),
    };
    expect(viewPosition({ page: "scrimmages" })).toBe("skater");
    for (const game of ["drop", "stick"])
      expect(viewPosition({ page: "replays", game }, data)).toBe("skater");
    for (const game of ["match", "missing", undefined])
      expect(viewPosition({ page: "replays", game }, data)).toBeUndefined();
  });

  it("opens the page of a date for a league game, and no other", () => {
    const own = (visit: Visit) => expect(dated(visit)).toBe(visit);
    expect(dated({ page: "coaching", filters: { game: "g1" } })).toEqual({
      page: "date",
      game: "g1",
      half: "do",
    });
    expect(
      dated({ page: "goalies", detail: "findings", filters: { game: "g1" } }),
    ).toEqual({ page: "date", game: "g1", role: "goalie" });
    expect(dated({ page: "team", game: "g1", detail: "touch" })).toEqual({
      page: "date",
      game: "g1",
      detail: "touch",
      filters: { subject: "team" },
    });
    own({ page: "findings", filters: { subject: "team", topic: "touch" } });
    expect(
      dated({ page: "review", game: "scrimmage-2026-12-05", move: "wide" }),
    ).toEqual({ page: "date", game: "scrimmage-2026-12-05", move: "wide" });
    expect(
      dated({
        page: "coaching",
        filters: { game: "scrimmage-2026-12-05", spacing: "6".repeat(16) },
      }),
    ).toEqual({
      page: "date",
      game: "scrimmage-2026-12-05",
      half: "do",
      filters: { spacing: "6".repeat(16) },
    });
    own({ page: "scrimmages", game: "2026-12-05", at: 0 });
    own({ page: "scrimmages" });
    expect(dated({ page: "review", game: "scrimmage-2026-12-05" })).toEqual({
      page: "date",
      game: "scrimmage-2026-12-05",
    });
    own({ page: "review", move: "wide" });
    expect(
      dated({ page: "scrimmages", game: "2026-12-05", detail: "8" }),
    ).toEqual({ page: "date", game: "scrimmage-2026-12-05", player: "8" });
    own({ page: "watch", filters: { subject: "scout-hogs", game: "g1" } });
    own({ page: "scouting", game: "g1" });
    own({ page: "replays", game: "g1" });
  });

  it("opens the first session with the asked jersey when no date is chosen", () => {
    const sessions = [
      { date: "2026-12-12", skaters: [{ number: 9 }] },
      { date: "2026-12-05", skaters: [{ number: 8 }] },
    ];
    const data = { scrimmages: { sessions } } as unknown as HoneData;
    expect(firstSession(data, "8")).toBe("2026-12-05");
    expect(firstSession(data, "77")).toBe("2026-12-12");
    expect(firstSession(data)).toBe("2026-12-12");
    expect(firstSession({ scrimmages: undefined })).toBeUndefined();
  });

  it("returns from a lesson to the same second of a scrimmage", () => {
    const film: Visit = {
      page: "scrimmages",
      game: "2026-12-05",
      detail: "8",
      at: 0,
      playerView: true,
    };
    const fromReplay = { game: "2026-12-05", at: 41.5, shift: 2 };
    const [back] = honeHistory([film], {
      page: "focus",
      detail: "lane",
      fromReplay,
    });
    if (!back) throw new Error("No way back");
    expect(back).toEqual({ ...film, at: 41.5, bookmark: fromReplay });
    // It stays the film, not the page of its date.
    expect(dated(back)).toBe(back);
  });

  it("shares a skate plan without starting a timer for the recipient", () => {
    expect(honeEntry(honeSearch({ page: "skate" }))).toEqual({ page: "plan" });
  });

  it("restores nested visits with only the URL in a fresh browser", () => {
    const visits: Visit[] = [
      { page: "hub" },
      { page: "onice", detail: "skills" },
      { page: "sessions", detail: "0" },
      { page: "library", detail: "goalie" },
      { page: 0, detail: "2s" },
      { page: "away", detail: "exercises", role: "skater" },
      {
        page: "goalies",
        detail: "findings",
        filters: { subject: `player-${keyOf("one")}` },
      },
      {
        page: "date",
        game: "g1",
        detail: "touch",
        half: "do",
        filters: { subject: "team" },
      },
      { page: "prep", phase: 0, detail: "onTime" },
      { page: "prep", phase: 2 },
      { page: "scrimmages", game: "2026-12-05", detail: "0", at: 0 },
      {
        page: "date",
        game: "scrimmage-2026-12-05",
        player: "0",
        lesson: "l1",
      },
      {
        page: "date",
        game: "scrimmage-2026-12-05",
        player: "all",
      },
      { page: "replays", game: "game-one", playerView: true, at: 49.25 },
      { page: "video", game: "game-two" },
      { page: "video", detail: "scouting" },
      { page: "camera", game: "practice-three" },
      { page: "video" },
      { page: "camera", detail: "f".repeat(32) },
      {
        page: "watch",
        filters: { subject: "team", topic: "touch" },
      },
      { page: "review", player: keyOf("p1") },
      {
        page: "date",
        game: "scrimmage-2026-12-05",
        move: "wide",
        filters: { spacing: "6".repeat(16) },
      },
      {
        page: "review",
        filters: { spacing: "6".repeat(16), teamNote: "7".repeat(16) },
      },
      { page: "team", filters: { teamNote: "b".repeat(16) } },
      {
        page: "coaching",
        filters: { subject: "personal", spacing: "a".repeat(16) },
      },
    ];
    for (const visit of visits) {
      const params = new URLSearchParams();
      for (const [name, value] of Object.entries(honeSearch(visit))) {
        if (value !== undefined) params.set(name, value);
      }
      expect(honeEntry(Object.fromEntries(params)), params.toString()).toEqual(
        visit,
      );
    }
  });

  it("writes a player into an address by a key, never by the id", () => {
    const id = "100000000000000042";
    const subject = `player-${id}`;
    const visits: Visit[] = [
      { page: "players", player: id },
      { page: "review", player: id },
      { page: "date", game: "g1", filters: { subject } },
      { page: "findings", filters: { subject } },
      { page: "coaching", detail: "goalie", filters: { subject, game: "g1" } },
      { page: "goalies", detail: "findings", filters: { subject } },
    ];
    for (const visit of visits) {
      const search = honeSearch(visit);
      expect(JSON.stringify(search)).not.toContain(id);
      expect(search.player ?? search.subject?.slice(7)).toBe(keyOf(id));
      // Written again, it is the same address.
      expect(honeSearch(honeEntry(search))).toMatchObject(
        honeSearch(dated(visit)),
      );
    }
    for (const player of ["8", "0", "all"])
      expect(honeSearch({ page: "date", game: "g1", player }).player).toBe(
        player,
      );
  });

  it("sends only catalog positions and valid groups through sign-in", () => {
    expect(drillDestination("#catch-release/2s")).toBe(
      "/apps/player/hone?section=6&detail=2s",
    );
    expect(drillDestination("catch-release")).toBe(
      "/apps/player/hone?section=6",
    );
    for (const bad of [
      "#catch-release/1g",
      "#unknown/1s",
      "catch-release/2s?team=other",
      "catch-release/2s&section=video",
      "#https://example.org",
      "#catch-release%2F1s",
      "",
    ]) {
      expect(drillDestination(bad)).toBe("/apps/player/hone?section=library");
    }
  });

  it("opens the same setup before and after signing in across the whole library", () => {
    for (const [page, drill] of drills.entries()) {
      for (const goalie of [false, true]) {
        for (const count of [1, 2, 3]) {
          const detail = `${count}${goalie ? "g" : "s"}`;
          const hash = `${drill.id}/${detail}`;
          const choice = groupFit(drill, page, count, goalie)
            ? { page, detail }
            : { page: "library" };
          const next = new URL(drillDestination(hash), "https://app.example");
          expect(honeEntry({ section: "library" }, hash), hash).toEqual(choice);
          expect(
            honeEntry(Object.fromEntries(next.searchParams)),
            hash,
          ).toEqual(choice);
        }
      }
    }
  });

  it("opens a bookmarked setup in the library only", () => {
    const entry = { section: "library" };
    expect(honeEntry(entry, "catch-release/1s")).toEqual({
      page: 6,
      detail: "1s",
    });
    expect(honeEntry(entry, "#catch-release/2s")).toEqual({
      page: 6,
      detail: "2s",
    });
    for (const hash of [
      "",
      "unknown-drill/1s",
      "catch-release/7s",
      "catch-release?team=a",
    ]) {
      expect(honeEntry(entry, hash)).toEqual({ page: "library" });
    }
    expect(honeEntry({ section: "plan" }, "catch-release/2s")).toEqual({
      page: "plan",
    });
  });
  it("shares only the game selector for film and goalie camera and preserves it on Back", () => {
    const film = honeEntry({
      section: "video",
      game: "chosen",
      detail: "old",
      player: "someone",
      replay: "60",
    });
    const camera = honeEntry({
      section: "camera",
      game: "chosen",
      subject: "private",
      role: "skater",
    });
    expect(film).toEqual({ page: "video", game: "chosen" });
    expect(camera).toEqual({ page: "camera", game: "chosen" });
    for (const missing of [
      {},
      { game: "chosen", detail: "f".repeat(32) },
      { detail: "missing" },
    ])
      expect(honeEntry({ section: "camera", ...missing })).toEqual({
        page: "hub",
      });
    expect(honeHistory(honeHistory([film], camera), "back")).toEqual([film]);
  });
  it.each([false, true])(
    "shows all scouting levels on a direct visit before the first report with no video sources (team game: %s)",
    (hasGame) => {
      const zero = { footageMinutes: 0, downloadMinutes: 0, downloads: 0 };
      const desk: Desk = {
        guild: "server",
        data: {
          team: "team",
          guildId: "server",
          csrf: "test",
          name: "Club",
          now: 3600,
          hone: true,
          plus: true,
          practice: state,
          next: null,
          last: null,
        },
        busy: false,
        lock: vi.fn(),
        refresh: vi.fn(),
        options: {
          teamId: "team",
          month: "2026-12",
          jobs: [],
          used: zero,
          enabled: false,
          upload: false,
          livebarn: false,
          teams: [{ id: "other", name: "Other club" }],
          games: hasGame
            ? [
                {
                  id: "latest",
                  opponent: "Other club",
                  kind: "game",
                  rink: "",
                  startsAt: 0,
                  endsAt: 3600,
                },
              ]
            : [],
        },
      };
      const html = renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}>
          <Fixtures scouting desk={desk} select={vi.fn()} camera={vi.fn()} />
        </QueryClientProvider>,
      );
      expect(html).toContain("Scouting depth");
      const radios = [...html.matchAll(/<input\b[^>]*type="radio"[^>]*>/g)].map(
        ([input]) => input,
      );
      expect(radios.find((x) => x.includes('value="quick"'))).toContain(
        "checked",
      );
      for (const value of ["medium", "deep"]) {
        expect(radios.find((x) => x.includes(`value="${value}"`))).toContain(
          "disabled",
        );
      }
      expect(html).toContain("New video analysis is unavailable.");
      expect(html).toContain("No scouting yet");
      expect(html).not.toContain("Other club");
      expect(html).not.toContain("Import reports");
      expect(html).not.toContain("Choose games");
      expect(html).not.toContain("Enter a game");
      expect(html).not.toContain("Check video");
      expect(html).not.toContain('type="file"');
    },
  );
  it("opens the selected game's information for imports even when video analysis is off", () => {
    const desk = {
      guild: "server",
      data: { team: "team" },
      busy: false,
      options: {
        enabled: false,
        upload: true,
        games: [
          {
            id: "latest",
            opponent: "New club",
            kind: "game",
            rink: "Other rink",
            startsAt: 10000,
            endsAt: 13000,
          },
          {
            id: "selected",
            opponent: "Club",
            kind: "game",
            rink: "",
            startsAt: 0,
            endsAt: 3600,
          },
        ],
      },
    } as Desk;
    const render = (gameId?: string) => {
      linked.mockClear();
      return renderToStaticMarkup(
        <Fixtures
          desk={desk}
          select={vi.fn()}
          camera={vi.fn()}
          gameId={gameId}
        />,
      );
    };
    expect(render()).toContain("New club");
    const selected = render("selected");
    expect(selected).toContain("Upload goalie clip");
    expect(selected).not.toContain("Other rink");
    expect(linked).toHaveBeenCalledWith(
      expect.objectContaining({
        "aria-label": "Import reports",
        to: "/apps/gameday/$gameId",
        params: { gameId: "selected" },
        search: { guild: "server", team: "team", tab: "game" },
      }),
    );
    expect(render("removed")).toContain("Game unavailable");
    expect(linked).not.toHaveBeenCalled();
    desk.options.games = desk.options.games.map((game) => ({
      ...game,
      kind: "scrimmage",
    }));
    expect(render("selected")).not.toContain("Upload goalie clip");
    desk.options.games = desk.options.games.slice(0, 1);
    expect(render("selected")).toContain("Game unavailable");
    expect(linked).not.toHaveBeenCalled();
    desk.options.games = [];
    desk.options.enabled = true;
    const missing = render("selected");
    expect(missing).toContain("Game unavailable");
    expect(missing).not.toContain("Scouting depth");
  });

  it("keeps the reviewed date when a drill opens from a past game", () => {
    const visits = honeHistory([], { page: "review", game: "last" });
    const lesson = honeHistory(visits, { page: 1, detail: "3s" });
    expect(honeHistory(lesson, "back")).toEqual([
      { page: "review", game: "last" },
    ]);
    expect(honeHistory(visits, "hub")).toEqual([]);
  });
  it("keeps an explicit coaching setup for the selected drill only", () => {
    const start = honeEntry({ section: "prep" });
    const current = honeHistory([start], { page: 7, detail: "3g" });
    expect(current.at(-1)).toEqual({ page: 7, detail: "3g" });
    const previous = honeHistory(current, "back");
    expect(previous).toEqual([start]);
    expect(honeHistory(previous, 7).at(-1)).toEqual({ page: 7 });
  });

  it("keeps a coaching recording through practice and forgets it when another topic is selected", () => {
    const entry = honeEntry({
      section: "focus",
      game: "earlier",
      detail: "card",
    });
    expect(entry).toEqual({ page: "focus", detail: "card", game: "earlier" });
    for (const detail of ["recap", "team"])
      expect(
        honeEntry({ section: "focus", detail, game: "old-game" }),
      ).toStrictEqual({ page: "focus", detail });
    const visit = honeHistory([entry], { page: 2, detail: "2s" });
    const back = honeHistory(visit, "back");
    expect(back).toStrictEqual([entry]);
    const pick = honeHistory(back, {
      choose: "another",
      recording: "day-three",
    });
    expect(pick.at(-1)?.game).toBe("day-three");
    expect(honeHistory(pick, { choose: "team" })[0]).toStrictEqual({
      page: "focus",
      detail: "team",
    });
  });

  it("keeps the deep link on return from a drill and discards its filters at the hub", () => {
    const review = honeEntry({
      section: "players",
      player: "one",
      game: "last",
    });
    const stack = [review];
    const drill = honeHistory(stack, 0);
    expect(honeHistory(stack, 0)).toEqual(drill);
    expect(drill.at(-1)).toEqual({ page: 0 });
    const back = honeHistory(drill, "back");
    expect(honeHistory(drill, "back")).toEqual(back);
    expect(back).toEqual([
      {
        page: "date",
        game: "last",
        filters: { subject: `player-${keyOf("one")}` },
      },
    ]);
    const hub = honeHistory(back, "back");
    for (const page of ["scouting", "players", "team", "review"] as const)
      expect(honeHistory(hub, page)).toEqual([{ page }]);
    expect(stack).toEqual([review]);
    expect(drill).toHaveLength(2);
  });

  it("keeps only the selected meeting and forgets a lesson's setup after Back", () => {
    const meeting = honeEntry({
      section: "scouting",
      game: "meeting",
      player: "other",
      detail: "3g",
    });
    expect(meeting).toEqual({ page: "scouting", game: "meeting" });
    expect(honeHistory(honeHistory([meeting], "back"), "scouting")).toEqual([
      { page: "scouting" },
    ]);
    const drill = honeEntry({ section: "0", detail: "2s", game: "last" });
    expect(drill).toEqual({ page: 0, detail: "2s" });
    expect(honeHistory(honeHistory([drill], "back"), 0)).toEqual([{ page: 0 }]);
    expect(honeEntry({ section: "7.1s", game: "last" })).toEqual({
      page: "hub",
    });
  });
});

const state: PracticeState = {
  revision: 0,
  roster: [],
  self: null,
  priorities: [],
  favorites: [],
  plan: {
    people: 1,
    goalie: false,
    minutes: 20,
    basics: false,
    small: false,
    participants: [],
    drills: [6],
  },
  shared: [],
  log: [],
};

const noop = () => {};
const stage = {
  setTop: noop,
  setLit: noop,
  setQuiet: noop,
  name: noop,
  arrive: noop,
};
/** What stands on the page, without the tags between the lines. */
const words = (html: string) =>
  html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
function lesson(section: string, detail?: string) {
  const entry = honeEntry({ section, detail });
  if (typeof entry.page !== "number") throw new Error("Expected a drill");
  return renderToStaticMarkup(
    <StrictMode>
      <StageContext value={stage}>
        <Practice
          staff={false}
          start={entry.page}
          detail={entry.detail}
          state={state}
          busy={false}
          onBack={noop}
          send={async () => false}
        />
      </StageContext>
    </StrictMode>,
  );
}

describe("Animated lesson links", () => {
  it("selects the exact skater or goalie group over a conflicting saved plan", () => {
    for (const count of [1, 2, 3])
      for (const goalie of [false, true]) {
        const group = `${count}${goalie ? "g" : "s"}`;
        expect(lesson("7", group)).toContain(
          activity(7, count, goalie).players,
        );
      }
    expect(lesson("6", "2s")).toContain("t=172s");
    expect(lesson("6")).toContain("t=54s");
  });

  it("refuses invalid groups instead of quietly switching to the saved plan", () => {
    for (const detail of ["", "0s", "4g", "2", "2G", "1g", "2s.1g", "02s"])
      expect(words(lesson("6", detail))).toContain("Drill not found");
    expect(words(lesson("999", "1s"))).toContain("Drill not found");
  });
});

describe("Back from a review drill", () => {
  const self = { id: "me", name: "Wu" };
  const other = { id: "teammate", name: "Robin" };
  const recent = {
    id: "new",
    title: "Lakers",
    at: 1800000000,
    hits: 1,
    seen: 2,
    unclear: 0,
    clips: [],
  };
  const old = {
    ...recent,
    id: "old",
    title: "Fog Hawks",
    at: recent.at - 86400,
    seen: 5,
    clips: [
      {
        id: "private",
        angle: "rink" as const,
        at: 37,
        matched: true,
        score: 90,
      },
    ],
  };
  const findings = [
    {
      key: "onTime" as const,
      hits: 2,
      seen: 7,
      unclear: 0,
      games: [recent, old],
    },
  ];
  const props: ReviewProps = {
    start: "review",
    staff: false,
    game: recent.id,
    data: {
      team: "home",
      name: "Home",
      hone: true,
      plus: true,
      practice: { ...state, self, roster: [self, other] },
      now: recent.at,
      next: null,
      last: null,
      evidence: {
        personal: findings,
        players: [{ id: other.id, findings }],
        scouts: [],
        team: [],
        matchups: [],
      },
    },
    practice: vi.fn(),
    clip: vi.fn(),
    dispute: vi.fn(),
    onBack: vi.fn(),
  };
  const render = (current: ReviewProps) =>
    renderToStaticMarkup(
      <StrictMode>
        <QueryClientProvider client={new QueryClient()}>
          <StageContext value={stage}>
            <ReviewSurface {...current} />
          </StageContext>
        </QueryClientProvider>
      </StrictMode>,
    );

  it("restores the picker's new date over the entry date for this visit only", () => {
    const visit = honeHistory([], { page: "review", game: recent.id });
    const page = returnPage({ name: "review", game: old.id });
    const current = { page, top: 320, focus: 5 };
    const drill = honeHistory(visit, {
      page: 7,
      detail: "3g",
      fromReview: { scope: reviewScope(props), history: [], current },
    });
    expect(drill.at(-1)).toEqual({ page: 7, detail: "3g" });
    const back = honeHistory(drill, "back");
    const resume = back.at(-1)?.resume;
    expect(resume?.current).toEqual(current);
    expect(render({ ...props, resume })).toContain("1 of 5");
    expect(render(props)).toContain("1 of 2");
    expect(visit[0]?.resume).toBeUndefined();
    expect(honeHistory(honeHistory(back, "back"), "review")).toEqual([
      { page: "review" },
    ]);
    expect(returnPage({ name: "review" })).toEqual({
      name: "review",
    });
  });

  it("resolves a nested player and date against the current evidence only", () => {
    const staff = { ...props, staff: true, start: "players" as const };
    const page = returnPage({ name: "review", player: other.id, game: old.id });
    const resume: ReviewReturn = {
      scope: reviewScope(staff),
      history: [{ page: { name: "team" }, top: 50 }],
      current: { page, top: 90 },
    };
    const html = render({ ...staff, resume });
    expect(html).toContain("Reviews");
    expect(html).toContain(other.name);
    expect(html).toContain("1 of 5");
    expect(html).not.toContain(self.name);
    const withdrawn = render({
      ...staff,
      resume,
      data: { ...staff.data, evidence: undefined },
    });
    expect(withdrawn.replace(/<[^>]+>/g, " ")).toMatch(/Film\s+not found/);
    expect(withdrawn).not.toMatch(/Robin|Wu|1 of 5/);
  });

  it("keeps the staff player and film history without replaying the watch request", () => {
    const staff = { ...props, staff: true };
    const player = { name: "review" as const, player: other.id, game: old.id };
    const page = returnPage({
      name: "film",
      subject: { kind: "player", id: other.id },
      key: "onTime",
      game: old.id,
      watch: "private",
    });
    const fromReview: ReviewReturn = {
      scope: reviewScope(staff),
      history: [
        { page: { name: "team", game: recent.id }, top: 24 },
        { page: { name: "team" }, top: 50 },
        { page: returnPage(player), top: 90, focus: 3 },
      ],
      current: { page, top: 112 },
    };
    const stack = honeHistory(
      [honeEntry({ section: "review", game: recent.id })],
      { page: 0, detail: "2s", fromReview },
    );
    const resume = honeHistory(stack, "back").at(-1)?.resume;
    expect(resume?.history.at(-1)).toEqual({ page: player, top: 90, focus: 3 });
    expect(resume?.current.page).not.toHaveProperty("watch");
    const html = render({ ...staff, resume });
    expect(html).toContain(">Reviews<");
    expect(html).toContain(other.name);
    expect(html).not.toMatch(/aria-expanded="true"|Loading clip|<video/);
    expect(staff.clip).not.toHaveBeenCalled();
    for (const changed of [
      props,
      { ...staff, game: old.id },
      { ...staff, data: { ...staff.data, team: "away" } },
      {
        ...staff,
        data: { ...staff.data, practice: { ...state, self: other } },
      },
      { ...staff, data: { ...staff.data, plus: false } },
    ])
      expect(render({ ...changed, resume })).not.toMatch(
        /Teaching example|Robin/,
      );
  });
});

it("opens the exact ice session or jersey clip while keeping viewer identity separate", async () => {
  const { iceSelection } = await import("./replay");
  const sessionId = "c".repeat(32);
  const chosen: Visit = { page: "ice", detail: sessionId };
  const link: Visit = {
    page: "replays",
    game: "game-one",
    detail: "0.4",
    playerView: true,
    at: 0,
  };
  expect(honeEntry(honeSearch(chosen))).toEqual(chosen);
  expect(honeEntry(honeSearch(link))).toEqual(link);
  expect(honeHistory([chosen], link)).toEqual([chosen, link]);
  const game = {
    id: "game-one",
    game: "one",
    opponent: "Drop-in",
    seconds: 1800,
    startsAt: 1,
    sessionId,
    myNumber: 0,
    myColor: 14,
  };
  expect(iceSelection(game, link.detail)).toEqual({
    wearer: { number: 0, color: 14 },
    selected: 400,
  });
  expect(
    iceSelection({ ...game, sessionId: undefined }, "0.4"),
  ).toBeUndefined();
  for (const bad of [
    "0",
    "0.0",
    "0.17",
    "00.14",
    "100.13",
    "-1.8",
    "0.1.2",
    "0x10.5",
  ]) {
    expect(iceSelection(game, bad)?.selected).toBeUndefined();
  }
});

/** Every row of the plan for Hone+ in fewer places. An address is read the
 * same in Stride and Rally, with and without Hone+: which of the two, and
 * which plan, is asked by the page, not here. `later` is where the row leads
 * once that place is live; a release changes its rows' `now` and `later`. */
describe("every old Hone address", () => {
  const opponent = JSON.stringify(["sharks"]);
  const key = "a".repeat(16);
  const session = "b".repeat(32);
  const rows: [address: string, now: Visit, later: string][] = [
    ["", { page: "hub" }, "Overview"],
    ["section=hub", { page: "hub" }, "Overview"],
    [
      "section=findings&detail=skater",
      { page: "findings", detail: "skater" },
      "Reviews, same subject, habit and date; role kept",
    ],
    [
      "section=findings&subject=team&game=g1&topic=touch&role=goalie",
      {
        page: "date",
        role: "goalie",
        game: "g1",
        detail: "touch",
        filters: { subject: "team" },
      },
      "Reviews, same subject, habit and date; role kept",
    ],
    [
      "section=goalies&detail=findings",
      { page: "goalies", detail: "findings" },
      "Reviews, goalie",
    ],
    [
      "section=review&game=g1&role=skater&move=wide",
      { page: "date", role: "skater", game: "g1", move: "wide" },
      "Reviews, same subject and date; Rally: Team or Players side",
    ],
    [
      `section=review&spacing=${key}`,
      {
        page: "review",
        game: undefined,
        player: undefined,
        filters: { spacing: key },
      },
      "Reviews, same subject and date",
    ],
    [
      "section=players&player=p1&game=g1",
      {
        page: "date",
        game: "g1",
        filters: { subject: `player-${keyOf("p1")}` },
      },
      "Reviews, same player and date; Rally: Players side",
    ],
    [
      `section=team&game=g1&detail=touch&teamNote=${key}`,
      {
        page: "date",
        game: "g1",
        filters: { subject: "team", teamNote: key },
        detail: "touch",
      },
      "Reviews, same habit and date; Rally: Team side",
    ],
    [
      "section=coaching&detail=touch&subject=personal&topic=touch",
      {
        page: "coaching",
        detail: "touch",
        filters: { subject: "personal", game: undefined, topic: "touch" },
      },
      "Reviews, What to do, same habit",
    ],
    [
      "section=watch&detail=skater",
      { page: "watch", detail: "skater" },
      "Reviews, that habit's clips",
    ],
    [
      "section=watch&detail=touch&subject=team&game=g1",
      {
        page: "date",
        game: "g1",
        detail: "touch",
        filters: { subject: "team" },
      },
      "Reviews, that date's clips of the habit",
    ],
    [
      "section=film&subject=personal&detail=touch&game=g1",
      {
        page: "date",
        game: "g1",
        detail: "touch",
        filters: { subject: "personal" },
      },
      "The date with that clip on top",
    ],
    [
      "section=example&game=c1&detail=touch",
      { page: "example", game: "c1", detail: "touch" },
      "The clip by itself",
    ],
    [
      "section=scrimmages&game=2026-12-05&detail=7.1&lesson=l1",
      {
        page: "date",
        game: "scrimmage-2026-12-05",
        player: "7",
        lesson: "l1",
      },
      "That date, sweater and resource kept",
    ],
    [
      "section=scrimmages",
      { page: "scrimmages", game: undefined, detail: undefined },
      "Reviews, film list, chip Scrimmages",
    ],
    [
      "section=scrimmages&game=2026-12-05&replay=37",
      { page: "scrimmages", game: "2026-12-05", detail: undefined, at: 37 },
      "The replay room",
    ],
    [
      "section=replays&game=g1&replay=0",
      { page: "replays", game: "g1", detail: undefined, at: 0 },
      "The replay room",
    ],
    [
      "section=replays&game=g1&replay=49.25&perspective=player&detail=7.1",
      {
        page: "replays",
        game: "g1",
        detail: "7.1",
        playerView: true,
        at: 49.25,
      },
      "The replay room",
    ],
    [
      "section=replays&game=g1&role=skater",
      { page: "replays", role: "skater", game: "g1", detail: undefined },
      "The replay room",
    ],
    [
      "section=replays",
      { page: "replays", game: undefined, detail: undefined },
      "Reviews, film list, chip Games",
    ],
    [
      "section=prep",
      { page: "prep" },
      "Rally: Scouting, Brief of the next opponent; Stride: Game prep",
    ],
    [
      "section=prep&phase=before",
      { page: "prep", phase: 0 },
      "Rally: Scouting, Brief of the next opponent; Stride: Game prep",
    ],
    [
      "section=prep&phase=bench",
      { page: "prep", phase: 1 },
      "Rally: Bench cues over Scouting; Stride: Game prep",
    ],
    [
      "section=prep&phase=after",
      { page: "prep", phase: 2 },
      "Rally: Reviews, Team, the last game; Stride: Game prep",
    ],
    [
      `section=scouting&detail=${encodeURIComponent(opponent)}`,
      { page: "scouting", detail: `${keyOf(opponent)}.habits` },
      "Scouting, Habits of that opponent",
    ],
    [
      `section=scouting&detail=${key}`,
      { page: "scouting", game: undefined, detail: key },
      "Scouting, Brief of that opponent",
    ],
    [
      `section=scouting&detail=${key}.touch&game=g1`,
      { page: "scouting", game: "g1", detail: `${key}.touch` },
      "Scouting, Habits of that opponent",
    ],
    [
      `section=scouting&detail=${key}.habits`,
      { page: "scouting", game: undefined, detail: `${key}.habits` },
      "Scouting, Habits of that opponent",
    ],
    [
      `section=matchups&detail=${key}&game=g1`,
      { page: "matchups", game: "g1", detail: key },
      "Scouting, Lines",
    ],
    [
      "section=goalies",
      { page: "goalies", detail: undefined },
      "OnIce Training, chip Goalie",
    ],
    ["section=library", { page: "library" }, "OnIce Training, Drills"],
    [
      "section=library&detail=goalie",
      { page: "library", detail: "goalie" },
      "OnIce Training, Drills",
    ],
    [
      "section=library#catch-release/2s",
      { page: 6, detail: "2s" },
      "As today: the drill",
    ],
    ["section=basics", { page: "basics" }, "OnIce Training, Drills"],
    [
      "section=path",
      { page: "path", detail: undefined },
      "OnIce Training, Skills",
    ],
    [
      "section=path&detail=edges",
      { page: "path", detail: "edges" },
      "As today: the skill's page",
    ],
    [
      "section=development",
      { page: "development" },
      "OnIce Training, Skill plan",
    ],
    ["section=log", { page: "log" }, "OnIce Training, Log"],
    ["section=plan", { page: "plan" }, "OnIce Training, My plan open"],
    [
      "section=plan&role=goalie",
      { page: "plan", role: "goalie" },
      "OnIce Training, My plan open",
    ],
    ["section=shared", { page: "shared" }, "OnIce Training, Shared plans open"],
    [
      "section=focus&detail=drill&game=g1",
      { page: "focus", detail: "drill", game: "g1" },
      "As today",
    ],
    [
      `section=ice&detail=${session}`,
      { page: "ice", detail: session },
      "As today",
    ],
    [
      `section=camera&detail=${session}`,
      { page: "camera", detail: session },
      "As today",
    ],
    ["section=camera&game=g1", { page: "camera", game: "g1" }, "As today"],
    ["section=video&game=g1", { page: "video", game: "g1" }, "As today"],
    [
      "section=video&detail=scouting",
      { page: "video", detail: "scouting" },
      "As today",
    ],
    ["section=privacy", { page: "privacy" }, "As today"],
    [
      "section=sessions&detail=0",
      { page: "sessions", detail: "0" },
      "As today",
    ],
    [
      "section=onice&detail=skills",
      { page: "onice", detail: "skills" },
      "As today",
    ],
    [
      "section=away&detail=exercises&role=goalie",
      { page: "away", detail: "exercises", role: "goalie" },
      "As today",
    ],
    ["section=6&detail=2s", { page: 6, detail: "2s" }, "As today"],
    ["section=constructor", { page: "hub" }, "Overview"],
  ];

  it.each(rows)("reads %s", (address, now) => {
    const url = new URL(`https://sharpen.example/?${address}`);
    expect(
      honeEntry(Object.fromEntries(url.searchParams), url.hash),
    ).toStrictEqual(now);
  });
});

it("keeps the numbers, the follow-up and the dates through a reload", () => {
  const filters = { subject: "team", topic: "support" };
  for (const visit of [
    opened("numbers", { page: "team", detail: "support" }),
    opened("numbers", { page: "findings", filters }),
    opened("follow-up", { page: "coaching", filters }),
    opened("dates", { page: "findings", filters }),
  ])
    for (const staff of [false, true]) {
      const again = honeEntry(honeSearch(visit));
      expect(again.inside).toBe(visit.inside);
      expect(inReviews(again, staff).page).toBe(visit.page);
    }
  // An address of old has no mark and leads on.
  const old = honeEntry({ section: "coaching", view: "anything" });
  expect(inReviews(old, false).page).toBe("reviews");
});
