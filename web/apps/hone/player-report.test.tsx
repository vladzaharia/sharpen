import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { keyOf } from "../../../src/team/coaching/report-key";
import {
  type Finding,
  type Metric,
  topics,
} from "../../../src/team/coaching/topics";
import type { Recap } from "../../../src/team/coaching/view";
import type { GamedayPlayer } from "../../../src/team/gameday-home";
import { type Frame, FrameContext } from "../../shell/frame";
import { type Stage, StageContext } from "../../shell/stage";
import { usePageDetail } from "../../use-page-search";
import type { Today } from "../gameday/ops";
import Player from "../gameday/views/player";
import Players from "../gameday/views/players";
import { type HubData, honeEntry } from "./data";

const { query, queues, linked, online } = vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
  return { query: vi.fn(), queues: vi.fn(), linked: vi.fn(), online: vi.fn() };
});
vi.mock("../../ui", async (load) => ({
  ...(await load<typeof import("../../ui")>()),
  Sheet: ({ children }: { children: ReactNode }) => <aside>{children}</aside>,
}));
vi.mock("../../shell/side", async (load) => ({
  ...(await load<typeof import("../../shell/side")>()),
  Task: ({ children }: { children: ReactNode }) => <aside>{children}</aside>,
}));
vi.mock("../../shell/area", async (load) => ({
  ...(await load<typeof import("../../shell/area")>()),
  useSide: () => ({ name: "", rest: "", open: vi.fn(), close: vi.fn() }),
  SideArea: () => null,
  SideLink: ({ children }: { children: ReactNode }) => children,
}));
// A test build has no stylesheet addresses.
vi.mock("../../shell/styles", () => ({ Styles: () => null }));
vi.mock("../gameday/gameday", () => ({ useOnline: online }));
vi.mock("../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../offline/signal")>()),
  useSignal: () => ({ on: online() !== false }),
}));
vi.mock("../gameday/queues", () => ({ useRallyQueues: queues }));
// The rest of the player's page reads for itself and has its own tests.
vi.mock("../gameday/phone", () => ({ PhoneRow: () => "Contact" }));
vi.mock("../gameday/duties", () => ({ ReliabilityRows: () => null }));
vi.mock("../gameday/player-discipline", () => ({
  PlayerDiscipline: () => null,
}));
vi.mock("../join-requests", () => ({ useJoinAsks: () => ({ waiting: 0 }) }));
vi.mock("../gameday/alternate", () => ({ AlternateSwitch: () => null }));
vi.mock("../gameday/add-player", () => ({ AddPlayer: () => "Adding" }));
vi.mock("../join-requests", async (load) => ({
  ...(await load<typeof import("../join-requests")>()),
  useJoinAsks: () => ({ rows: [], waiting: 0, loading: false }),
}));
vi.mock("../../use-page-search", () => ({ usePageDetail: vi.fn() }));
vi.mock("@tanstack/react-query", async (load) => ({
  ...(await load<typeof import("@tanstack/react-query")>()),
  useQuery: query,
}));
vi.mock("../../workspace", async (load) => ({
  ...(await load<typeof import("../../workspace")>()),
  useWorkspace: () => ({ guild: "server" }),
}));
vi.mock("@tanstack/react-router", async (load) => ({
  ...(await load<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
  useLocation: () => ({
    pathname: "/apps/gameday/team/players",
    searchStr: "?player=old",
  }),
  useSearch: () => ({
    player: "old",
    game: "old",
    detail: "old",
    replay: "19",
  }),
  Link: ({
    to,
    params,
    search,
    children,
  }: {
    to: string;
    params?: { view?: string };
    search: object;
    children: ReactNode;
  }) => {
    // The page links to the season and to teammates too; only the way into Hone is counted.
    if (params?.view === "hone") linked(to, params, search);
    return children;
  },
}));

const target = { id: "selected", name: "Hollander", number: "0" };
const other = { ...target, id: "other" };
const at = Date.UTC(2030, 0, 7, 2) / 1000;
function read(key: Metric = "touch"): Finding {
  return {
    key,
    hits: 3,
    seen: 7,
    unclear: 4,
    games: [
      {
        id: "older",
        at: at - 86400,
        title: "Ravens",
        hits: 2,
        seen: 4,
        unclear: 3,
        clips: [],
      },
      {
        id: "latest",
        at,
        title: "Lakers",
        hits: 1,
        seen: 3,
        unclear: 1,
        clips: [],
      },
    ],
  };
}

function recap(role: Recap["role"]): Recap {
  return {
    personId: target.id,
    name: target.name,
    number: 0,
    role,
    title: "Lakers",
    gameId: "latest",
    startsAt: at,
    seconds: 380,
    shifts: 5,
    longest: 89,
    goalsFor: 0,
    goalsAgainst: 0,
    url: "",
    partners: [],
    drill: 1,
    official: null,
    focus: "Private focus",
    plan: {
      after: "Pause at release.",
      before: "Private choice",
      strength: "",
      during: "",
      drill: "",
      measure: "",
    },
  };
}

function fixture(rank: "captain" | "alternate" = "captain") {
  const self = { id: rank, name: "Dolo", number: "3" };
  const viewer = { discordId: "account", personId: self.id };
  const team: Today["teams"][number] = {
    id: "club",
    name: "Club",
    logo: null,
    hone: "plus",
  };
  const today: Today = {
    guildId: "server",
    viewer,
    teams: [team],
    timeZone: "America/Los_Angeles",
    games: [],
    calledOff: [],
    date: "2030-01-08",
    canPlanTrips: true,
    csrf: "",
  };
  const session = {
    team: team.id,
    viewer: { ...viewer },
    privateUnavailable: false,
  };
  queues.mockReturnValue(session);
  online.mockReturnValue(true);
  const players: GamedayPlayer[] = [self, target, other].map((p) => ({
    personId: p.id,
    name: p.name,
    number: p.number,
    rank: p === self ? rank : "player",
    positions: ["C"],
    hasContact: true,
    suspended: false,
    removable: false,
    known: { discord: null, league: null, missing: null },
  }));
  const roster = {
    viewer: { ...viewer },
    guildId: today.guildId,
    team: { ...team },
    count: players.length,
    groups: [{ kind: "skater", position: "C", players }],
  };
  const evidence: NonNullable<HubData["evidence"]> = {
    players: [
      { id: other.id, findings: [read("reset")] },
      { id: target.id, findings: [read()] },
    ],
    personal: [read("change")],
    team: [read("support")],
    scouts: [],
    matchups: [],
  };
  const data: HubData = {
    guildId: today.guildId,
    team: team.id,
    name: team.name,
    csrf: "",
    now: at + 3600,
    hone: true,
    plus: true,
    last: null,
    next: null,
    evidence,
    practice: {
      self,
      roster: [self, other, target],
      revision: 1,
      favorites: [],
      plan: null,
      priorities: [],
      shared: [],
      log: [
        {
          id: "Private log",
          at,
          drills: [0],
          minutes: 5,
          people: 1,
          goalie: false,
        },
      ],
    },
  };
  const list = { data: roster, isFetching: false, isPaused: false };
  const film = { data, isFetchedAfterMount: true, error: null as Error | null };
  const access = vi.fn();
  query.mockImplementation(({ queryKey }: { queryKey: string[] }) => {
    if (queryKey.includes("players")) return list;
    if (queryKey.includes("hone")) {
      access(queryKey);
      return film;
    }
    if (queryKey.at(-1) === "gameday-today") return { data: today };
    return {};
  });
  function render(id: string | null = target.id, adding = false) {
    access.mockClear();
    linked.mockClear();
    // A player's card stands beside the list and reads for itself.
    vi.mocked(usePageDetail).mockImplementation(() => ({
      value: adding ? "add" : undefined,
      open: vi.fn(),
      close: vi.fn(),
      back: vi.fn(),
    }));
    // The player page stands in the shell: no third pane, and a field nothing reads here.
    return renderToStaticMarkup(
      <FrameContext.Provider value={{ pane: null } as Frame}>
        <StageContext.Provider value={{ setTop: vi.fn() } as unknown as Stage}>
          {id ? (
            <Player guild="server" team={team} rest={id} onClose={vi.fn()} />
          ) : (
            <Players guild="server" team={team} today={today} />
          )}
        </StageContext.Provider>
      </FrameContext.Provider>,
    );
  }
  return {
    render,
    access,
    data,
    evidence,
    film,
    list,
    roster,
    session,
    team,
    today,
    players,
  };
}

describe("Rally player sheet", () => {
  it.each(["captain", "alternate"] as const)(
    "opens one dated report with the %s grant",
    (rank) => {
      const { render, access } = fixture(rank);
      const html = render();
      expect(access.mock.calls).toEqual([
        [["workshop", "server", "gameday", "hone", "club"]],
      ]);
      expect(html).toContain("Contact");
      expect(html).toContain("Sun Jan 6, Lakers");
      expect(html).toContain(topics.touch.action);
      expect(html).toContain(
        "Wall receptions, <strong>1 of 3</strong> wall passes",
      );
      expect(html).not.toContain("unclear");
      expect(html).not.toMatch(/Ravens|3 of 7|Private|rating|standings/i);
      expect(linked).toHaveBeenCalledTimes(1);
      expect(linked).toHaveBeenCalledWith(
        "/apps/gameday/team/$view",
        { view: "hone" },
        {
          guild: "server",
          team: "club",
          section: "players",
          // An address says a player by a key, never by the id.
          player: keyOf(target.id),
          game: "latest",
        },
      );
      expect(honeEntry(linked.mock.calls[0]?.[2])).toEqual({
        page: "date",
        game: "latest",
        filters: { subject: expect.stringMatching(/^player-/) },
      });
    },
  );

  it("does not read film on the list, an absent selection, a stale roster or offline", () => {
    const { render, access, players, list } = fixture();
    expect(render(null)).not.toContain("Player reviews");
    expect(access).not.toHaveBeenCalled();
    expect(render(null, true)).toContain("Adding");
    expect(access).not.toHaveBeenCalled();
    list.isFetching = true;
    expect(render()).toContain("Contact");
    expect(access).not.toHaveBeenCalled();
    list.isFetching = false;
    list.isPaused = true;
    render();
    expect(access).not.toHaveBeenCalled();
    list.isPaused = false;
    online.mockReturnValue(false);
    render();
    expect(access).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    players.splice(1, 1);
    expect(render()).not.toContain("Contact");
    expect(access).not.toHaveBeenCalled();
  });

  it("checks both current seats before starting the staff read, even for a manager opening a captain", () => {
    for (const grant of [
      { hone: undefined },
      { hone: "training" },
      { coaching: false },
      { id: "wrong" },
    ]) {
      for (const source of ["team", "roster"] as const) {
        const f = fixture();
        Object.assign(source === "team" ? f.team : f.roster.team, grant);
        f.render("captain");
        expect(f.access).not.toHaveBeenCalled();
      }
    }
  });

  it("rejects a lost queue, swapped accounts, relinked viewers and cross-server reads before requesting film", () => {
    for (const [source, change] of [
      ["session", { privateUnavailable: true }],
      ["session", { team: "elsewhere" }],
      ["today", { guildId: "elsewhere" }],
      ["roster", { guildId: "elsewhere" }],
      ["today", { viewer: { discordId: "account", personId: null } }],
      ["roster", { viewer: { discordId: "account", personId: "changed" } }],
      ["session", { viewer: { discordId: "different", personId: "captain" } }],
    ] as const) {
      const f = fixture();
      Object.assign(f[source], change);
      f.render();
      expect(f.access).not.toHaveBeenCalled();
    }
  });

  it("withholds stale, refused and revoked film responses", () => {
    for (const change of [
      { plus: false },
      { hone: false },
      { guildId: "other" },
      { team: "other" },
    ]) {
      const f = fixture();
      Object.assign(f.data, change);
      expect(f.render()).not.toContain("Player reviews");
    }
    const { film, render } = fixture();
    film.isFetchedAfterMount = false;
    expect(render()).not.toContain("Player reviews");
    film.isFetchedAfterMount = true;
    film.error = new Error("Team unavailable");
    expect(render()).not.toContain("Player reviews");
  });

  it("never substitutes a namesake, a jersey, a personal read or a team read", () => {
    const { render, data, evidence } = fixture();
    expect(render("captain")).not.toContain("Player reviews");
    data.reviews = [{ ...recap("skater"), personId: other.id }];
    data.practice.roster = data.practice.roster.filter(
      (p) => p.id !== target.id,
    );
    expect(render()).not.toContain("Player reviews");
    data.practice.roster.push(target);
    data.practice.self = other;
    expect(render()).not.toContain("Player reviews");
    data.practice.self = data.practice.roster[0] ?? null;
    evidence.players = evidence.players.filter((p) => p.id !== target.id);
    expect(render()).not.toContain("Player reviews");
    data.reviews = [];
    data.evidence = undefined;
    expect(render()).not.toContain("Player reviews");
  });

  it("withholds incomplete staff projections and recaps with no usable prompt", () => {
    const { data, render } = fixture();
    const practice = data.practice;
    Object.assign(data, { practice: { self: practice.self } });
    expect(render()).not.toContain("Player reviews");
    data.practice = practice;
    data.evidence = undefined;
    Object.assign(data, { reviews: [{ ...recap("skater"), plan: undefined }] });
    expect(render()).not.toContain("Player reviews");
  });

  it("pairs a goalie action with its own zero count ahead of the recap or a skater read", () => {
    const { data, evidence, render } = fixture();
    const hold = read("hold");
    hold.games = hold.games.map((g) => ({ ...g, hits: 0, seen: 1 }));
    evidence.players = [{ id: target.id, findings: [read(), hold] }];
    data.reviews = [recap("goalie")];
    const html = render();
    expect(html).toContain(topics.hold.action);
    expect(html).toContain("<strong>0 of 1</strong> shot in reach");
    expect(html).not.toContain(topics.touch.action);
    expect(html).not.toMatch(/Private|Pause at release|on ice|in net/);
  });

  it("skips unclear-only, future and scouting rows without borrowing a count", () => {
    const { render, evidence } = fixture();
    const finding = read();
    const latest = finding.games[1];
    if (!latest) throw new Error("Missing case");
    latest.hits = latest.seen = 0;
    finding.games.push({
      ...latest,
      id: "future",
      at: at + 86400,
      hits: 1,
      seen: 1,
    });
    evidence.players = [{ id: target.id, findings: [read("scout1"), finding] }];
    const html = render();
    expect(html).toContain("Sat Jan 5, Ravens");
    expect(html).toContain("2 of 4");
    expect(linked.mock.calls[0]?.[2].game).toBe("older");
    finding.games.shift();
    expect(render()).not.toContain("Player reviews");
  });

  it.each(["goalie", "skater"] as const)(
    "uses only the %s recap from the most recent date when the role differs",
    (role) => {
      const { data, evidence, render } = fixture();
      const older = read();
      older.games.pop();
      evidence.players = [
        {
          id: target.id,
          findings: [older, read(role === "goalie" ? "onTime" : "hold")],
        },
      ];
      data.reviews = [recap(role)];
      const html = render();
      expect(html).toContain("Pause at release.");
      expect(html).toContain(
        role === "goalie"
          ? "Video estimate, 6:20 in net"
          : "Video estimate, 6:20 on ice",
      );
      expect(html).not.toMatch(/Private|reviewed|Ravens/);
      expect(linked.mock.calls[0]?.[2].game).toBe("latest");
      data.evidence = undefined;
      expect(render()).toContain("Pause at release.");
    },
  );
});
