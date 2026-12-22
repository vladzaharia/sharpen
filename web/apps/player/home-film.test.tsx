import { focusManager } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scrimmageFixture } from "../../../test/scrimmage-fixture";
import type { Search } from "../../router";
import { playerPaths } from "../../routes";
import { type HubData, honeEntry } from "../hone/data";
import { StrideFrame } from "./app";
import { HomePage } from "./home";
import Practice from "./home-practice";

const { query, links } = vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
  return { query: vi.fn(), links: [] as Search[] };
});
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQuery: query,
}));
vi.mock("../../workspace", async (original) => ({
  ...(await original<typeof import("../../workspace")>()),
  useWorkspace: () => ({ guild: "server", enabledModules: ["team"] }),
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useRouterState: () => "/apps/player",
  useRouter: () => ({ options: { stringifySearch: () => "" } }),
  Outlet: () => <HomePage />,
  useParams: () => ({}),
  useSearch: () => ({ team: "other", detail: "7", player: "old", replay: "0" }),
  Link: (props: { to: string; search: Search; children: ReactNode }) => {
    if (props.to === playerPaths.hone) links.push(props.search);
    return props.children;
  },
}));
vi.mock("../frame", async (original) => ({
  ...(await original<typeof import("../frame")>()),
  AppFrame: ({ children }: { children: ReactNode }) => children,
  OldPage: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../offline/fill", async (original) => ({
  ...(await original<typeof import("../../offline/fill")>()),
  useFill: () => {},
}));
vi.mock("./player.css?url", () => ({ default: "/player.css" }));
vi.mock("../hone/styles", () => ({ HoneStyles: () => null }));
vi.mock("./claims", () => ({ PlayerTeams: () => null, Claims: () => null }));
vi.mock("./matchup", () => ({
  Matchup: () => null,
  MatchContent: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("./shared", async (original) => ({
  ...(await original<typeof import("./shared")>()),
  StreamRow: () => "Upcoming",
  LastGameRow: () => "Last game",
  SubReply: () => "Sub request",
}));

const team = { id: "ours", name: "Team", hone: "plus" };
const other = { ...team, id: "other" };
const date = "2030-01-13";
const latest = { ...scrimmageFixture(date), myNumber: 0 };
const earlier = { ...scrimmageFixture("2030-01-06"), myNumber: 8 };
const game = {
  id: "game",
  teamId: "other",
  teamName: "Team",
  opponent: "Visitors",
  startsAt: latest.startsAt,
  timeZone: "America/Los_Angeles",
  state: "final",
  duties: [],
};
const current = { isSuccess: true, isFetchedAfterMount: true };

function home({
  page = {},
  identity = {},
  film = {},
  status = {},
}: {
  page?: object;
  identity?: object;
  film?: object;
  status?: object;
} = {}) {
  const reads: string[][] = [];
  links.length = 0;
  query.mockImplementation(({ queryKey: key, enabled }) => {
    if (enabled === false) return {};
    if (key[3] === "home")
      return {
        ...current,
        data: {
          guildId: "server",
          teams: [team],
          stream: [],
          sharpening: [],
          ...page,
        },
      };
    if (key[3] === "me")
      return {
        ...current,
        data: {
          guildId: "server",
          registered: true,
          personId: "self",
          teams: [team],
          numeral: "8",
          positions: [],
          registration: { memberships: [team] },
          accessAsks: [],
          leagueSuggestions: [],
          ...identity,
        },
      };
    reads.push(key);
    return {
      ...current,
      data: {
        guildId: "server",
        team: team.id,
        hone: true,
        plus: true,
        scrimmages: { sessions: [latest, earlier] },
        ...film,
      },
      ...status,
    };
  });
  const html = renderToStaticMarkup(<StrideFrame />);
  return { html, reads };
}

describe("Stride Home scrimmage report", () => {
  afterEach(() => focusManager.setFocused(undefined));

  it.each([
    [{}, "View calendar"],
    [{ lastGame: game }, "Last game"],
    [{ stream: [{ kind: "game", game, actBy: null }] }, "Upcoming"],
  ] as const)("opens one dated report alongside %s", (page, label) => {
    const { html, reads } = home({ page });
    expect(html).toContain(label);
    if (label === "View calendar") expect(html).toContain("Open my profile");
    expect(html).toContain("Jan 13 · #0");
    expect(html).toContain("3:27");
    expect(html).toContain("1:59");
    expect(html).toContain("Avg shift");
    expect(html).toContain("Watch replay");
    expect(reads).toEqual([["workshop", "server", "player", "hone", "ours"]]);
    expect(links).toEqual([
      { guild: "server", team: team.id, section: "scrimmages", game: date },
      {
        guild: "server",
        team: team.id,
        section: "scrimmages",
        game: date,
        replay: "0",
      },
    ]);
    expect(honeEntry(links[0] ?? {})).toStrictEqual({
      page: "scrimmages",
      game: date,
      detail: undefined,
    });
  });

  it("includes only a known sweater on the selected recording", () => {
    const { html } = home({
      film: {
        scrimmages: {
          sessions: [
            { ...latest, myColor: 14 },
            { ...earlier, myColor: 11 },
          ],
        },
      },
    });
    expect(html).toContain("#0 · Light blue");
    expect(html).toContain("3:27");
    expect(html).not.toContain("Purple");
  });

  it("uses neither the profile numeral nor an older date to personalize a team report", () => {
    const { html } = home({
      page: { teams: [other, team] },
      identity: { teams: [{ ...other, hone: "training" }, team] },
      film: { scrimmages: { sessions: [scrimmageFixture(date), earlier] } },
    });
    expect(html).toContain("Jan 13 · Practice ice");
    expect(html).not.toContain("Ice time");
    expect(html).not.toContain("My review");
    expect(links.map((link) => link.game)).toEqual([date, date]);
  });

  it.each([
    { identity: { registered: false } },
    { identity: { personId: null } },
    { identity: { guildId: "elsewhere" } },
    { identity: { teams: [] } },
    { identity: { teams: [{ ...team, hone: undefined }] } },
    { page: { teams: [other] } },
    { page: { teams: [team, other] }, identity: { teams: [team, other] } },
    { page: { hero: { stage: "final", game, announcements: [] } } },
    { page: { stream: [{ kind: "ask", ask: { game } }] } },
  ])("does not mount a film read for %j", (input) => {
    expect(home(input).reads).toEqual([]);
    expect(links).toEqual([]);
  });

  it("links only to training without a private read for a training-only team", () => {
    const { html, reads } = home({
      identity: { teams: [{ ...team, hone: "training" }] },
    });
    expect(reads).toEqual([]);
    expect(html).toContain("Goalie training");
    expect(links.map(({ team, section }) => [team, section])).toEqual([
      [team.id, "onice"],
      [team.id, "goalies"],
    ]);
  });

  it("honors the coaching view on Home for players who also play in net", () => {
    const identity = { kind: "goalie" };
    const film = (position: string) => ({
      practice: {
        position,
        usual: "goalie",
        self: { id: "self" },
        priorities: [],
      },
    });
    expect(home({ identity, film: film("skater") }).html).toContain(
      "Latest scrimmage",
    );
    expect(
      home({ identity: { kind: "skater" }, film: film("goalie") }).html,
    ).not.toContain("Latest scrimmage");
  });

  it("uses this team's usual position before the profile default on Home", () => {
    const render = (kind: string, usual: string) =>
      home({
        identity: { kind },
        film: { practice: { usual, self: { id: "self" }, priorities: [] } },
      }).html;
    expect(render("goalie", "skater")).toContain("Latest scrimmage");
    expect(render("skater", "goalie")).not.toContain("Latest scrimmage");
  });

  it("offers a personal review only for the matching date, player and jersey", () => {
    const game = `scrimmage-${date}`;
    const recap = {
      gameId: game,
      personId: "self",
      number: 0,
      role: "skater",
      startsAt: latest.startsAt,
    };
    for (const patch of [
      { personId: "not-me" },
      { number: 8 },
      { startsAt: earlier.startsAt },
      {},
    ]) {
      const { html } = home({
        film: {
          practice: { self: { id: "self" } },
          reviews: [{ ...recap, ...patch }],
        },
      });
      if (Object.keys(patch).length) {
        expect(html).not.toContain("My review");
        expect(links.some((link) => link.section === "findings")).toBe(false);
      } else {
        expect(html).toContain("My review");
        expect(links).toContainEqual({
          guild: "server",
          team: team.id,
          section: "findings",
          game,
        });
      }
    }
  });

  it("previews the actual drill setup, with goalie routes and saved plans taking precedence", () => {
    const data: HubData = {
      csrf: "test",
      guildId: "server",
      team: team.id,
      name: team.name,
      hone: true,
      plus: true,
      now: latest.startsAt,
      next: null,
      last: null,
      practice: {
        plan: null,
        self: { id: "self", name: "Kim", number: "0" },
        revision: 0,
        log: [],
        roster: [],
        shared: [],
        favorites: [],
        priorities: [],
      },
    };
    const render = (goalie: boolean) => {
      links.length = 0;
      return renderToStaticMarkup(<Practice data={data} goalie={goalie} />);
    };
    expect(render(false)).toContain("OnIce Training");
    expect(links.map((l) => l.section)).toEqual(["16", "onice", "away"]);
    expect(render(true)).toContain("Find center from either post");
    expect(links.map((l) => [l.section, l.detail])).toEqual([
      ["52", "1g"],
      ["onice", undefined],
      ["away", undefined],
    ]);
    data.practice.goals = { goalie: "g-depth" };
    expect(render(true)).toContain("OnIce Training");
    expect(render(true)).not.toContain("Goalie training");
    expect(links[0]).toMatchObject({ section: "53", detail: "1g" });
    data.practice.plan = {
      people: 1,
      minutes: 24,
      goalie: false,
      drills: [0, 14],
      basics: false,
      small: false,
      participants: [],
    };
    expect(render(true)).toContain("My plan");
    expect(links[0]).toMatchObject({ section: "0", detail: "1s" });
    expect(links[1]?.section).toBe("plan");
  });

  it("filters former teams, already featured games and empty lines out of Home", () => {
    const line = {
      games: 0,
      goalieGames: 2,
      goals: 0,
      assists: 0,
      points: 0,
      saves: 22,
      shotsAgainst: 25,
      goalsAgainst: 3,
      savePct: ".880",
      shutouts: 1,
    };
    const identity = {
      kind: "goalie",
      teams: [team, other],
      stats: [
        { teamId: team.id, line },
        { teamId: other.id, line: { ...line, goalieGames: 19 } },
      ],
      lastGames: [
        { gameId: "old", teamId: other.id, opponent: "Outside" },
        { gameId: "previous", teamId: team.id, opponent: "Already shown" },
      ],
    };
    const { html } = home({
      identity,
      page: { lastGame: { ...game, id: "previous", teamId: team.id } },
    });
    expect(html).toContain("Games in goal");
    expect(html).toContain(".880");
    expect(html).not.toMatch(/Outside|Already shown|Recent games/);
    expect(
      home({
        identity: {
          stats: [{ teamId: team.id, line: { ...line, goalieGames: 0 } }],
        },
      }).html,
    ).not.toContain("My stats");
  });

  it("does not mount a film read in a hidden tab", () => {
    focusManager.setFocused(false);
    expect(home().reads).toEqual([]);
    expect(links).toEqual([]);
  });

  it("keeps calendar and profile available while rechecking cached film", () => {
    const { html } = home({
      status: { isFetchedAfterMount: false, isFetching: true },
    });
    expect(html).toContain("View calendar");
    expect(html).toContain("Open my profile");
    expect(html).toContain("Loading");
    expect(html).not.toContain("Latest scrimmage");
    expect(links).toEqual([]);
  });

  it.each([
    { status: { isFetchedAfterMount: false } },
    { status: { error: new Error("unavailable") } },
    { film: { team: other.id } },
    { film: { practice: { self: { id: "other" } } } },
    { film: { guildId: "elsewhere" } },
    { film: { hone: false } },
    { film: { plus: false } },
    { film: { scrimmages: undefined } },
    { film: { scrimmages: { sessions: [] } } },
  ])("keeps the ordinary Home actions alone for %j", (input) => {
    const { html } = home(input);
    expect(html).toContain("View calendar");
    expect(html).toContain("Open my profile");
    expect(html).not.toContain("Scrimmage");
    expect(links).toEqual([]);
  });
});
