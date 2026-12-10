import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Core } from "../src/core/module";
import { Profiles } from "../src/profiles";
import type {
  FeedResponse,
  LeagueSheetRecord,
} from "../src/team/league/provider";
import {
  sheetResponse,
  takeLeagueSheet,
  uploadSheet,
} from "../src/team/league/sheet";
import {
  type LeagueSource,
  leagueSource,
  reviveSheet,
  stageKey,
} from "../src/team/league/source";
import { LEAGUE_SOURCE_IDS, sourceOf } from "../src/team/league/sources";
import { SOURCE_RUNTIMES } from "../src/team/league/sources/runtimes";
import { uploadProvider } from "../src/team/league/upload";
import { takeLeaguePenalties } from "../src/team/penalties";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";

const NOW = Date.UTC(2030, 0, 1, 20) / 1000;
const GAME = "g1";
const REF = "game-1";
type Page = "goals" | "stats" | "totals";
type Player = { ref: string; name: string; goals: number };
type Goal = { clock: string; scorer: string };

/** The sheet a fake source's parts make; the game's side is the away side. */
function record(
  gameRef: string,
  sections: Partial<LeagueSheetRecord["sections"]>,
  complete: boolean,
  players: Player[] = [],
  goals: Goal[] = [],
): LeagueSheetRecord {
  return {
    gameRef,
    sections: {
      goals: false,
      dressed: false,
      stats: false,
      penalties: false,
      ...sections,
    },
    complete,
    teams: [],
    dressed: [],
    players: players.map((p) => ({
      side: "away",
      playerRef: p.ref,
      name: p.name,
      number: "",
      goals: p.goals,
      assists: 0,
      pim: 0,
    })),
    goalies: [],
    goals: goals.map((g, index) => ({
      seq: index + 1,
      side: "away",
      period: "1",
      clock: g.clock,
      scorerRef: g.scorer,
      assistRefs: [],
    })),
    penalties: [],
  };
}

type Staged = Partial<
  Record<Page, { hash: string; players?: Player[]; goals?: Goal[] }>
>;
const stagePage = ({
  staged,
  page,
  body,
}: {
  staged: unknown;
  page: string;
  body: string;
}) => ({
  staged: {
    ...(staged as Staged),
    [page]: { hash: body, ...JSON.parse(body) },
  },
  ask: [] as string[],
});
const descriptor = sourceOf(LEAGUE_SOURCE_IDS[0] as string);

/** One section: the totals page holds players and goals, and is the whole sheet. */
const oneSection = {
  ...descriptor,
  id: "fake-one",
  name: "One section",
  sheet: {
    prefix: "one-pages:",
    stage: stagePage,
    compose(gameRef: string, staged: unknown) {
      const totals = (staged as Staged).totals;
      return record(
        gameRef,
        { stats: !!totals, goals: !!totals },
        !!totals,
        totals?.players,
        totals?.goals,
      );
    },
    revive: (stored: object) => stored as LeagueSheetRecord,
  },
} as unknown as LeagueSource;

/** Two sections: goals and stats arrive as separate pages and the sheet is whole when both are in. */
const twoSections = {
  ...descriptor,
  id: "fake-two",
  name: "Two sections",
  sheet: {
    prefix: "two-pages:",
    stage: stagePage,
    compose(gameRef: string, staged: unknown) {
      const { goals, stats } = staged as Staged;
      return record(
        gameRef,
        { goals: !!goals, stats: !!stats },
        !!goals && !!stats,
        stats?.players,
        goals?.goals,
      );
    },
    revive: (stored: object) => stored as LeagueSheetRecord,
  },
} as unknown as LeagueSource;

/** One page whose body says which statistics it holds: goals always, the lines only when it says so. */
const partial = {
  ...descriptor,
  id: "fake-part",
  name: "Partial sections",
  sheet: {
    prefix: "part-pages:",
    stage: stagePage,
    compose(gameRef: string, staged: unknown) {
      const totals = (staged as { totals?: { stats?: boolean } & Staged })
        .totals;
      const page = totals as unknown as {
        stats?: boolean;
        players?: Player[];
        goals?: Goal[];
      };
      return record(
        gameRef,
        { goals: !!page, stats: page?.stats === true },
        !!page,
        page?.players,
        page?.goals,
      );
    },
    revive: (stored: object) => stored as LeagueSheetRecord,
  },
} as unknown as LeagueSource;

/** Has no sheet capability: nothing is staged for it. */
const noSheets = {
  ...descriptor,
  id: "fake-none",
  name: "No sheets",
} as unknown as LeagueSource;

const added: string[] = [];
beforeAll(() => {
  const runtimes = SOURCE_RUNTIMES as Record<string, LeagueSource>;
  for (const source of [oneSection, twoSections, partial, noSheets]) {
    runtimes[source.id] = source;
    added.push(source.id);
  }
});
afterAll(() => {
  for (const id of added)
    delete (SOURCE_RUNTIMES as Record<string, LeagueSource>)[id];
});

let sequence = 0;
const stub = () => namespace().getByName(`league-sheet-sections-${sequence++}`);
type Server = {
  core: Core;
  sql: SqlStorage;
  /** Delivers one page of the game's sheet, in its own transaction. */
  deliver: (page: Page, body: object, now?: number) => string | null;
  stats: () => unknown[];
  goals: () => unknown[];
};
type DurableStub = ReturnType<typeof stub>;

/** Runs in the server of `target`; a second call on the same stub is a restart: only storage survives. */
function inServer<T>(
  target: DurableStub,
  provider: string,
  body: (server: Server) => T,
): Promise<T> {
  return runInDurableObject(target, async (_, state) => {
    runMigrations(state.storage, CORE_MIGRATIONS);
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const sql = state.storage.sql;
    if (!sql.exec("SELECT 1 FROM games WHERE id = ?", GAME).toArray().length) {
      const team = new Profiles(sql).saveTeam({ name: "Ice Owls" });
      sql.exec(
        `INSERT INTO games (id, team_id, provider, league_ref, season_ref, game_ref, starts_at, ends_at, time_zone, local_date, local_time, opponent, opponent_ref, home, source, status, created_at, updated_at)
         VALUES (?, ?, ?, 'L1', '77', ?, ?, ?, 'America/Los_Angeles', '2030-01-01', '10:00', 'Orcas', 'T2', 0, 'league', 'final', 0, 0)`,
        GAME,
        team,
        provider,
        REF,
        NOW - 7200,
        NOW - 3600,
      );
    }
    const core: Core = { storage: state.storage };
    return body({
      core,
      sql,
      deliver: (page, content, now = NOW) =>
        state.storage.transactionSync(() =>
          sheetResponse(
            core,
            "game-sheet",
            { gameId: GAME, page, round: "final" } as never,
            {
              key: page,
              status: 200,
              body: JSON.stringify(content),
              fetchedAt: now * 1000,
              fromCache: false,
            } satisfies FeedResponse,
            now,
          ),
        ),
      stats: () =>
        sql
          .exec(
            "SELECT player_ref, goals, source, sheet_hash, fetched_at FROM game_player_stats ORDER BY player_ref",
          )
          .toArray(),
      goals: () =>
        sql
          .exec(
            "SELECT seq, clock, scorer_ref, source FROM game_goals ORDER BY seq",
          )
          .toArray(),
    });
  });
}

const A: Player = { ref: "name:a", name: "A", goals: 1 };
const B: Player = { ref: "name:b", name: "B", goals: 0 };
const G1: Goal = { clock: "5:00", scorer: "name:a" };
const GOALS = { goals: [G1] };
const STATS = { players: [A, B] };

describe("a source with one section", () => {
  it("applies the sheet when its page arrives, once however often it is delivered", async () => {
    const target = stub();
    await inServer(target, "fake-one", (server) => {
      expect(server.deliver("totals", { ...STATS, ...GOALS })).toBeNull();
      const first = server.stats();
      expect(first).toHaveLength(2);
      expect(server.goals()).toHaveLength(1);
      // The same page again, later: nothing is written.
      server.deliver("totals", { ...STATS, ...GOALS }, NOW + 600);
      expect(server.stats()).toEqual(first);
    });
  });

  it("re-applies a corrected page once and replaces what it changed", async () => {
    await inServer(stub(), "fake-one", (server) => {
      server.deliver("totals", { ...STATS, ...GOALS });
      const corrected = {
        players: [{ ...A, goals: 2 }, B],
        goals: [G1, { clock: "9:00", scorer: "name:a" }],
      };
      server.deliver("totals", corrected, NOW + 600);
      const once = server.stats();
      expect(once).toMatchObject([{ goals: 2 }, { goals: 0 }]);
      expect(server.goals()).toHaveLength(2);
      server.deliver("totals", corrected, NOW + 1200);
      expect(server.stats()).toEqual(once);
    });
  });
});

describe("a source with two sections", () => {
  it("holds the sheet until both sections have arrived", async () => {
    const target = stub();
    await inServer(target, "fake-two", (server) => {
      server.deliver("goals", GOALS);
      expect(server.stats()).toEqual([]);
      expect(server.goals()).toEqual([]);
      server.deliver("stats", STATS, NOW + 60);
      expect(server.stats()).toHaveLength(2);
      expect(server.goals()).toHaveLength(1);
    });
  });

  it("applies the same sheet whichever section arrives first", async () => {
    const run = (order: Page[]) =>
      inServer(stub(), "fake-two", (server) => {
        for (const page of order)
          server.deliver(page, page === "goals" ? GOALS : STATS);
        return { stats: server.stats(), goals: server.goals() };
      });
    const forward = await run(["goals", "stats"]);
    expect(forward.stats).toHaveLength(2);
    expect(await run(["stats", "goals"])).toEqual(forward);
  });

  it("resumes after a restart between sections", async () => {
    const target = stub();
    await inServer(target, "fake-two", (server) => {
      server.deliver("stats", STATS);
      expect(server.stats()).toEqual([]);
    });
    await inServer(target, "fake-two", (server) => {
      expect(
        server.core.storage.kv.get("two-pages:fake-two:L1:game-1"),
      ).toEqual({ stats: { hash: JSON.stringify(STATS), ...STATS } });
      server.deliver("goals", GOALS, NOW + 60);
      expect(server.stats()).toHaveLength(2);
      expect(server.goals()).toHaveLength(1);
    });
  });

  it("re-applies a corrected section once and keeps the other", async () => {
    await inServer(stub(), "fake-two", (server) => {
      server.deliver("goals", GOALS);
      server.deliver("stats", STATS);
      const corrected = { players: [{ ...A, goals: 3 }, B] };
      server.deliver("stats", corrected, NOW + 600);
      const once = server.stats();
      expect(once).toMatchObject([{ goals: 3 }, { goals: 0 }]);
      expect(server.goals()).toHaveLength(1);
      server.deliver("stats", corrected, NOW + 1200);
      expect(server.stats()).toEqual(once);
    });
  });
});

describe("a source whose sheet lacks a section", () => {
  it("never replaces what that section stored", async () => {
    await inServer(stub(), "fake-part", (server) => {
      server.deliver("totals", { stats: true, players: [A, B], goals: [G1] });
      const lines = server.stats();
      expect(lines).toMatchObject([{ goals: 1 }, { goals: 0 }]);
      // A later whole sheet with goals only: the lines stay, the goals are replaced.
      server.deliver(
        "totals",
        {
          stats: false,
          players: [{ ...A, goals: 5 }],
          goals: [G1, { clock: "9:00", scorer: "name:a" }],
        },
        NOW + 600,
      );
      expect(server.stats()).toEqual(lines);
      expect(server.goals()).toHaveLength(2);
    });
  });
});

describe("a source without game sheets", () => {
  it("stages nothing and applies nothing", async () => {
    expect(leagueSource("fake-none")?.sheet).toBeUndefined();
    expect(stageKey("fake-none", "L1", REF)).toBeNull();
    await inServer(stub(), "fake-none", (server) => {
      expect(server.deliver("totals", { ...STATS, ...GOALS })).toBe(
        "no source",
      );
      expect(server.stats()).toEqual([]);
      expect(server.goals()).toEqual([]);
    });
  });
});

describe("uploaded game sheets", () => {
  const rows = (...lines: string[]) => lines.join("\n");
  const parse = (text: string) =>
    uploadProvider.parse(
      { kind: "upload", seasonRef: "77" },
      [
        {
          key: "upload",
          status: 200,
          body: text,
          fetchedAt: 0,
          fromCache: false,
        },
      ],
      { seasonRef: "77", leagueTeamRef: "T1", gameRef: REF, side: "away" },
    );

  it("replaces goals, statistics and penalties whether or not the file has rows for them", () => {
    const sections = (text: string) => parse(text).sheet?.sections;
    const whole = {
      goals: true,
      dressed: false,
      stats: true,
      penalties: true,
    };
    expect(sections(rows("player,Player 29,43,1,0,0"))).toEqual(whole);
    expect(sections(rows("goal,1,5:00,Player 29"))).toEqual(whole);
    expect(
      sections(
        rows("goal,1,5:00,Player 29", "penalty,Player 30,1,6:00,Hooking,2"),
      ),
    ).toEqual(whole);
  });

  it("is complete only when every row parsed", () => {
    expect(parse("player,Player 29,43,1,0,0").sheet?.complete).toBe(true);
    const bad = parse(
      rows("player,Player 29,43,1,0,0", "player,Player 30,96,x,0,0"),
    );
    expect(bad.sheet?.complete).toBe(false);
  });

  it("applies as an upload, changes nothing while incomplete, and a corrected file clears what it lacks", async () => {
    await inServer(stub(), "fake-two", (server) => {
      const teamId = String(
        server.sql.exec("SELECT team_id FROM games").one().team_id,
      );
      const sheet = (text: string) => parse(text).sheet as LeagueSheetRecord;
      uploadSheet(
        server.core,
        GAME,
        teamId,
        sheet(rows("player,Player 29,43,1,0,0", "goal,1,5:00,Player 29")),
        NOW,
      );
      expect(server.stats()).toMatchObject([{ goals: 1, source: "upload" }]);
      expect(server.goals()).toMatchObject([{ clock: "5:00" }]);
      // A file with a bad row is incomplete: nothing it holds is written.
      uploadSheet(
        server.core,
        GAME,
        teamId,
        sheet(rows("player,Player 30,9,1,0,0", "player,Player 31,8,x,0,0")),
        NOW + 60,
      );
      expect(server.stats()).toMatchObject([{ goals: 1 }]);
      expect(server.goals()).toMatchObject([{ clock: "5:00" }]);
      // The corrected file has no goal: the wrong goal is gone.
      uploadSheet(
        server.core,
        GAME,
        teamId,
        sheet(rows("player,Player 29,43,0,0,0")),
        NOW + 120,
      );
      expect(server.stats()).toMatchObject([{ goals: 0 }]);
      expect(server.goals()).toEqual([]);
    });
  });
});

describe("a sheet held before sections existed", () => {
  const { sections: _s, complete: _c, ...rest } = record(REF, {}, true);
  const legacy = (pages?: unknown) =>
    ({ ...rest, ...(pages ? { pages } : {}) }) as unknown as LeagueSheetRecord;

  it("is brought to today's record by its source", () => {
    expect(
      reviveSheet(
        "khl",
        legacy({ summary: true, scoresheet: false, teamStats: true }),
      ),
    ).toEqual({
      ...rest,
      sections: { goals: true, dressed: false, stats: true, penalties: true },
      complete: true,
    });
    const current = record(REF, { stats: true }, false);
    expect(reviveSheet("khl", current)).toBe(current);
  });

  it("revives a value without pages as a sheet with no sections", () => {
    expect(reviveSheet("khl", legacy())).toEqual({
      ...rest,
      sections: {
        goals: false,
        dressed: false,
        stats: false,
        penalties: false,
      },
      complete: true,
    });
  });

  it("revives for a source without a sheet as a sheet with no sections", () => {
    expect(
      reviveSheet("fake-none", legacy({ summary: true })).sections,
    ).toEqual({ goals: false, dressed: false, stats: false, penalties: false });
    expect(reviveSheet("upload", legacy({ summary: true })).complete).toBe(
      true,
    );
  });

  it("is never decided for a source without a sheet", async () => {
    await inServer(stub(), "fake-none", (server) => {
      expect(() =>
        takeLeagueSheet(server.core, GAME, legacy({ summary: true }), NOW),
      ).toThrow("That change can't be decided here.");
      expect(server.stats()).toEqual([]);
      expect(() =>
        takeLeaguePenalties(
          server.core,
          GAME,
          legacy({ summary: true }),
          "home",
          NOW,
        ),
      ).toThrow("That change can't be decided here.");
    });
  });
});
