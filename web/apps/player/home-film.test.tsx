import { focusManager } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scrimmageFixture } from "../../../test/scrimmage-fixture";
import type { Search } from "../../router";
import { playerPaths } from "../../routes";
import { honeEntry } from "../hone/data";
import { HomePage } from "./home";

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
  useParams: () => ({}),
  useSearch: () => ({ team: "other", detail: "7", player: "old", replay: "0" }),
  Link: (props: { to: string; search: Search; children: ReactNode }) => {
    if (props.to === playerPaths.hone) links.push(props.search);
    return props.children;
  },
}));
vi.mock("../shell", async (original) => ({
  ...(await original<typeof import("../shell")>()),
  AppShell: ({ children }: { children: ReactNode }) => children,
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
const game = { id: "game", teamId: "other", state: "final", duties: [] };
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
  const html = renderToStaticMarkup(<HomePage />);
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
    expect(html).toContain("Scrimmage · Jan 13 · #0 · 3:27 on ice");
    expect(reads).toEqual([["workshop", "server", "player", "hone", "ours"]]);
    expect(links).toEqual([
      { guild: "server", team: team.id, section: "scrimmages", game: date },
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
    expect(html).toContain("#0 · Light blue · 3:27 on ice");
    expect(html).not.toContain("Purple");
  });

  it("uses neither the profile numeral nor an older date to personalize a team report", () => {
    const { html } = home({
      page: { teams: [other, team] },
      identity: { teams: [{ ...other, hone: "training" }, team] },
      film: { scrimmages: { sessions: [scrimmageFixture(date), earlier] } },
    });
    expect(html).toContain("Scrimmage · Jan 13</span>");
    expect(html).not.toContain("on ice");
    expect(links).toHaveLength(1);
  });

  it.each([
    { identity: { registered: false } },
    { identity: { personId: null } },
    { identity: { guildId: "elsewhere" } },
    { identity: { teams: [] } },
    { identity: { teams: [{ ...team, hone: undefined }] } },
    { identity: { teams: [{ ...team, hone: "training" }] } },
    { page: { teams: [other] } },
    { page: { teams: [team, other] }, identity: { teams: [team, other] } },
    { page: { hero: { stage: "final", game, announcements: [] } } },
    { page: { stream: [{ kind: "ask", ask: { game } }] } },
  ])("does not mount a film read for %j", (input) => {
    expect(home(input).reads).toEqual([]);
    expect(links).toEqual([]);
  });

  it("does not mount a film read in a hidden tab", () => {
    focusManager.setFocused(false);
    expect(home().reads).toEqual([]);
    expect(links).toEqual([]);
  });

  it.each([
    { status: { isFetchedAfterMount: false } },
    { status: { error: new Error("unavailable") } },
    { film: { team: other.id } },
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
