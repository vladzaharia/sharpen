import { runInDurableObject } from "cloudflare:test";
import { env as bindings } from "cloudflare:workers";
import { Temporal } from "@js-temporal/polyfill";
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
import hansons from "./fixtures/khl/division_team_stats_22824.html?raw";
import shoresys from "./fixtures/khl/division_team_stats_24004.html?raw";
import empty from "./fixtures/khl/division_team_stats_empty.synth.html?raw";
import { outbound } from "./setup";
import { useTeamModule } from "./team-stub";

const found = leagueSources().find((s) => s.divisionStats);
if (!found) throw new Error("Missing a source with a page of a team's season");
const provider = found.id;
const guild = "saved-sheets";
const HOUR = 3_600_000;
const WEEK = 7 * 86_400_000;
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
  const state = { down: false };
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
    },
  };
}

/** The two teams, their pages and what those list. */
const HOME = "24004";
const AWAY = "22824";
const PAGES: Record<string, string> = { [HOME]: shoresys, [AWAY]: hansons };
// Three of the first team wear 0 on the page, one of the second.
const SIX = {
  skaters: [
    1, 13, 22, 34, 38, 39, 44, 46, 52, 54, 59, 60, 61, 76, 77, 78, 84, 88, 91,
    94,
  ],
  goalies: [1, 38, 54],
};
const BROS = {
  skaters: [
    0, 4, 5, 8, 14, 15, 18, 19, 20, 21, 22, 23, 26, 32, 33, 37, 42, 51, 57,
  ],
  goalies: [57],
};

/** A final game of a division this server reads. */
function game(
  sql: SqlStorage,
  ref: string,
  start: string | null,
  division = "10B",
) {
  sql.exec(
    `INSERT INTO division_results(provider,league_ref,season_ref,division_ref,game_ref,home_ref,away_ref,home_score,
     away_score,local_start,fetched_at) VALUES(?,'9941','2143',?,?,'${HOME}','${AWAY}',4,2,?,1)`,
    provider,
    division,
    ref,
    start,
  );
}

type Sent = {
  guild: string;
  id: string;
  key: string;
  cls: number;
  background?: boolean;
  notBefore?: number;
};

function harness(storage: DurableObjectStorage) {
  const sent: Sent[] = [];
  const forgotten: string[] = [];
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
        async request(guild, id, { key, cls, background, notBefore }) {
          if (state.cut) throw new Error("Cut off");
          sent.push({ guild, id, key, cls, background, notBefore });
        },
        image: unused,
        scope: unused,
        status: unused,
        reserve: unused,
        async forget(_, keys) {
          forgotten.push(...keys);
        },
      }),
    },
  };
  const { sql } = storage;
  return {
    core,
    sql,
    to,
    sent,
    forgotten,
    state,
    day: () => savedSheetsDay(core),
    /** The league's answer to one ask: the team's own page unless told otherwise. */
    answer(part: Partial<FeedResponse> = {}, to = sent.at(-1)) {
      const response: FeedResponse = {
        key: to?.key ?? "",
        status: 200,
        body: PAGES[to?.key.split(":").at(-1) ?? ""] ?? "",
        fromCache: false,
        fetchedAt: Date.now(),
        ...part,
      };
      storage.transactionSync(() =>
        teamModule.league?.(core, to?.id ?? "", response),
      );
    },
    answerAll(part: Partial<FeedResponse> = {}) {
      for (const one of sent) this.answer(part, one);
    },
    wake: () => savedSheetsWake(storage, core.env as Env, Date.now()),
    stored: () =>
      sql
        .exec("SELECT * FROM hone_saved_sheets ORDER BY game_ref DESC")
        .toArray(),
  };
}
const FILMED = "2030-01-10T20:00";
/** The league's starts are Pacific time, and a list counts from a page read 12 hours on. */
const listedFrom = (start: string) =>
  Temporal.PlainDateTime.from(start).toZonedDateTime("America/Los_Angeles")
    .epochMilliseconds +
  12 * HOUR;
const TEAMS = [
  [HOME, "Shoresy's Six"],
  [AWAY, "Hanson Bros"],
] as const;
function seed(sql: SqlStorage) {
  for (const [ref, name] of TEAMS)
    sql.exec(
      "INSERT INTO league_teams(provider,league_ref,season_ref,league_team_ref,name,seen_at) VALUES(?,'9941','2143',?,?,1)",
      provider,
      ref,
      name,
    );
  game(sql, "53470", FILMED);
}
let servers = 0;
const run = (f: (ctx: ReturnType<typeof harness>) => Promise<void>) =>
  runInDurableObject(
    (bindings as Env).WORKSHOPS.getByName(`${guild}-${++servers}`),
    async (_, { storage }) => {
      seed(storage.sql);
      const ctx = harness(storage);
      ctx.to.films.add(FILMED);
      await f(ctx);
    },
  );

/** Any page of the league that nothing here waits for, after which a game has its start. */
const page = { guild, id: "other", key: "other", cls: 0 };

describe("the numbers of a saved league game", () => {
  it("asks for both teams' pages of the season and hands over numbers alone", () =>
    run(async (ctx) => {
      await ctx.day();
      expect(ctx.to.asked).toEqual([
        [{ start: FILMED, home: "Shoresy's Six", away: "Hanson Bros" }],
      ]);
      // Behind everything else the league is asked for, and never for a score sheet.
      expect(ctx.sent).toEqual(
        [HOME, AWAY].map((team) => ({
          guild,
          id: `saved-numbers:${team}`,
          key: expect.stringMatching(
            new RegExp(`:division:stats:2143:${team}$`),
          ),
          cls: 0,
          background: true,
          notBefore: listedFrom(FILMED),
        })),
      );
      ctx.answerAll();
      expect(JSON.stringify(ctx.stored())).not.toMatch(
        /Jade|Sauriol|Shoresy|Hanson/i,
      );
      expect(ctx.wake()).toContain(Date.now() + 100);
      await ctx.day();
      expect(ctx.to.kept.get(FILMED)).toEqual({ home: SIX, away: BROS });
    }));

  it("takes the page another read asked for", () =>
    run(async (ctx) => {
      await ctx.day();
      for (const one of ctx.sent)
        ctx.answer({}, { ...one, id: "division:team" });
      // The job says nothing: the row knows its team.
      await ctx.day();
      expect(ctx.to.kept.get(FILMED)).toEqual({ home: SIX, away: BROS });
    }));

  it("asks for a team once a week, and hands a new game what it has", () =>
    run(async (ctx) => {
      await ctx.day();
      ctx.answerAll();
      await ctx.day();
      const next = "2030-01-14T20:00";
      game(ctx.sql, "53471", next);
      ctx.to.films.add(next);
      later(DAY);
      await ctx.day();
      expect(ctx.to.kept.get(next)).toEqual({ home: SIX, away: BROS });
      expect(ctx.sent).toHaveLength(2);
      // A week on the lists are old.
      later(WEEK);
      const last = "2030-01-20T20:00";
      game(ctx.sql, "53472", last);
      ctx.to.films.add(last);
      await ctx.day();
      expect(ctx.sent).toHaveLength(4);
      expect(ctx.to.kept.has(last)).toBe(false);
    }));

  it("reads a team's page once more, 12 hours after a game it was read too early for", () =>
    run(async (ctx) => {
      await ctx.day();
      ctx.answerAll();
      // This game started two hours before those pages were read.
      const next = "2030-01-15T10:00";
      game(ctx.sql, "53471", next);
      ctx.to.films.add(next);
      ctx.answer({}, page);
      await ctx.day();
      expect([...ctx.to.kept.keys()]).toEqual([FILMED]);
      expect(ctx.sent).toHaveLength(2);
      vi.setSystemTime(listedFrom(next) - 1);
      ctx.core.storage.kv.put("saved-numbers-next", 0);
      await ctx.day();
      expect(ctx.sent).toHaveLength(2);
      later(DAY);
      await ctx.day();
      expect(ctx.sent.slice(2).map((one) => one.notBefore)).toEqual([
        listedFrom(next),
        listedFrom(next),
      ]);
      for (const one of ctx.sent.slice(2)) ctx.answer({}, one);
      await ctx.day();
      expect(ctx.to.kept.get(next)).toEqual({ home: SIX, away: BROS });
      later(DAY);
      await ctx.day();
      expect(ctx.sent).toHaveLength(4);
    }));

  it("asks for no page until a game it lacks is 12 hours old", () =>
    run(async (ctx) => {
      ctx.to.films.delete(FILMED);
      const next = "2030-01-15T10:00";
      game(ctx.sql, "53471", next);
      ctx.to.films.add(next);
      await ctx.day();
      expect(ctx.sent).toEqual([]);
      later(DAY);
      await ctx.day();
      expect(ctx.sent).toHaveLength(2);
    }));

  it("reads 0 as no number where two of a team wear it", () =>
    run(async (ctx) => {
      await ctx.day();
      ctx.answerAll();
      await ctx.day();
      const { home, away } = ctx.to.kept.get(FILMED) as SavedSheet;
      expect([...home.skaters, ...home.goalies]).not.toContain(0);
      expect(away.skaters).toContain(0);
    }));

  it("leaves out the number of anybody left out", () =>
    run(async (ctx) => {
      ctx.sql.exec(
        "INSERT INTO forgotten_league_players(provider,league_ref,player_ref) VALUES(?,'9941','684790')",
        provider,
      );
      // By name; and one number two of them wear.
      for (const [ref, name] of [
        ["a", "Trina Sida"],
        ["b", "Melanie Stam"],
      ]) {
        ctx.sql.exec(
          "INSERT INTO league_players(provider,league_ref,player_ref,name,seen_at) VALUES(?,'9941',?,?,1)",
          provider,
          ref as string,
          name as string,
        );
        ctx.sql.exec(
          "INSERT INTO hidden_league_players(provider,league_ref,player_ref) VALUES(?,'9941',?)",
          provider,
          ref as string,
        );
      }
      await ctx.day();
      ctx.answerAll();
      await ctx.day();
      expect(ctx.to.kept.get(FILMED)?.home).toEqual({
        skaters: SIX.skaters.filter((n) => ![76, 91].includes(n)),
        goalies: SIX.goalies,
      });
    }));

  it("holds back numbers kept from before somebody was left out", () =>
    run(async (ctx) => {
      await ctx.day();
      ctx.answerAll();
      ctx.sql.exec(
        "INSERT INTO forgotten_league_players(provider,league_ref,player_ref) VALUES(?,'9941','684790')",
        provider,
      );
      await ctx.day();
      expect(ctx.to.puts).toEqual([]);
      later(WEEK);
      await ctx.day();
      ctx.answerAll();
      await ctx.day();
      expect(ctx.to.kept.get(FILMED)?.home.skaters).not.toContain(91);
    }));

  it("holds back numbers when somebody else is left out in another's place", () =>
    run(async (ctx) => {
      const leave = (table: string, ref: string) =>
        ctx.sql.exec(
          `INSERT INTO ${table}(provider,league_ref,player_ref) VALUES(?,'9941',?)`,
          provider,
          ref,
        );
      leave("forgotten_league_players", "684790");
      await ctx.day();
      ctx.answerAll();
      ctx.sql.exec("DELETE FROM forgotten_league_players");
      leave("forgotten_league_players", "664622");
      await ctx.day();
      expect(ctx.to.puts).toEqual([]);
      expect(JSON.stringify(ctx.stored())).not.toMatch(/684790|664622/);
    }));

  it.each<[string, Partial<FeedResponse>, string]>([
    ["no players", { body: empty }, "partial"],
    ["no page", { status: 404, body: "" }, "refused"],
    ["a refusal", { status: 403, body: "" }, "refused"],
    ["a slow-down", { status: 429, body: "" }, "refused"],
    ["forbidden", { status: 0, body: "", refused: "disallowed" }, "refused"],
  ])(
    "hands over nothing after %s, and asks again a week later",
    (_, part, outcome) =>
      run(async (ctx) => {
        await ctx.day();
        ctx.answerAll(part);
        expect(ctx.stored()).toMatchObject([
          { numbers: null, outcome },
          { numbers: null, outcome },
        ]);
        later(WEEK - 1);
        await ctx.day();
        expect(ctx.sent).toHaveLength(2);
        later(DAY);
        await ctx.day();
        expect(ctx.sent).toHaveLength(4);
        expect(ctx.to.puts).toEqual([]);
      }),
  );

  it("takes fewer than eight numbers for no list", () =>
    run(async (ctx) => {
      // All but seven of the twenty on the page.
      for (const ref of [
        ...["664622", "663755", "664560", "684921", "664547", "664550"],
        ...["664546", "663725", "663891", "664549", "663789", "664552"],
      ])
        ctx.sql.exec(
          "INSERT INTO forgotten_league_players(provider,league_ref,player_ref) VALUES(?,'9941',?)",
          provider,
          ref,
        );
      await ctx.day();
      ctx.answerAll();
      await ctx.day();
      expect(ctx.stored()).toMatchObject([
        { outcome: null },
        { numbers: null, outcome: "partial" },
      ]);
      expect(ctx.to.puts).toEqual([]);
    }));

  it.each(["budget", "scope"] as const)(
    "asks again the next day for what was held back: %s",
    (refused) =>
      run(async (ctx) => {
        await ctx.day();
        ctx.answerAll({ status: 0, body: "", refused });
        // New games on the same day do not make it ask again.
        game(ctx.sql, "53471", "2030-01-14T20:00");
        ctx.answer({}, page);
        await ctx.day();
        expect(ctx.sent).toHaveLength(2);
        later(DAY);
        await ctx.day();
        expect(ctx.sent).toHaveLength(4);
      }),
  );

  it("takes back the score sheets that wait, unless another asks for one too", () =>
    run(async (ctx) => {
      for (const [ref, key] of [
        ["53470", "alone"],
        ["53460", "a-job"],
        ["53461", "a-video"],
        ["53462", "a-scout"],
        ["53463", "numbers"],
        [`2143/${HOME}`, "numbers"],
      ])
        ctx.sql.exec(
          "INSERT INTO hone_saved_sheets(provider,league_ref,season_ref,game_ref,key,tries,next_at) VALUES(?,'9941','2143',?,?,1,0)",
          provider,
          ref as string,
          key as string,
        );
      ctx.sql.exec(
        "INSERT INTO league_jobs(id,kind,request_key,state,due_at,updated_at) VALUES('j','game-sheet','a-job','waiting',0,0)",
      );
      ctx.sql.exec(
        "INSERT INTO hone_sheet_asks(job,key,ask) VALUES('v','a-video','{}')",
      );
      ctx.core.storage.kv.put("hone-scout:sheet:a-scout", []);
      await ctx.day();
      expect(ctx.forgotten).toEqual(["alone"]);
      expect(ctx.stored()).toMatchObject([
        { game_ref: `2143/${HOME}` },
        { game_ref: `2143/${AWAY}` },
      ]);
      expect(ctx.sent.every((one) => one.key.includes(":stats:"))).toBe(true);
    }));

  it("asks once a day, and once for two alarms at a time", () =>
    run(async (ctx) => {
      await Promise.all([ctx.day(), ctx.day()]);
      expect(ctx.to.asked).toHaveLength(1);
      expect(ctx.sent).toHaveLength(2);
      expect(ctx.wake()).toEqual([NOW + DAY]);
      later(DAY - 1);
      await ctx.day();
      expect(ctx.to.asked).toHaveLength(1);
      later(1);
      await ctx.day();
      expect(ctx.to.asked).toHaveLength(2);
      expect(ctx.sent).toHaveLength(2);
    }));

  it("takes an answer delivered twice once", () =>
    run(async (ctx) => {
      await ctx.day();
      ctx.answerAll();
      const once = ctx.stored();
      ctx.answerAll({ status: 404, body: "" });
      expect(ctx.stored()).toEqual(once);
    }));

  it("hands them over again when the store did not take them", () =>
    run(async (ctx) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      await ctx.day();
      ctx.answerAll();
      vi.spyOn(ctx.to, "put").mockRejectedValueOnce(new Error("Lost"));
      await ctx.day();
      expect(ctx.wake()).toEqual([NOW + HOUR]);
      later(HOUR);
      await ctx.day();
      expect(ctx.to.kept.size).toBe(1);
      expect(ctx.sent).toHaveLength(2);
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
      expect(ctx.sent).toHaveLength(2);
    }));

  it("counts an ask that was cut off, and makes it again a week later", () =>
    run(async (ctx) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      ctx.state.cut = true;
      await ctx.day();
      expect(ctx.stored()).toHaveLength(1);
      ctx.state.cut = false;
      later(HOUR);
      await ctx.day();
      // The other team was never asked for.
      expect(ctx.sent.map((one) => one.id)).toEqual([`saved-numbers:${AWAY}`]);
      later(WEEK);
      await ctx.day();
      expect(ctx.sent.map((one) => one.id).slice(1)).toContain(
        `saved-numbers:${HOME}`,
      );
    }));

  it("knows a team by the name on the results page alone, also when that comes last", () =>
    run(async (ctx) => {
      ctx.answer({}, page);
      ctx.sql.exec("DELETE FROM league_teams WHERE league_team_ref=?", AWAY);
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

  it("lets go of a team whose film has gone once its week is over", () =>
    run(async (ctx) => {
      await ctx.day();
      ctx.answer({}, ctx.sent[0]);
      ctx.to.films.clear();
      later(DAY);
      await ctx.day();
      expect(ctx.stored()).toHaveLength(2);
      later(WEEK);
      await ctx.day();
      expect(ctx.stored()).toEqual([]);
      // Its page is the division read's too: nothing is taken back.
      expect(ctx.forgotten).toEqual([]);
    }));

  it("names no game without a sure start or a readable name, and one of two divisions once", () =>
    run(async (ctx) => {
      game(ctx.sql, "53470", FILMED, "10A");
      game(ctx.sql, "53472", null);
      await ctx.day();
      expect(ctx.to.asked[0]).toHaveLength(1);
      ctx.sql.exec(
        "UPDATE league_teams SET name='--' WHERE league_team_ref=?",
        AWAY,
      );
      later(DAY);
      await ctx.day();
      expect(ctx.to.asked[1]).toEqual([]);
    }));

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
      later(5 * 60_000);
      ctx.answer({}, page);
      expect(ctx.wake()).toEqual([Date.now() + 100]);
      await ctx.day();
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
      // One film is of a game this server does not know.
      ctx.to.films.add("2030-01-07T20:00");
      await ctx.day();
      expect(lines()).toEqual([line(2, 1, {})]);
      const [home, away] = ctx.sent;
      for (let twice = 0; twice < 2; twice++) {
        ctx.answer({}, home);
        ctx.answer({ status: 404, body: "" }, away);
      }
      await ctx.day();
      expect(lines()).toEqual([line(2, 1, { came: 1, refused: 1 })]);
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
