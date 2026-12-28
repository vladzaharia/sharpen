import { runInDurableObject } from "cloudflare:test";
import { env as bindings } from "cloudflare:workers";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Core } from "../src/core/module";
import type { Env } from "../src/env";
import type {
  Handed,
  SavedGame,
  SavedSheet,
} from "../src/team/coaching/saved-sheet";
import {
  initSavedSheets,
  savedSheetsDay,
  savedSheetsWake,
} from "../src/team/coaching/saved-sheets";
import type { FeedResponse } from "../src/team/league/provider";
import { leagueSources } from "../src/team/league/source";
import { teamModule } from "../src/team/module";
import sheet from "./fixtures/khl/g53470_game_53470_scoresheet_complete.html?raw";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const found = leagueSources().find((s) => s.sheet);
if (!found) throw new Error("Missing a source with sheets");
const provider = found.id;
const guild = "saved-sheets";
const HOUR = 3_600_000;
const MINUTE = 60_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2030, 0, 15, 20);

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  expect(outbound).not.toHaveBeenCalled();
});
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

/** The learning store as the server sees it. `films` are the starts it has film of. */
function store() {
  const films = new Set<string>();
  const kept = new Map<string, SavedSheet>();
  const asked: SavedGame[][] = [];
  const puts: string[] = [];
  const state = { down: false, lose: false };
  return {
    films,
    kept,
    asked,
    puts,
    state,
    async wants(games: SavedGame[]) {
      if (state.down) throw new Error("Down");
      asked.push(games);
      const lacks = (start: string) => films.has(start) && !kept.has(start);
      return {
        films: [...films].filter(lacks).length,
        games: games.flatMap(({ start }, i) => (lacks(start) ? [i] : [])),
      };
    },
    async put(games: SavedGame[], sheets: Handed[]) {
      if (state.down) throw new Error("Down");
      for (const { game, sheet } of sheets) {
        const { start } = games[game] as SavedGame;
        puts.push(start);
        if (films.has(start)) kept.set(start, sheet);
      }
      if (state.lose) throw new Error("Lost");
    },
  };
}

/** A final game of a division this server reads. */
function game(
  sql: SqlStorage,
  ref: string,
  start: string | null,
  division = "10B",
) {
  sql.exec(
    `INSERT INTO division_results(provider,league_ref,season_ref,division_ref,game_ref,home_ref,away_ref,home_score,
     away_score,local_start,fetched_at) VALUES(?,'l','s',?,?,'1','2',4,2,?,1)`,
    provider,
    division,
    ref,
    start,
  );
}

function harness(storage: DurableObjectStorage) {
  const sent: { guild: string; id: string; key: string; cls: number }[] = [];
  const to = store();
  const unused = async () => {
    throw new Error("Unexpected operation");
  };
  const state = { cut: false };
  const core: Core = {
    storage,
    env: { ...(bindings as Env), HONE_SHEETS: to } as unknown as Env,
    league: {
      guildId: guild,
      fetch: "full",
      feed: () => ({
        async request(guild, id, { key, cls }) {
          if (state.cut) throw new Error("Cut off");
          sent.push({ guild, id, key, cls });
        },
        image: unused,
        scope: unused,
        status: unused,
        reserve: unused,
        forget: unused,
      }),
    },
  };
  const { sql } = storage;
  return {
    core,
    sql,
    to,
    sent,
    state,
    day: () => savedSheetsDay(core),
    answer(part: Partial<FeedResponse> = {}, to = sent.at(-1)) {
      const response: FeedResponse = {
        key: to?.key ?? "",
        status: 200,
        body: sheet,
        fromCache: false,
        fetchedAt: 1,
        ...part,
      };
      storage.transactionSync(() =>
        teamModule.league?.(core, to?.id ?? "", response),
      );
    },
    wake: () => savedSheetsWake(storage, core.env as Env, Date.now()),
    stored: () => sql.exec("SELECT * FROM hone_saved_sheets").toArray(),
  };
}
const FILMED = "2030-01-10T20:00";
let servers = 0;
const run = (f: (ctx: ReturnType<typeof harness>) => Promise<void>) =>
  runInDurableObject(
    (bindings as Env).WORKSHOPS.getByName(`${guild}-${++servers}`),
    async (_, { storage }) => {
      for (const [ref, name] of [
        ["1", "Shoresy's Six"],
        ["2", "Hanson Bros"],
      ])
        storage.sql.exec(
          "INSERT INTO league_teams(provider,league_ref,season_ref,league_team_ref,name,seen_at) VALUES(?,'l','s',?,?,1)",
          provider,
          ref as string,
          name as string,
        );
      game(storage.sql, "53470", FILMED);
      const ctx = harness(storage);
      ctx.to.films.add(FILMED);
      await f(ctx);
    },
  );

/** Any page of the league that is no sheet, after which a game has its start. */
const page = { guild, id: "other", key: "other", cls: 0 };

describe("the numbers dressed in a saved league game", () => {
  it("asks for the one sheet the store lacks and hands over numbers alone", () =>
    run(async (ctx) => {
      game(ctx.sql, "53471", "2030-01-11T20:00");
      await ctx.day();
      expect(ctx.to.asked).toEqual([
        [
          {
            start: "2030-01-11T20:00",
            home: "Shoresy's Six",
            away: "Hanson Bros",
          },
          { start: FILMED, home: "Shoresy's Six", away: "Hanson Bros" },
        ],
      ]);
      // Behind everything else the league is asked for.
      expect(ctx.sent).toEqual([
        {
          guild,
          id: "saved-sheet:53470",
          key: expect.any(String),
          cls: 0,
        },
      ]);
      ctx.answer();
      expect(JSON.stringify(ctx.stored())).not.toMatch(
        /Player|Shoresy|Hanson/i,
      );
      expect(ctx.wake()).toContain(Date.now() + 100);
      await ctx.day();
      const numbers = ctx.to.kept.get(FILMED) as SavedSheet;
      expect(Object.keys(numbers)).toEqual(["home", "away"]);
      for (const [team, skaters, goalies] of [
        [numbers.home, 14, 1],
        [numbers.away, 13, 2],
      ] as const) {
        expect(Object.keys(team)).toEqual(["skaters", "goalies"]);
        expect([team.skaters.length, team.goalies.length]).toEqual([
          skaters,
          goalies,
        ]);
        expect([...team.skaters, ...team.goalies].every(Number.isInteger)).toBe(
          true,
        );
        expect(team.skaters).toEqual([...team.skaters].sort((a, b) => a - b));
      }
      expect(ctx.stored()).toEqual([]);
      // Nothing more is asked, today or later.
      later(DAY);
      await ctx.day();
      later(30 * DAY);
      await ctx.day();
      expect(ctx.sent).toHaveLength(1);
      expect(ctx.to.puts).toHaveLength(1);
    }));

  it("asks once a day, and once for two alarms at a time", () =>
    run(async (ctx) => {
      await Promise.all([ctx.day(), ctx.day()]);
      expect(ctx.to.asked).toHaveLength(1);
      expect(ctx.sent).toHaveLength(1);
      expect(ctx.wake()).toEqual([NOW + DAY]);
      later(DAY - 1);
      await ctx.day();
      expect(ctx.to.asked).toHaveLength(1);
      later(1);
      await ctx.day();
      expect(ctx.to.asked).toHaveLength(2);
      expect(ctx.sent).toHaveLength(1);
    }));

  it("takes an answer delivered twice, and one that comes too late, once", () =>
    run(async (ctx) => {
      await ctx.day();
      ctx.answer();
      const once = ctx.stored();
      ctx.answer();
      expect(ctx.stored()).toEqual(once);
      await ctx.day();
      ctx.answer();
      expect(ctx.stored()).toEqual([]);
      expect(ctx.to.puts).toHaveLength(1);
    }));

  it("hands them over again when the store's answer was lost", () =>
    run(async (ctx) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      await ctx.day();
      ctx.answer();
      ctx.to.state.lose = true;
      await ctx.day();
      expect(ctx.stored()).toHaveLength(1);
      expect(ctx.wake()).toEqual([NOW + HOUR, NOW + HOUR]);
      ctx.to.state.lose = false;
      later(HOUR);
      await ctx.day();
      expect(ctx.stored()).toEqual([]);
      expect(ctx.to.puts).toHaveLength(2);
      expect(ctx.to.kept.size).toBe(1);
      expect(ctx.sent).toHaveLength(1);
    }));

  it("tries a store that is down, or older than this, each hour and asks the league nothing", () =>
    run(async (ctx) => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      ctx.to.state.down = true;
      await ctx.day();
      expect(ctx.sent).toEqual([]);
      expect(ctx.wake()).toEqual([NOW + HOUR]);
      expect(log.mock.calls).toEqual([
        [JSON.stringify({ event: "saved_sheets_failed", error: "Down" })],
      ]);
      ctx.to.state.down = false;
      later(HOUR);
      await ctx.day();
      expect(ctx.sent).toHaveLength(1);
    }));

  it("counts an ask that was cut off, and makes it again on its day", () =>
    run(async (ctx) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      ctx.state.cut = true;
      await ctx.day();
      expect(ctx.stored()).toMatchObject([{ tries: 1 }]);
      ctx.state.cut = false;
      later(HOUR);
      await ctx.day();
      expect(ctx.sent).toEqual([]);
      later(3 * DAY);
      await ctx.day();
      expect(ctx.sent).toHaveLength(1);
      expect(ctx.stored()).toMatchObject([{ tries: 2 }]);
    }));

  it("asks three times in all for a sheet that never is whole", () =>
    run(async (ctx) => {
      for (let day = 0; day < 40; day++) {
        const before = ctx.sent.length;
        await ctx.day();
        if (ctx.sent.length > before) ctx.answer({ status: 404, body: "" });
        later(DAY);
      }
      expect(ctx.sent).toHaveLength(3);
      expect(ctx.stored()).toMatchObject([{ tries: 3, numbers: null }]);
    }));

  it.each(["budget", "scope"] as const)(
    "does not count what was held back, and asks again the next day: %s",
    (refused) =>
      run(async (ctx) => {
        await ctx.day();
        later(60_000);
        ctx.answer({ status: 0, body: "", refused });
        expect(ctx.stored()).toMatchObject([{ tries: 0 }]);
        // New games on the same day do not make it ask again.
        game(ctx.sql, "53471", "2030-01-14T20:00");
        ctx.answer({}, page);
        await ctx.day();
        expect(ctx.sent).toHaveLength(1);
        later(DAY);
        await ctx.day();
        expect(ctx.sent).toHaveLength(2);
      }),
  );

  it("asks no more where the league forbids it", () =>
    run(async (ctx) => {
      await ctx.day();
      ctx.answer({ status: 0, body: "", refused: "disallowed" });
      later(30 * DAY);
      await ctx.day();
      expect(ctx.sent).toHaveLength(1);
    }));

  it("drops numbers it cannot read, and hands over the rest", () =>
    run(async (ctx) => {
      game(ctx.sql, "53471", "2030-01-11T20:00");
      ctx.to.films.add("2030-01-11T20:00");
      await ctx.day();
      later(5 * MINUTE);
      await ctx.day();
      for (const one of ctx.sent) ctx.answer({}, one);
      ctx.sql.exec(
        "UPDATE hone_saved_sheets SET numbers='{\"home\":' WHERE game_ref='53471'",
      );
      later(5 * MINUTE);
      await ctx.day();
      expect([...ctx.to.kept.keys()]).toEqual([FILMED]);
      // Asked for afresh.
      expect(ctx.sent.map((one) => one.id).slice(2)).toEqual([
        "saved-sheet:53471",
      ]);
      expect(ctx.stored()).toMatchObject([{ game_ref: "53471", tries: 1 }]);
    }));

  it("knows a team by the name on the results page alone, also when that comes last", () =>
    run(async (ctx) => {
      ctx.answer({}, page);
      ctx.sql.exec("DELETE FROM league_teams WHERE league_team_ref='2'");
      await ctx.day();
      expect(ctx.to.asked).toEqual([[]]);
      // From another game of the same team.
      game(ctx.sql, "53472", null);
      ctx.sql.exec(
        "UPDATE division_results SET away_name='The Hansons' WHERE game_ref='53472'",
      );
      ctx.answer({}, page);
      expect(ctx.wake()).toEqual([NOW + 100]);
      await ctx.day();
      expect(ctx.to.asked[1]).toEqual([
        { start: FILMED, home: "Shoresy's Six", away: "The Hansons" },
      ]);
    }));

  it.each(["off", "schedule"] as const)(
    "asks nothing of a league read as: %s",
    (fetch) =>
      run(async (ctx) => {
        (ctx.core.league as { fetch: string }).fetch = fetch;
        await ctx.day();
        expect(ctx.sent).toEqual([]);
        expect(ctx.stored()).toEqual([]);
      }),
  );

  it("keeps none when somebody on the sheet is shown to nobody", () =>
    run(async (ctx) => {
      ctx.sql.exec(
        "INSERT INTO league_players(provider,league_ref,player_ref,name,seen_at) VALUES(?,'l','x','Player 2',1)",
        provider,
      );
      ctx.sql.exec(
        "INSERT INTO hidden_league_players(provider,league_ref,player_ref) VALUES(?,'l','x')",
        provider,
      );
      await ctx.day();
      ctx.answer();
      expect(ctx.stored()).toMatchObject([{ numbers: null }]);
    }));

  it("lets go of an ask whose film has gone, and of numbers nobody has film for", () =>
    run(async (ctx) => {
      await ctx.day();
      ctx.to.films.clear();
      later(DAY);
      await ctx.day();
      expect(ctx.stored()).toEqual([]);
      ctx.to.films.add(FILMED);
      later(DAY);
      await ctx.day();
      ctx.answer();
      ctx.to.films.clear();
      await ctx.day();
      expect(ctx.stored()).toEqual([]);
      expect(ctx.to.kept.size).toBe(0);
    }));

  it("names no game without a sure start or a readable name, and one of two divisions once", () =>
    run(async (ctx) => {
      game(ctx.sql, "53470", FILMED, "10A");
      game(ctx.sql, "53472", null);
      await ctx.day();
      expect(ctx.to.asked[0]).toHaveLength(1);
      ctx.sql.exec(
        "UPDATE league_teams SET name='--' WHERE league_team_ref='2'",
      );
      later(DAY);
      await ctx.day();
      expect(ctx.to.asked[1]).toEqual([]);
    }));

  it("asks for one sheet at a time, newest first, the next one minutes later", () =>
    run(async (ctx) => {
      for (const n of [1, 2]) {
        const start = `2029-12-0${n}T20:00`;
        game(ctx.sql, `6${n}`, start);
        ctx.to.films.add(start);
      }
      await ctx.day();
      expect(ctx.sent.map((one) => one.id)).toEqual(["saved-sheet:53470"]);
      expect(ctx.wake()).toEqual([NOW + 5 * MINUTE]);
      // An answer, and new games with it, do not bring the next ask forward.
      ctx.answer();
      await ctx.day();
      game(ctx.sql, "53471", "2030-01-14T20:00");
      ctx.answer({}, page);
      await ctx.day();
      expect(ctx.sent).toHaveLength(1);
      later(5 * MINUTE);
      await ctx.day();
      expect(ctx.sent.map((one) => one.id)).toEqual([
        "saved-sheet:53470",
        "saved-sheet:62",
      ]);
    }));

  it("rests a sheet after it was refused three times", () =>
    run(async (ctx) => {
      for (let n = 0; n < 3; n++) {
        await ctx.day();
        ctx.answer({ status: 403, body: "" });
        later(3 * DAY);
      }
      later(30 * DAY);
      await ctx.day();
      expect(ctx.sent).toHaveLength(3);
      expect(ctx.stored()).toMatchObject([{ tries: 3 }]);
    }));

  it.each([403, 429])("stops for a day at the first refusal: %i", (status) =>
    run(async (ctx) => {
      game(ctx.sql, "53471", "2030-01-11T20:00");
      ctx.to.films.add("2030-01-11T20:00");
      await ctx.day();
      ctx.answer({ status, body: "" });
      // Only a slow-down keeps the try.
      expect(ctx.stored()).toMatchObject([
        { tries: status === 429 ? 0 : 1, outcome: "refused" },
      ]);
      later(DAY - 1);
      await ctx.day();
      expect(ctx.sent).toHaveLength(1);
      expect(ctx.wake()).toEqual([Date.now() + 100]);
      later(1);
      await ctx.day();
      expect(ctx.sent).toHaveLength(2);
    }),
  );

  it("runs again at once when a results page has brought new games, and only then", () =>
    run(async (ctx) => {
      ctx.answer({}, page);
      await ctx.day();
      expect(ctx.wake()).toEqual([NOW + DAY]);
      ctx.answer({}, page);
      game(ctx.sql, "53472", null);
      ctx.answer({}, page);
      expect(ctx.wake()).toEqual([NOW + DAY]);
      game(ctx.sql, "53471", "2030-01-14T20:00");
      ctx.to.films.add("2030-01-14T20:00");
      later(5 * MINUTE);
      ctx.answer({}, page);
      expect(ctx.wake()).toEqual([Date.now() + 100]);
      await ctx.day();
      expect(ctx.sent.map((one) => one.id)).toEqual([
        "saved-sheet:53470",
        "saved-sheet:53471",
      ]);
      expect(ctx.wake()).toEqual([Date.now() + DAY]);
    }));

  it("does not lose new games that come while it runs", () =>
    run(async (ctx) => {
      const { wants } = ctx.to;
      vi.spyOn(ctx.to, "wants").mockImplementationOnce(async (games) => {
        game(ctx.sql, "53471", "2030-01-14T20:00");
        ctx.answer({}, page);
        return wants(games);
      });
      await ctx.day();
      expect(ctx.wake()).toEqual([NOW + 100]);
      await ctx.day();
      expect(ctx.to.asked.map((games) => games.length)).toEqual([1, 2]);
      expect(ctx.wake()).toEqual([NOW + DAY]);
    }));

  it("logs the counts without a name, when one has changed", () =>
    run(async (ctx) => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const line = (films: number, tied: number, rest: object) => ({
        event: "saved_sheets",
        films,
        tied,
        ...{ came: 0, partial: 0, refused: 0 },
        ...rest,
      });
      const lines = () =>
        log.mock.calls
          .splice(0)
          .map(([said]) => JSON.parse(said as string))
          .filter(({ event }) => event === "saved_sheets");
      const starts = ["2030-01-08T20:00", "2030-01-09T20:00"];
      game(ctx.sql, "53468", starts[0] as string);
      game(ctx.sql, "53469", starts[1] as string);
      // One film is of a game this server does not know.
      for (const start of [...starts, "2030-01-07T20:00"])
        ctx.to.films.add(start);
      for (let ask = 0; ask < 3; ask++) {
        await ctx.day();
        later(5 * MINUTE);
      }
      expect(lines()).toEqual([line(4, 3, {})]);
      const [whole, partial, refused] = ctx.sent;
      ctx.answer({}, whole);
      ctx.answer({}, whole);
      for (let twice = 0; twice < 2; twice++) {
        ctx.answer({ status: 404, body: "" }, partial);
        ctx.answer({ status: 0, body: "", refused: "disallowed" }, refused);
      }
      await ctx.day();
      expect(lines()).toEqual([
        line(3, 2, { came: 1, partial: 1, refused: 1 }),
      ]);
      later(DAY);
      await ctx.day();
      expect(lines()).toEqual([]);
    }));

  it("says so when no game has a start to be tied by", () =>
    run(async (ctx) => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      ctx.sql.exec("UPDATE division_results SET local_start=NULL");
      await ctx.day();
      expect(log.mock.calls.flat().map((said) => JSON.parse(said))).toEqual([
        {
          event: "saved_sheets",
          films: 1,
          tied: 0,
          came: 0,
          partial: 0,
          refused: 0,
        },
      ]);
      expect(ctx.sent).toEqual([]);
    }));

  it("never wakes a server without the store, the table or a game", () =>
    run(async (ctx) => {
      expect(ctx.wake()).toEqual([NOW + 100]);
      const { storage } = ctx.core;
      expect(savedSheetsWake(storage, {} as Env, NOW)).toEqual([]);
      ctx.sql.exec("DELETE FROM division_results");
      expect(ctx.wake()).toEqual([]);
      ctx.sql.exec("DROP TABLE hone_saved_sheets");
      expect(ctx.wake()).toEqual([]);
      await ctx.day();
      expect(ctx.to.asked).toEqual([]);
    }));

  it("builds its tables again without harm", () =>
    run(async (ctx) => {
      await ctx.day();
      const before = ctx.stored();
      initSavedSheets(ctx.sql);
      expect(ctx.stored()).toEqual(before);
    }));
});

it("lets the server's own posts go out before it asks the store", () =>
  runInDurableObject(
    (bindings as Env).WORKSHOPS.getByName("100000000000000023"),
    async (instance, { storage }) => {
      const order: string[] = [];
      const to = store();
      const self = instance as unknown as {
        env: Env;
        deliver(): Promise<void>;
      };
      const { deliver } = self;
      self.deliver = async () => {
        await deliver.call(instance);
        order.push("posts");
      };
      to.wants = async () => {
        order.push("store");
        return { films: 0, games: [] };
      };
      self.env = { ...self.env, HONE_SHEETS: to } as unknown as Env;
      game(storage.sql, "53470", FILMED);
      await instance.alarm();
      expect(order).toEqual(["posts", "store"]);
      // The next one is a day away.
      expect(await storage.getAlarm()).toBeGreaterThan(NOW + 100);
    },
  ));

it.each([
  ["100000000000000021", false, 1],
  ["100000000000000022", true, 0],
])(
  "runs from the server's own alarm, and not when halted: %s %s",
  (server, off, times) =>
    runInDurableObject(
      (bindings as Env).WORKSHOPS.getByName(server),
      async (instance, { storage }) => {
        const to = store();
        const self = instance as unknown as { env: Env };
        self.env = { ...self.env, HONE_SHEETS: to } as unknown as Env;
        if (off) storage.kv.put("suspended", true);
        storage.sql.exec(
          "INSERT INTO league_teams(provider,league_ref,season_ref,league_team_ref,name,seen_at) VALUES(?,'l','s','1','Shoresy''s Six',1),(?,'l','s','2','Hanson Bros',1)",
          provider,
          provider,
        );
        game(storage.sql, "53470", FILMED);
        await instance.alarm();
        expect(to.asked).toHaveLength(times);
      },
    ),
);
