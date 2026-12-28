import { runInDurableObject } from "cloudflare:test";
import { env as bindings } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import type { Env } from "../src/env";
import { askJobSheets } from "../src/team/coaching/job-sheets";
import { envelope } from "../src/team/coaching/runner";
import type { FeedResponse } from "../src/team/league/provider";
import { leagueSources } from "../src/team/league/source";
import { teamModule } from "../src/team/module";
import sheet from "./fixtures/khl/g53470_game_53470_scoresheet_complete.html?raw";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const found = leagueSources().find((s) => s.sheet);
if (!found) throw new Error("Missing a source with sheets");
const provider = found.id;
const guild = "job-sheets";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

/** A reserved job: of our game `gameId`, or with `request` as its own. */
function job(
  sql: SqlStorage,
  id: string,
  gameId: string | null,
  kind = "game",
  request: object = {},
) {
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
     home_ref,away_ref,home_name,away_name,our_side,request,quote)
     VALUES(?,'t',?,?,?,?,'auto','reserved',1,1,1,2,'h','a','H','A',NULL,?,'{}')`,
    id,
    gameId,
    id,
    gameId ? "own" : "medium",
    kind,
    JSON.stringify(request),
  );
}

function harness(storage: DurableObjectStorage) {
  const sent: { guild: string; id: string; key: string }[] = [];
  const held = new Map<string, unknown>();
  const env = {
    ...(bindings as Env),
    HONE_RUNNERS: {
      getByName: (name: string) => ({
        takeSheets: async (sheets: unknown) => void held.set(name, sheets),
      }),
    },
  } as unknown as Env;
  const unused = async () => {
    throw new Error("Unexpected operation");
  };
  const core: Core = {
    storage,
    env,
    league: {
      guildId: guild,
      fetch: "full",
      feed: () => ({
        async request(guild, id, { key }) {
          sent.push({ guild, id, key });
        },
        image: unused,
        scope: unused,
        status: unused,
        reserve: unused,
        forget: unused,
      }),
    },
  };
  return {
    core,
    sql: storage.sql,
    sent,
    held,
    ask: (id: string) =>
      askJobSheets(core, { guildId: guild, teamId: "t", id }),
    answer(part: Partial<FeedResponse> = {}) {
      const response: FeedResponse = {
        key: sent.at(-1)?.key ?? "",
        status: 200,
        body: sheet,
        fromCache: false,
        fetchedAt: 1,
        ...part,
      };
      storage.transactionSync(() =>
        teamModule.league?.(core, sent.at(-1)?.id ?? "", response),
      );
    },
    stored: () => storage.sql.exec("SELECT * FROM hone_sheet_asks").toArray(),
  };
}
let servers = 0;
const run = (
  f: (
    ctx: ReturnType<typeof harness>,
    storage: DurableObjectStorage,
  ) => Promise<void>,
) =>
  runInDurableObject(
    (bindings as Env).WORKSHOPS.getByName(`${guild}-${++servers}`),
    async (_, state) => {
      const { sql } = state.storage;
      seedTeam(sql, "t", provider);
      seedGame(sql, "t", "53470", 1, {}, provider);
      sql.exec("UPDATE games SET kind='game'");
      job(sql, "own", "53470");
      await f(harness(state.storage), state.storage);
    },
  );

describe("the sheets a film goes out with", () => {
  it("hands both teams' numbers to the job's runner and keeps nothing", () =>
    run(async (ctx) => {
      await ctx.ask("own");
      expect(ctx.sent).toHaveLength(1);
      expect(JSON.stringify(ctx.stored())).not.toMatch(/skaters|Player/i);
      ctx.answer();
      const [name] = [...ctx.held.keys()];
      expect(name).toMatch(/:own$/);
      const teams = ctx.held.get(name as string) as {
        skaters: number[];
        goalies: number[];
      }[];
      expect(teams.map((t) => [t.skaters.length, t.goalies.length])).toEqual([
        [14, 1],
        [13, 2],
      ]);
      expect(Object.keys(teams[0] as object)).toEqual(["skaters", "goalies"]);
      expect(ctx.stored()).toEqual([]);
      // The same answer again changes nothing.
      ctx.held.clear();
      ctx.answer();
      expect(ctx.held.size).toBe(0);
    }));

  it("asks for a scouted league game", () =>
    run(async (ctx) => {
      job(ctx.sql, "scout", null, "game", {
        recordOnly: true,
        fixture: { key: JSON.stringify([provider, "l", "s", "53470"]) },
      });
      await ctx.ask("scout");
      ctx.answer();
      expect([...ctx.held.keys()][0]).toMatch(/:scout$/);
    }));

  it.each([
    ["a scrimmage", "scrimmage", {}],
    ["a practice", "practice", {}],
    ["a session", "game", { sessionId: "x" }],
    ["a second camera", "game", { goalieCamera: true }],
  ])("asks nothing for %s", (_, kind, request) =>
    run(async (ctx) => {
      job(ctx.sql, "other", "53470", kind, request);
      await ctx.ask("other");
      expect(ctx.sent).toEqual([]);
    }),
  );

  it("asks nothing where the league is not to be read", () =>
    run(async (ctx) => {
      (ctx.core.league as { fetch: string }).fetch = "off";
      await ctx.ask("own");
      expect(ctx.sent).toEqual([]);
    }));

  const without = (change: string) => {
    expect(change).not.toBe(sheet);
    return change;
  };
  const row = (number: string, name: string) =>
    new RegExp(`>${number}</div></td>(\\s*<td[^>]*>&nbsp;&nbsp;)${name}<`);

  it.each([
    [
      "one team short",
      () => ({
        body: without(
          sheet.replace(
            /(&nbsp;&nbsp;)Player (1[89]|2\d|3\d)\b[^<]*</gi,
            "$1.<",
          ),
        ),
      }),
    ],
    [
      "a line without a number",
      () => ({
        body: without(
          sheet.replace(row("3", "Player 2"), ">.</div></td>$1Player 2<"),
        ),
      }),
    ],
    [
      "a line without a name",
      () => ({
        body: without(sheet.replace(row("3", "Player 2"), ">3</div></td>$1.<")),
      }),
    ],
    ["a refusal", () => ({ status: 0, body: "", refused: "scope" as const })],
    ["a sheet that is not there", () => ({ status: 404, body: "" })],
  ])("sends none for %s", (_, part) =>
    run(async (ctx) => {
      await ctx.ask("own");
      ctx.answer(part());
      expect(ctx.held.size).toBe(0);
      expect(ctx.stored()).toEqual([]);
    }),
  );

  it("sends none when somebody on the sheet is shown to nobody", () =>
    run(async (ctx) => {
      ctx.sql.exec(
        "INSERT INTO league_players(provider,league_ref,player_ref,name,seen_at) VALUES(?,'l','x','Player 2',1)",
        provider,
      );
      ctx.sql.exec(
        "INSERT INTO hidden_league_players(provider,league_ref,player_ref) VALUES(?,'l','x')",
        provider,
      );
      await ctx.ask("own");
      ctx.answer();
      expect(ctx.held.size).toBe(0);
    }));

  it("sends without them when the league is late", () =>
    run(async (ctx) => {
      await ctx.ask("own");
      expect(ctx.held.size).toBe(0);
    }));

  it.each([
    ["is done", "UPDATE hone_jobs SET state='complete'"],
    ["failed", "UPDATE hone_jobs SET state='failed'"],
    ["was stopped", "UPDATE hone_jobs SET state='cancelled'"],
    ["is left unsettled", "UPDATE hone_jobs SET state='uncertain'"],
    ["is removed", "DELETE FROM hone_jobs"],
  ])("forgets an unanswered ask once the job %s", (_, end) =>
    run(async (ctx) => {
      await ctx.ask("own");
      ctx.sql.exec("UPDATE hone_jobs SET state='running'");
      expect(ctx.stored()).toHaveLength(1);
      ctx.sql.exec(end);
      expect(ctx.stored()).toEqual([]);
    }),
  );

  it("keeps no ask for a job that ended while it was being made", () =>
    run(async (ctx) => {
      const asked = ctx.ask("own");
      ctx.sql.exec("UPDATE hone_jobs SET state='cancelled'");
      await asked;
      expect(ctx.stored()).toEqual([]);
    }));

  it("is answered after the server restarted", () =>
    run(async (ctx, storage) => {
      await ctx.ask("own");
      const again = harness(storage);
      again.sent.push(...ctx.sent);
      again.answer();
      expect(again.held.size).toBe(1);
    }));

  it("goes to the film program as `sheets`, and is left out when there are none", () => {
    const dispatch = {
      kind: "game",
      level: "own",
      startsAt: 1,
      endsAt: 2,
      quote: { downloads: 0 },
      request: { assignment: { expectedSide: "home", numbers: [] }, feeds: [] },
    } as unknown as Parameters<typeof envelope>[0];
    const teams = [
      { skaters: [1], goalies: [2] },
      { skaters: [3], goalies: [4] },
    ] as const;
    const sent = envelope(dispatch, bindings as Env, 60, undefined, null, [
      ...teams,
    ]);
    expect(sent.sheets).toEqual(teams);
    expect(envelope(dispatch, bindings as Env, 60)).not.toHaveProperty(
      "sheets",
    );
  });
});
