import { runInDurableObject } from "cloudflare:test";
import { env as bindings } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Core } from "../src/core/module";
import { platformCredits } from "../src/credits/report";
import type { Env } from "../src/env";
import {
  nextOpponent,
  scoutLimit,
  scoutLimitAll,
  scoutMonth,
  scoutReadingMicros,
} from "../src/team/coaching/auto-scout";
import { headKey, recordKey } from "../src/team/coaching/record/form";
import list from "../src/team/coaching/record/stats.json";
import { archivePrefix } from "../src/team/coaching/replays";
import { videoUsage } from "../src/team/coaching/resources";
import { scoutResponse } from "../src/team/coaching/scout";
import { scoutReports } from "../src/team/coaching/scout-report";
import {
  autoScoutResponse,
  autoScoutWake,
  runAutoScout,
  sheetWait,
} from "../src/team/coaching/scout-run";
import { scoutFiles, takeScoutRecord } from "../src/team/coaching/scout-take";
import { tellScout } from "../src/team/coaching/scout-tell";
import type { CoachingActor } from "../src/team/coaching/view";
import { leagueSources } from "../src/team/league/source";
import { teamModule } from "../src/team/module";
import madeUp from "./fixtures/record/made-up.json";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

const found = leagueSources().find((s) =>
  s.scopes.schedule?.includes("results"),
);
if (!found?.league) throw new Error("Missing public schedule source");
const provider = found.id;
const league = found.league.refs[0] as string;
const id = (ref: string) => JSON.stringify([provider, league, "81", ref]);
const them = id("2");
/** Midnight in Los Angeles. */
const now = Date.parse("2030-01-01T08:00:00Z") / 1000;
const guild = "scouting-run";
const schedule = [
  "Date,Time,Arena,Home Team,Away Team,Scoresheet",
  '2029-12-28,3:15 PM,"Kraken Community Iceplex, Rink 2",Visitors,Visitors B,/scoresheet-complete/10',
].join("\n");

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

function seed(sql: SqlStorage) {
  seedTeam(sql, "t");
  sql.exec("UPDATE teams SET name='Local' WHERE id='t'");
  sql.exec(
    "INSERT INTO team_hone(team_id,plus_enabled,plus_granted,film_from) VALUES('t',1,1,1)",
  );
  sql.exec(
    "INSERT INTO team_game_settings(team_id,game_minutes) VALUES('t',75)",
  );
  sql.exec(
    "INSERT INTO team_league_links(team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at) VALUES ('t',?,?,'81','1','admin',1)",
    provider,
    league,
  );
  sql.exec(
    "INSERT INTO league_seasons(provider,league_ref,season_ref,discovered_at,state) VALUES (?,?,'81',0,'imported')",
    provider,
    league,
  );
  for (const [ref, name] of [
    ["1", "Local"],
    ["2", "Visitors"],
    ["3", "Visitors B"],
  ])
    sql.exec(
      "INSERT INTO league_teams(provider,league_ref,season_ref,league_team_ref,name,seen_at) VALUES(?,?,'81',?,?,1)",
      provider,
      league,
      ref,
      name,
    );
  // A practice in between does not hide the opponent.
  for (const [game, kind, days] of [
    ["practice", "practice", 1],
    ["next", "game", 5],
  ] as const) {
    seedGame(sql, "t", game, days, {});
    sql.exec(
      `UPDATE games SET kind=?,status='scheduled',opponent='Visitors',opponent_ref='2',opponent_team_id=NULL,
       provider=?,league_ref=?,season_ref='81',starts_at=?,ends_at=? WHERE id=?`,
      kind,
      provider,
      league,
      now + days * 86400,
      now + days * 86400 + 5400,
      game,
    );
  }
}

function harness(storage: DurableObjectStorage) {
  const sent: { id: string; key: string; page: string }[] = [];
  const start = vi.fn(async () => {});
  const feed = { schedule };
  const unused = async () => {
    throw new Error("Unexpected operation");
  };
  const env = {
    ...(bindings as Env),
    HONE_PROCESSING: "on",
    HONE_LIVEBARN_EMAIL: "test-only@example.invalid",
    HONE_LIVEBARN_PASSWORD: "test-only-password",
    HONE_OPENAI_API_KEY: "test-only",
    HONE_RUNNERS: { getByName: () => ({ start }) },
  } as unknown as Env;
  const core: Core = {
    storage,
    env,
    league: {
      guildId: guild,
      fetch: "full",
      feed: () => ({
        async request(_guild, id, { key, page }) {
          sent.push({ id, key, page });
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
  const answerSchedule = () => {
    const asked = sent.at(-1);
    if (!asked) throw new Error("Nothing was asked");
    storage.transactionSync(() =>
      scoutResponse(
        core,
        asked.id,
        {
          key: asked.key,
          status: 200,
          body: feed.schedule,
          fromCache: false,
          fetchedAt: now * 1000,
        },
        now,
      ),
    );
  };
  return {
    feed,
    core,
    env,
    sql,
    sent,
    start,
    async order(at = now) {
      await runAutoScout(core, at);
      answerSchedule();
      await runAutoScout(core, at + 120);
    },
    jobs: () =>
      sql
        .exec<{ id: string; state: string }>("SELECT id,state FROM hone_jobs")
        .toArray(),
    report: () => {
      const [row] = sql
        .exec<{
          opponent: string;
          rows: string | null;
          reason: string | null;
        }>(
          "SELECT opponent,rows,reason FROM hone_scout_reads WHERE team_id='t'",
        )
        .toArray();
      return row && { ...row, rows: row.rows && JSON.parse(row.rows) };
    },
    page: () => scoutReports(sql, "t"),
  };
}
type Context = ReturnType<typeof harness>;
let servers = 0;
const run = (
  f: (ctx: Context, storage: DurableObjectStorage) => Promise<void>,
) =>
  runInDurableObject(
    (bindings as Env).WORKSHOPS.getByName(`${guild}-${++servers}`),
    async (_, state) => {
      seed(state.storage.sql);
      await f(harness(state.storage), state.storage);
      expect(outbound).not.toHaveBeenCalled();
    },
  );

const bytes = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const prefixOf = (job: string) => archivePrefix(guild, "t", job, false);
const stored = async (env: Env, job: string) =>
  (await env.HONE_FILM.list({ prefix: prefixOf(job) })).objects.map(
    (o) => o.key,
  );

/** What the runner leaves of a reading without plays, with these numbers on the film. */
async function home(ctx: Context, numbers: unknown[]) {
  const [job] = ctx.jobs();
  if (!job) throw new Error("Nothing ordered");
  const prefix = prefixOf(job.id);
  const head = madeUp.head as unknown as {
    parts: Record<string, { make: string; files: number }>;
  };
  const put = (key: string, value: string | Uint8Array) =>
    ctx.env.HONE_FILM.put(key, value);
  await put(headKey(prefix), JSON.stringify(head));
  for (const [part, minutes] of Object.entries(madeUp.files))
    for (const [n, text] of Object.entries(minutes)) {
      const made = head.parts[part];
      if (made)
        await put(
          recordKey(prefix, part as "clock", made.make, Number(n), made.files),
          bytes(text),
        );
    }
  await put(scoutFiles(prefix).tally, bytes(madeUp.tally.file));
  await put(scoutFiles(prefix).numbers, JSON.stringify(numbers));
  ctx.sql.exec("UPDATE hone_jobs SET state='complete',updated=?", now + 200);
  return job.id;
}
const worn = (color: number, numbers: number[]) =>
  numbers.map((n, i) => [i + 1, n, color, 3, 90, 0, 10]);
const sheet = {
  home: { skaters: [4, 8, 15, 16, 23, 42], goalies: [30] },
  away: { skaters: [3, 7, 11, 19, 27, 55], goalies: [31] },
};

describe("the message about a scouting report", () => {
  const notices = (sql: SqlStorage) =>
    sql
      .exec<{ id: string; message: string; ring: string }>(
        "SELECT id,message,ring FROM notices WHERE id LIKE 'hone-scout:%'",
      )
      .toArray();
  const captain = (sql: SqlStorage) => {
    sql.exec("INSERT INTO people(id,name) VALUES ('p','Skater')");
    sql.exec(
      "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES ('t','r','test',0)",
    );
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES ('1','p','[\"r\"]')",
    );
    sql.exec(
      "INSERT INTO team_rank_overrides(team_id,person_id,rank,set_by,set_at) VALUES ('t','p','captain','test',0)",
    );
  };
  it("goes to the Captain once for each opponent", () =>
    run(async (ctx) => {
      captain(ctx.sql);
      ctx.sql.exec("UPDATE games SET opponent='Owls' WHERE id='next'");
      const opponent = nextOpponent(ctx.sql, "t", now)?.opponent ?? "";
      const one = { teamId: "t", opponent };
      tellScout(ctx.core, one, now);
      tellScout(ctx.core, one, now);
      expect(notices(ctx.sql)).toMatchObject([
        { id: `hone-scout:t:${opponent}:1`, ring: "captain.today" },
      ]);
      const message = notices(ctx.sql)[0]?.message;
      expect(message).toContain("Scouting: Owls");
      expect(message).toContain("Open in Rally");
    }));

  it("writes the opponent's name as typed, without its markup", () =>
    run(async (ctx) => {
      captain(ctx.sql);
      ctx.sql.exec("UPDATE games SET opponent='**Owls**' WHERE id='next'");
      const opponent = nextOpponent(ctx.sql, "t", now)?.opponent ?? "";
      tellScout(ctx.core, { teamId: "t", opponent }, now);
      expect(notices(ctx.sql)[0]?.message).toContain("\\\\*\\\\*Owls");
    }));

  it("says nothing of a reading with too little in it", () =>
    run(async (ctx) => {
      captain(ctx.sql);
      await ctx.order();
      const job = await home(ctx, [
        ...worn(1, [4, 8, 15]),
        ...worn(6, [3, 7, 11]),
      ]);
      ctx.core.storage.kv.put(`hone-scout:numbers:${job}`, sheet);
      await runAutoScout(ctx.core, now + 900);
      expect(notices(ctx.sql)).toEqual([]);
    }));
});

describe("scouting by itself", () => {
  it("orders one game of the next opponent once, however often it runs", () =>
    run(async (ctx) => {
      await ctx.order();
      await Promise.all([
        runAutoScout(ctx.core, now + 900),
        runAutoScout(ctx.core, now + 900),
      ]);
      expect(ctx.jobs()).toMatchObject([{ state: "reserved" }]);
      expect(ctx.start).toHaveBeenCalledTimes(1);
      expect(ctx.report()).toMatchObject({
        opponent: them,
        rows: null,
        reason: null,
      });
    }));

  it("orders a team whose games are set longer than a film may be", () =>
    run(async (ctx) => {
      ctx.sql.exec("UPDATE team_game_settings SET game_minutes=240");
      await ctx.order();
      expect(ctx.jobs()).toMatchObject([{ state: "reserved" }]);
    }));

  it("shows the month to the manager in minutes and to the operator in dollars", () =>
    run(async (ctx) => {
      await ctx.order();
      const actor = { teamId: "t", review: false, now };
      const usage = videoUsage(ctx.sql, actor as CoachingActor, ctx.env);
      expect(usage.scouting).toEqual({ games: 1, minutes: 90, limit: 600 });
      expect(usage.used.footageMinutes).toBe(0);
      expect(JSON.stringify(usage)).not.toMatch(/micros/i);
      const costs = platformCredits(ctx.sql, now, { teamId: "t" }).report
        ?.costs;
      expect(costs).toMatchObject({
        scouting: scoutReadingMicros,
        scoutingLimit: scoutLimit.micros,
      });
    }));

  it("waits for the night", () =>
    run(async (ctx) => {
      await ctx.order(now + 12 * 3600);
      expect(ctx.jobs()).toEqual([]);
      expect(autoScoutWake(ctx.core.storage, now + 12 * 3600)).not.toEqual([]);
    }));

  it("buys nothing beyond every server's month", () =>
    run(async (ctx) => {
      const coordinator = ctx.env.HONE_COORDINATOR.getByName("installation");
      expect(
        await coordinator.claimScout(
          "others",
          scoutMonth(now),
          0,
          scoutLimitAll.minutes,
        ),
      ).toBe(true);
      await ctx.order();
      expect(ctx.jobs()).toEqual([]);
      await coordinator.releaseScout("others");
    }));

  it("keeps figures, and no record or number, once the record is home", () =>
    run(async (ctx) => {
      await ctx.order();
      const job = await home(ctx, [
        ...worn(1, [4, 8, 15]),
        ...worn(6, [3, 7, 11]),
      ]);
      ctx.core.storage.kv.put(`hone-scout:numbers:${job}`, sheet);
      await runAutoScout(ctx.core, now + 900);
      await runAutoScout(ctx.core, now + 1800);
      expect(ctx.report()).toMatchObject({
        rows: { theirs: [] },
        reason: null,
      });
      expect(ctx.page()).toMatchObject([
        { state: "figures", game: { vs: expect.any(String) }, theirs: [] },
      ]);
      // Nothing by player or number is in what a page gets.
      expect(JSON.stringify(ctx.page())).not.toMatch(/skaters|number|goalie/);
      expect(scoutReports(ctx.sql, "u")).toEqual([]);
      expect(await stored(ctx.env, job)).toEqual([]);
      expect([
        ...ctx.core.storage.kv.list({ prefix: "hone-scout:numbers" }),
      ]).toEqual([]);
      expect(ctx.jobs()).toHaveLength(1);
    }));

  it.each([
    ["at home", true],
    ["away", false],
  ])(
    "counts the side that wears the numbers of an opponent %s",
    (_, theyHome) =>
      run(async (ctx) => {
        await ctx.order();
        ctx.sql.exec(
          `UPDATE hone_scout_reads SET game=json_set(game,
             '$.home',iif(?1,opponent,'another'),'$.away',iif(?1,'another',opponent))`,
          theyHome ? 1 : 0,
        );
        const [theirs, other] = theyHome
          ? [sheet.home, sheet.away]
          : [sheet.away, sheet.home];
        const job = await home(ctx, [
          ...worn(1, theirs.skaters.slice(0, 3)),
          ...worn(6, other.skaters.slice(0, 3)),
        ]);
        // The two sides change after different times: side a, in color 1, sooner.
        const steps = (at: number) =>
          Array.from({ length: 16 }, (_, i) => (i === at ? 200 : 0));
        const tally = {
          list: list.version,
          keys: ["shift", "play"],
          rows: [0, -1].map((side) => [side, 1, 1, 3000, 4000]),
          bins: [
            [0, 1, 0, steps(3)],
            [-1, 1, 0, steps(9)],
          ],
        };
        await ctx.env.HONE_FILM.put(
          scoutFiles(prefixOf(job)).tally,
          await new Response(
            new Blob([JSON.stringify(tally)])
              .stream()
              .pipeThrough(new CompressionStream("gzip")),
          ).arrayBuffer(),
        );
        ctx.core.storage.kv.put(`hone-scout:numbers:${job}`, sheet);
        await runAutoScout(ctx.core, now + 900);
        const at = list.stats.find((s) => s.id === "team_shift")?.steps ?? [];
        const [kept] = ctx.report()?.rows?.theirs ?? [];
        expect(kept).toMatchObject({ id: "shift" });
        expect(kept.value).toBeGreaterThanOrEqual(at[3] as number);
        expect(kept.value).toBeLessThanOrEqual(at[4] as number);
      }),
  );

  it("keeps only the reason when the side is not clear", () =>
    run(async (ctx) => {
      await ctx.order();
      const job = await home(ctx, worn(1, [4]));
      ctx.core.storage.kv.put(`hone-scout:numbers:${job}`, sheet);
      await runAutoScout(ctx.core, now + 900);
      expect(ctx.report()).toMatchObject({ rows: null, reason: "side" });
      expect(ctx.page()).toMatchObject([{ state: "sides" }]);
      expect(await stored(ctx.env, job)).toEqual([]);
    }));

  it("says the record is gone when it is, and leaves nothing", () =>
    run(async (ctx) => {
      await ctx.order();
      const job = await home(ctx, []);
      await ctx.env.HONE_FILM.delete(headKey(prefixOf(job)));
      ctx.core.storage.kv.put(`hone-scout:numbers:${job}`, sheet);
      await runAutoScout(ctx.core, now + 900);
      expect(ctx.report()).toMatchObject({ reason: "record" });
      expect(await stored(ctx.env, job)).toEqual([]);
    }));

  it.each(["failed", "cancelled"])(
    "keeps why a %s reading gave nothing",
    (state) =>
      run(async (ctx) => {
        await ctx.order();
        ctx.sql.exec("UPDATE hone_jobs SET state=?", state);
        await runAutoScout(ctx.core, now + 900);
        await runAutoScout(ctx.core, now + 1800);
        expect(ctx.report()).toMatchObject({ reason: state });
        expect(ctx.jobs()).toHaveLength(1);
      }),
  );

  it("removes the record when the league has no sheet for it in time", () =>
    run(async (ctx) => {
      await ctx.order();
      const job = await home(ctx, worn(1, [4, 8, 15]));
      await runAutoScout(ctx.core, now + 200 + sheetWait);
      expect(ctx.report()).toMatchObject({ reason: "no_sheet" });
      expect(await stored(ctx.env, job)).toEqual([]);
    }));

  it("asks for the sheet as the job begins, and not when `begin` comes again", () =>
    run(async (ctx) => {
      await ctx.order();
      const [job] = ctx.jobs();
      const sheetsAsked = () => ctx.sent.filter((s) => s.page === "scoresheet");
      await runInDurableObject(
        (bindings as Env).WORKSHOPS.getByName(`${guild}-${servers}`),
        async (workshop) => {
          const stubbed = workshop as unknown as {
            leagueCore: () => Core;
            serverIdOrNull: () => string;
            teamOff: () => string | null;
          };
          vi.spyOn(stubbed, "teamOff").mockReturnValue(null);
          vi.spyOn(stubbed, "leagueCore").mockReturnValue(ctx.core);
          vi.spyOn(stubbed, "serverIdOrNull").mockReturnValue(guild);
          // The order's own month and keys.
          vi.spyOn(Date, "now").mockReturnValue((now + 180) * 1000);
          Object.assign(workshop, { env: ctx.env });
          const ticket = { guildId: guild, teamId: "t", id: job?.id as string };
          for (let delivery = 0; delivery < 2; delivery++)
            expect(
              await workshop.honeLifecycle(ticket, { action: "begin" }),
            ).toMatchObject({ state: "running", allowed: true });
          await vi.waitFor(() => expect(sheetsAsked()).toHaveLength(1));
          vi.restoreAllMocks();
        },
      );
    }));

  it("takes numbers alone from a sheet that arrives", () =>
    run(async (ctx) => {
      await ctx.order();
      const [job] = ctx.jobs();
      const { default: body } = await import(
        "./fixtures/khl/g53470_game_53470_scoresheet_complete.html?raw"
      );
      ctx.core.storage.kv.put("hone-scout:sheet:k", [
        { job: job?.id, provider: "khl", gameRef: "53470" },
      ]);
      autoScoutResponse(ctx.core, {
        key: "k",
        status: 200,
        body,
        fromCache: false,
        fetchedAt: now * 1000,
      });
      const kept = ctx.core.storage.kv.get(`hone-scout:numbers:${job?.id}`);
      expect(JSON.stringify(kept)).toMatch(
        /^\{"home":\{"skaters":\[[\d,]+\],"goalies":\[[\d,]*\]\},"away":/,
      );
    }));

  const marks = (kv: SyncKvStorage) => [
    ...kv.list({ prefix: "hone-scout:sheet:" }),
  ];

  it.each([
    ["a missing page", { status: 404 }, 0],
    ["a page gone", { status: 410 }, 0],
    ["a refusal for good", { status: 0, refused: "disallowed" }, 0],
    ["a budget spent", { status: 0, refused: "budget" }, 1],
    ["a server's fault", { status: 500 }, 1],
  ] as const)(
    "keeps the mark of a page only while it is tried again, after %s",
    (_, answer, left) =>
      run(async (ctx) => {
        ctx.core.storage.kv.put("hone-scout:sheet:k", [
          { job: "j", provider: "khl", gameRef: "53470" },
        ]);
        autoScoutResponse(ctx.core, {
          key: "k",
          body: "",
          fromCache: false,
          fetchedAt: now * 1000,
          ...answer,
        });
        expect(marks(ctx.core.storage.kv)).toHaveLength(left);
      }),
  );

  it("waits for no page of a reading it has given up", () =>
    run(async (ctx) => {
      await ctx.order();
      const job = await home(ctx, worn(1, [4, 8, 15]));
      await runAutoScout(ctx.core, now + 900);
      // Another reading waits for the same page.
      const [[key, asked] = []] = marks(ctx.core.storage.kv);
      ctx.core.storage.kv.put(key as string, [
        ...(asked as object[]),
        { job: "other", provider: "khl", gameRef: "53470" },
      ]);
      await runAutoScout(ctx.core, now + 30 * 86400);
      expect(ctx.report()).toMatchObject({ reason: "no_sheet" });
      expect(marks(ctx.core.storage.kv)).toEqual([
        [key, [expect.objectContaining({ job: "other" })]],
      ]);
      expect(await stored(ctx.env, job)).toEqual([]);
    }));

  it("carries on from storage after a restart in every state", () =>
    run(async (ctx, storage) => {
      await ctx.order();
      const again = () => harness(storage);
      const second = again();
      await runAutoScout(second.core, now + 900);
      expect(second.start).not.toHaveBeenCalled();
      const job = await home(ctx, worn(1, [4, 8, 15]));
      // Home, the sheet not here yet: the record waits.
      await runAutoScout(again().core, now + 900);
      expect(await stored(ctx.env, job)).not.toEqual([]);
      // Settled, but stopped before the record was removed.
      ctx.sql.exec("UPDATE hone_scout_reads SET reason='side',read_at=?", now);
      await runAutoScout(again().core, now + 1800);
      expect(await stored(ctx.env, job)).toEqual([]);
      expect(ctx.jobs()).toHaveLength(1);
    }));

  it.each([
    [0, 1],
    [1, 0],
  ])("holds a team's month at its edge (%i over)", (over, jobs) =>
    run(async (ctx) => {
      // The one game on offer is three half hours, 90 minutes.
      ctx.sql.exec(
        `INSERT INTO hone_scout_reads(job,team_id,opponent,game,month,micros,minutes,at,reason,cleared)
         VALUES('spent','t','other','{}',?,0,?,?,'side',1)`,
        scoutMonth(now),
        600 - 90 + over,
        now,
      );
      await ctx.order();
      expect(ctx.jobs()).toHaveLength(jobs);
    }),
  );

  const earlier =
    '2029-12-26,3:15 PM,"Kraken Community Iceplex, Rink 2",Visitors B,Visitors,/scoresheet-complete/11';
  const ordered = (sql: SqlStorage) =>
    sql
      .exec<{ opponent: string; key: string | null }>(
        "SELECT opponent,json_extract(game,'$.key') key FROM hone_scout_reads ORDER BY at,rowid",
      )
      .toArray();
  const month = scoutMonth(now);
  const claimable = async (env: Env) => {
    const coordinator = env.HONE_COORDINATOR.getByName("installation");
    const free = await coordinator.claimScout(
      "probe",
      month,
      0,
      scoutLimitAll.minutes,
    );
    await coordinator.releaseScout("probe");
    return free;
  };

  it.each(["failed", "cancelled", "record"])(
    "reads one more game of an opponent after a reading ends as %s",
    (state) =>
      run(async (ctx) => {
        ctx.feed.schedule = `${schedule}\n${earlier}`;
        await ctx.order();
        const end = async (at: number) => {
          // A job that is gone leaves no record either.
          if (state === "record") ctx.sql.exec("DELETE FROM hone_jobs");
          else
            ctx.sql.exec(
              "UPDATE hone_jobs SET state=? WHERE state='reserved'",
              state,
            );
          await runAutoScout(ctx.core, at);
          await ctx.order(at + 300);
        };
        await end(now + 900);
        const games = ordered(ctx.sql).map((r) => r.key);
        expect(new Set(games).size).toBe(2);
        await end(now + 1800);
        expect(ordered(ctx.sql)).toHaveLength(2);
      }),
  );

  it("settles a tally that does not unpack as a lost record", () =>
    run(async (ctx) => {
      await ctx.order();
      const job = await home(ctx, worn(1, [4, 8, 15]));
      await ctx.env.HONE_FILM.put(scoutFiles(prefixOf(job)).tally, "torn");
      ctx.core.storage.kv.put(`hone-scout:numbers:${job}`, sheet);
      await runAutoScout(ctx.core, now + 900);
      expect(ctx.report()).toMatchObject({ reason: "record" });
      expect(await stored(ctx.env, job)).toEqual([]);
    }));

  it("orders the second opponent of a day once the first is read", () =>
    run(async (ctx) => {
      seedGame(ctx.sql, "t", "later", 5, {});
      ctx.sql.exec(
        `UPDATE games SET kind='game',status='scheduled',opponent='Visitors B',opponent_ref='3',opponent_team_id=NULL,
         provider=?,league_ref=?,season_ref='81',starts_at=?,ends_at=? WHERE id='later'`,
        provider,
        league,
        now + 5 * 86400 + 7200,
        now + 5 * 86400 + 12600,
      );
      ctx.sql.exec(
        `INSERT INTO hone_scout_reads(job,team_id,opponent,game,month,micros,minutes,at,cleared)
         VALUES('first','t',?,'{}',?,0,0,?,1)`,
        them,
        month,
        now,
      );
      await ctx.order();
      expect(ordered(ctx.sql).map((r) => r.opponent)).toEqual([them, id("3")]);
    }));

  it("gives the second opponent of a day another game than the one the first bought", () =>
    run(async (ctx) => {
      ctx.feed.schedule = `${schedule}\n${earlier}`;
      seedGame(ctx.sql, "t", "later", 5, {});
      ctx.sql.exec(
        `UPDATE games SET kind='game',status='scheduled',opponent='Visitors B',opponent_ref='3',opponent_team_id=NULL,
         provider=?,league_ref=?,season_ref='81',starts_at=?,ends_at=? WHERE id='later'`,
        provider,
        league,
        now + 5 * 86400 + 7200,
        now + 5 * 86400 + 12600,
      );
      await ctx.order();
      await ctx.order(now + 900);
      const reads = ordered(ctx.sql);
      expect(reads.map((r) => r.opponent).sort()).toEqual([them, id("3")]);
      expect(new Set(reads.map((r) => r.key)).size).toBe(2);
    }));

  it("leaves a claim that another order of the same game holds", () =>
    run(async (ctx) => {
      const real = ctx.env.HONE_COORDINATOR;
      const coordinator = real.getByName("installation");
      ctx.env.HONE_COORDINATOR = {
        getByName: () => ({
          signInHold: () => coordinator.signInHold(),
          claimScout: async (...args: [string, string, number, number]) => {
            const made = await coordinator.claimScout(...args);
            // The other order is written, and this one can no longer be made.
            ctx.sql.exec(
              `INSERT INTO hone_scout_reads(job,team_id,opponent,game,month,micros,minutes,at,cleared)
               VALUES('other','t','other',json_object('key',?),?,0,0,?,1)`,
              JSON.parse(args[0])[2],
              month,
              now,
            );
            ctx.sql.exec("UPDATE team_hone SET plus_enabled=0");
            return made;
          },
          releaseScout: (key: string) => coordinator.releaseScout(key),
        }),
      } as unknown as Env["HONE_COORDINATOR"];
      await ctx.order();
      expect(ctx.jobs()).toEqual([]);
      ctx.env.HONE_COORDINATOR = real;
      expect(await claimable(ctx.env)).toBe(false);
    }));

  it.each(["head", "numbers"])(
    "keeps a record whose %s did not arrive for a later pass",
    (lost) =>
      run(async (ctx) => {
        await ctx.order();
        const job = await home(ctx, worn(1, [4, 8, 15]));
        const key =
          lost === "head"
            ? headKey(prefixOf(job))
            : scoutFiles(prefixOf(job)).numbers;
        const broken = () => Promise.reject(new Error("connection lost"));
        const bucket = {
          get: async (name: string) => {
            const found = await ctx.env.HONE_FILM.get(name);
            return name === key
              ? { json: broken, text: broken, arrayBuffer: broken }
              : found;
          },
        } as unknown as R2Bucket;
        await expect(takeScoutRecord(bucket, prefixOf(job))).rejects.toThrow(
          "connection lost",
        );
      }),
  );

  it("does not say there is no film after a reading that failed", () =>
    run(async (ctx) => {
      await ctx.order();
      ctx.sql.exec("UPDATE hone_jobs SET state='failed'");
      await runAutoScout(ctx.core, now + 900);
      await ctx.order(now + 1800);
      expect(ctx.page()).toEqual([]);
    }));

  it("keeps no numbers from a sheet that arrives after the reading is settled", () =>
    run(async (ctx) => {
      await ctx.order();
      const [job] = ctx.jobs();
      ctx.sql.exec("UPDATE hone_scout_reads SET reason='no_sheet'");
      const { default: body } = await import(
        "./fixtures/khl/g53470_game_53470_scoresheet_complete.html?raw"
      );
      ctx.core.storage.kv.put("hone-scout:sheet:k", [
        { job: job?.id, provider: "khl", gameRef: "53470" },
      ]);
      autoScoutResponse(ctx.core, {
        key: "k",
        status: 200,
        body,
        fromCache: false,
        fetchedAt: now * 1000,
      });
      expect([
        ...ctx.core.storage.kv.list({ prefix: "hone-scout:numbers" }),
      ]).toEqual([]);
    }));

  it("gives back the installation's claim when the order throws", () =>
    run(async (ctx) => {
      ctx.sql.exec(
        "CREATE TRIGGER torn BEFORE INSERT ON hone_jobs BEGIN SELECT RAISE(ABORT,'torn'); END",
      );
      await expect(ctx.order()).rejects.toThrow("torn");
      expect(await claimable(ctx.env)).toBe(true);
    }));

  it.each([
    ["cancelled", "UPDATE games SET status='cancelled' WHERE id='next'"],
    ["moved", "UPDATE games SET starts_at=starts_at+86400 WHERE id='next'"],
  ])("orders nothing when our game is %s after the pick", (_, change) =>
    run(async (ctx) => {
      const real = ctx.env.HONE_COORDINATOR;
      const coordinator = real.getByName("installation");
      ctx.env.HONE_COORDINATOR = {
        getByName: () => ({
          signInHold: () => coordinator.signInHold(),
          claimScout: async (...args: [string, string, number, number]) => {
            const made = await coordinator.claimScout(...args);
            ctx.sql.exec(change);
            return made;
          },
          releaseScout: (key: string) => coordinator.releaseScout(key),
        }),
      } as unknown as Env["HONE_COORDINATOR"];
      await ctx.order();
      expect(ctx.jobs()).toEqual([]);
      ctx.env.HONE_COORDINATOR = real;
      expect(await claimable(ctx.env)).toBe(true);
    }),
  );

  it("forgets claims more than a season old", () =>
    run(async (ctx) => {
      const coordinator = ctx.env.HONE_COORDINATOR.getByName("installation");
      await coordinator.claimScout("old", "2028-01", 0, 1);
      await coordinator.claimScout("new", month, 0, 1);
      const kept = await runInDurableObject(coordinator, (_, state) =>
        state.storage.sql
          .exec<{ key: string }>("SELECT key FROM scouted ORDER BY key")
          .toArray(),
      );
      expect(kept.map((r) => r.key)).not.toContain("old");
      await coordinator.releaseScout("new");
    }));

  it("orders nothing for a game that was cancelled", () =>
    run(async (ctx) => {
      ctx.sql.exec("UPDATE games SET status='cancelled' WHERE id='next'");
      await runAutoScout(ctx.core, now);
      expect(ctx.sent).toEqual([]);
      expect(ctx.jobs()).toEqual([]);
    }));
});
