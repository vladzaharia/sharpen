import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { Core } from "../src/core/module";
import {
  scheduledScout,
  scoutResponse,
  scoutSchedule,
  scoutTeams,
} from "../src/team/coaching/scout";
import { opponentKey } from "../src/team/coaching/signals";
import type { FeedResponse } from "../src/team/league/provider";
import { leagueSources } from "../src/team/league/source";
import { teamModule } from "../src/team/module";
import { outbound } from "./setup";

const source = leagueSources().find((s) =>
  s.scopes.schedule?.includes("results"),
);
if (!source?.league) throw new Error("Missing public schedule source");
const provider = source.id,
  league = source.league.refs[0],
  season = "81";
const now = Date.parse("2030-01-01T12:00:00Z") / 1000;
const id = (ref: string, s = season) =>
  JSON.stringify([provider, league, s, ref]);
const team = "commission",
  opponent = id("2");
const shop = (name = "scouting") =>
  (env as { WORKSHOPS: DurableObjectNamespace }).WORKSHOPS.getByName(name);
type Sent = {
  guild: string;
  id: string;
  key: string;
  page: string;
  scope?: string;
};
function harness(storage: DurableObjectStorage, guildId: string) {
  const sent: Sent[] = [];
  const unused = async () => {
    throw new Error("Unexpected operation");
  };
  const core: Core = {
    storage,
    league: {
      guildId,
      fetch: "full",
      feed: (requested) => {
        expect(requested).toBe(provider);
        return {
          async request(guild, id, { key, page }, scope) {
            sent.push({ guild, id, key, page, scope });
          },
          image: unused,
          scope: unused,
          status: unused,
          reserve: unused,
          forget: unused,
        };
      },
    },
  };
  return {
    core,
    sql: storage.sql,
    sent,
    schedule: (count = 3, rival = opponent, at = now) =>
      scoutSchedule(core, team, rival, count, at),
    answer: (
      { id, key }: Sent,
      body: string,
      extra: Partial<FeedResponse> = {},
      at = now,
    ) =>
      storage.transactionSync(() =>
        scoutResponse(
          core,
          id,
          {
            key,
            status: 200,
            body,
            fromCache: false,
            fetchedAt: at * 1000,
            ...extra,
          },
          at,
        ),
      ),
  };
}
type Context = ReturnType<typeof harness>;
function setup(sql: SqlStorage) {
  sql.exec(
    "INSERT INTO teams(id,name) VALUES (?,'Local'),('other','Other')",
    team,
  );
  sql.exec(
    "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES(?,1,1),('other',1,1)",
    team,
  );
  sql.exec(
    "INSERT INTO team_game_settings(team_id,game_minutes) VALUES(?,90)",
    team,
  );
  sql.exec(
    "INSERT INTO team_league_links(team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at) VALUES (?,?,?,?,'1','admin',1)",
    team,
    provider,
    league,
    season,
  );
  sql.exec(
    "INSERT INTO league_seasons(provider,league_ref,season_ref,discovered_at,state) VALUES (?,?,?,0,'imported')",
    provider,
    league,
    season,
  );
  for (const [ref, name, s] of [
    ["1", "Local"],
    ["2", "Visitors"],
    ["3", "Visitors B"],
    ["4", "Old", "70"],
  ] as const) {
    sql.exec(
      "INSERT INTO league_teams(provider,league_ref,season_ref,league_team_ref,name,seen_at) VALUES(?,?,?,?,?,1)",
      provider,
      league,
      s ?? season,
      ref,
      name,
    );
  }
}
function run<T>(
  f: (ctx: Context) => T | Promise<T>,
  seed = true,
  name = "scouting",
) {
  return runInDurableObject(shop(name), (_, state) => {
    if (seed) setup(state.storage.sql);
    return f(harness(state.storage, name));
  });
}
function row(
  ref: number,
  home = "Visitors",
  away = "Visitors B",
  date = "2029-12-28",
  time = "3:15 PM",
  rink = "East ice",
  final = true,
) {
  return [
    date,
    time,
    `"${rink}"`,
    home,
    away,
    final ? `/scoresheet-complete/${ref}` : `/scoresheet/${ref}`,
  ].join(",");
}
const csv = (...rows: string[]) =>
  ["Date,Time,Arena,Home Team,Away Team,Scoresheet", ...rows].join("\n");
const sample = csv(row(10), row(11, "Local", "Visitors"));
const first = (sent: Sent[]) => {
  if (!sent[0]) throw new Error("Missing schedule request");
  return sent[0];
};

describe("Hone+ opponent discovery", () => {
  it("limits choices to this team's active competition and local games, without exposing other clubs' calendars", () =>
    run(async ({ sql, schedule, sent }) => {
      sql.exec(
        `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,created_at,updated_at) VALUES
    ('m',?,1,2,'UTC','2029-12-10','12:00','Town','manual',1,1),
    ('p','other',1,2,'UTC','2029-12-10','12:00','Private','manual',1,1)`,
        team,
      );
      expect(scoutTeams(sql, team)).toEqual([
        { id: JSON.stringify(["name", "town"]), name: "Town" },
        {
          id: opponentKey({
            provider,
            league_ref: league,
            season_ref: season,
            opponent_ref: "2",
            opponent: "Visitors",
            opponent_team_id: null,
          }),
          name: "Visitors",
        },
        { id: id("3"), name: "Visitors B" },
      ]);
      expect(scoutTeams(sql, "other")).toEqual([
        { id: '["name","private"]', name: "Private" },
      ]);
      await expect(schedule(3, '["name","town"]')).resolves.toEqual({
        pending: false,
        games: [],
      });
      for (const bad of [
        id("1"),
        id("4", "70"),
        id("9"),
        '["name","private"]',
        "",
      ])
        await expect(schedule(2, bad)).rejects.toMatchObject({
          code: "opponent",
        });
      for (const count of [0, -1, 1.5, 11, NaN])
        await expect(schedule(count)).rejects.toMatchObject({ code: "count" });
      expect(sent).toHaveLength(0);
    }));

  it("makes no scout request when any feature switch, active link or fetch permission is missing", () =>
    run(async ({ core, sql, schedule, sent }) => {
      for (const [off, on] of [
        ["INSERT INTO server_hone VALUES(1,0)", "DELETE FROM server_hone"],
        ["UPDATE team_hone SET enabled=0", "UPDATE team_hone SET enabled=1"],
        [
          "UPDATE team_hone SET plus_enabled=0",
          "UPDATE team_hone SET plus_enabled=1",
        ],
        [
          "UPDATE team_league_links SET conflict='relink'",
          "UPDATE team_league_links SET conflict=NULL",
        ],
        [
          "UPDATE league_seasons SET removed_at=1",
          "UPDATE league_seasons SET removed_at=NULL",
        ],
        [
          "UPDATE league_seasons SET state='archived'",
          "UPDATE league_seasons SET state='imported'",
        ],
        ["UPDATE teams SET archived_at=1", "UPDATE teams SET archived_at=NULL"],
      ] as const) {
        sql.exec(off);
        expect(scoutTeams(sql, team)).toEqual([]);
        await expect(schedule()).rejects.toMatchObject({ code: "opponent" });
        sql.exec(on);
      }
      core.env = { LEAGUE_SOURCES_OFF: provider } as Core["env"];
      await expect(schedule()).rejects.toMatchObject({ code: "opponent" });
      core.env = undefined;
      if (!core.league) throw new Error("Missing test port");
      core.league.fetch = "off";
      await expect(schedule()).rejects.toMatchObject({ code: "unavailable" });
      core.league.fetch = "full";
      core.storage.kv.put("settings", { team: { fetchScope: "off" } });
      await expect(schedule()).rejects.toMatchObject({ code: "unavailable" });
      expect(sent).toEqual([]);
      expect(sql.exec("SELECT * FROM league_jobs").toArray()).toEqual([]);
    }));

  it("drives a public season read through the registry and returns the newest eligible finals on both sides", () =>
    run(async ({ core, sql, schedule, sent, answer }) => {
      core.storage.kv.put("settings", { team: { fetchScope: "schedule" } });
      expect(await Promise.all([schedule(1), schedule(2)])).toEqual([
        { pending: true, games: [] },
        { pending: true, games: [] },
      ]);
      expect(sent).toEqual([
        expect.objectContaining({
          guild: "scouting",
          page: "schedule",
          scope: "schedule",
        }),
      ]);
      const request = first(sent);
      const body = csv(
        row(1, "Visitors", "Visitors B", "2029-12-19"),
        row(
          2,
          "Visitors B",
          "Visitors",
          "2029-12-20",
          "6:15 PM",
          "Kraken Community Iceplex, Rink 2",
        ),
        row(3, "Visitors", "Local", "2029-12-21"),
        row(4, "Visitors", "Visitors B", "2029-12-22", "2:00 PM", "", true),
        row(
          5,
          "Visitors",
          "Visitors B",
          "2029-12-23",
          "2:00 PM",
          "East ice",
          false,
        ),
        row(6, "Visitors", "Visitors B", "2029-12-24", "2:00 PM", "TBD"),
        row(7, "Visitors", "Unlinked", "2029-12-25"),
        row(8, "Visitors", "Visitors B", "2030-01-02"),
        row(9, "Visitors", "Visitors B", "2030-01-01", "3:15 AM"),
        row(10, "Visitors", "Visitors B", "2029-11-04", "1:30 AM"),
        row(11, "Visitors", "Visitors B", "2029-03-11", "2:30 AM"),
        row(12, "Visitors", "Forfeit Loss"),
        row(13, "Visitors", "Visitors B", "2029-12-25", ""),
      );
      answer(request, body);
      answer(request, "duplicate");
      const result = await schedule(10);
      expect(result).toEqual({
        pending: false,
        games: [
          {
            key: id("2"),
            home: id("3"),
            away: opponent,
            homeName: "Visitors B",
            awayName: "Visitors",
            rink: "Kraken Community Iceplex, Rink 2",
            venue: "Kraken Community Iceplex",
            surface: "Rink 2",
            minutes: 90,
            startsAt: Date.parse("2029-12-21T02:15:00Z") / 1000,
          },
          {
            key: id("1"),
            home: opponent,
            away: id("3"),
            homeName: "Visitors",
            awayName: "Visitors B",
            rink: "East ice",
            minutes: 90,
            startsAt: Date.parse("2029-12-19T23:15:00Z") / 1000,
          },
        ],
      });
      expect((await schedule(1)).games).toEqual(result.games.slice(0, 1));
      const approved = result.games[0];
      if (!approved) throw new Error("Missing result");
      expect(scheduledScout(core, team, approved, now)).toEqual(approved);
      expect(
        scheduledScout(
          core,
          team,
          { ...approved, startsAt: approved.startsAt + 60 },
          now,
        ),
      ).toBe(false);
      expect(
        scheduledScout(
          core,
          team,
          { ...approved, minutes: approved.minutes + 1 },
          now,
        ),
      ).toBe(false);
      expect(
        scheduledScout(core, team, { ...approved, key: id("wrong") }, now),
      ).toBe(false);
      expect(sent).toHaveLength(1);
      expect(sql.exec("SELECT * FROM games").toArray()).toEqual([]);
      expect(outbound).not.toHaveBeenCalled();
    }));

  it("uses final division results by game, ignores conflicting and ambiguous identities and shares a canonical key", () =>
    run(async ({ sql, schedule, sent, answer }) => {
      sql.exec(
        "INSERT INTO league_teams(provider,league_ref,season_ref,league_team_ref,name,seen_at) VALUES(?,?,?,'9','Visitors B',1)",
        provider,
        league,
        season,
      );
      for (const [ref, division, other] of [
        ["10", "first", "3"],
        ["12", "first", "3"],
        ["12", "second", "9"],
      ] as const)
        sql.exec(
          "INSERT INTO division_results(provider,league_ref,season_ref,division_ref,game_ref,home_ref,away_ref,home_score,away_score,fetched_at) VALUES(?,?,?, ?,?,'2',?,2,1,1)",
          provider,
          league,
          season,
          division,
          ref,
          other,
        );
      await schedule();
      const body = csv(row(10), row(11), row(12));
      answer(first(sent), body);
      const games = (await schedule()).games;
      expect(games.map((g) => g.key)).toEqual([id("10")]);
      await schedule(3, id("3"));
      answer(first(sent.slice(1)), body);
      expect((await schedule(3, id("3"))).games).toEqual(games);
    }));

  it("survives eviction, ignores unrelated deliveries and accepts a coalesced league response exactly once", async () => {
    const request = await run(async ({ schedule, sent }) => {
      await schedule();
      return first(sent);
    });
    await evictDurableObject(shop());
    await run(async ({ schedule, sent, answer }) => {
      answer(request, sample, { key: "different" });
      answer({ ...request, id: "hone-scout:old" }, sample);
      expect((await schedule()).pending).toBe(true);
      answer({ ...request, id: "schedule-check:ordinary" }, sample);
      expect(sent).toEqual([]);
    }, false);
    await evictDurableObject(shop());
    await run(async ({ schedule, sent }) => {
      expect((await schedule()).games.map((g) => g.key)).toEqual([id("10")]);
      expect(sent).toEqual([]);
    }, false);
    await run(
      async ({ schedule, sent, answer }) => {
        answer(request, sample);
        expect((await schedule()).pending).toBe(true);
        expect(sent).toHaveLength(1);
      },
      true,
      "different-server",
    );
  });

  it("rejects a revoked link while a response is in flight and hides a cached schedule after permission loss", () =>
    run(async ({ sql, schedule, sent, answer }) => {
      await schedule();
      sql.exec("UPDATE team_hone SET plus_enabled=0");
      answer(first(sent), sample);
      sql.exec("UPDATE team_hone SET plus_enabled=1");
      expect((await schedule()).pending).toBe(true);
      answer(first(sent.slice(1)), sample);
      expect((await schedule()).games).toHaveLength(1);
      sql.exec("DELETE FROM team_league_links");
      await expect(schedule()).rejects.toMatchObject({ code: "opponent" });
    }));

  it("reports a refused feed safely and retries after backoff", () =>
    run(async ({ schedule, sent, answer }) => {
      await schedule();
      answer(first(sent), "", { status: 0, refused: "budget" });
      await expect(schedule()).rejects.toMatchObject({
        name: "ScoutError",
        code: "feed",
      });
      expect(sent).toHaveLength(1);
      expect((await schedule(2, opponent, now + 61)).pending).toBe(true);
      answer(first(sent.slice(1)), sample, {}, now + 61);
      expect((await schedule(2, opponent, now + 61)).games).toHaveLength(1);
    }));

  it("checks the feature again when schedule planning yields", () =>
    run(async ({ sql, schedule, sent }) => {
      const opening = schedule();
      sql.exec("UPDATE team_hone SET enabled=0");
      await expect(opening).rejects.toMatchObject({ code: "opponent" });
      expect(sent).toEqual([]);
    }));
  it("rechecks a cached page against newly linked own games and fills the last ten in order", () =>
    run(async ({ sql, schedule, sent, answer }) => {
      await schedule(10);
      const rows = Array.from({ length: 12 }, (_, i) =>
        row(100 + i, "Visitors", "Visitors B", `2029-12-${10 + i}`),
      );
      answer(first(sent), csv(...rows));
      const keys = (top: number) =>
        Array.from({ length: 10 }, (_, i) => id(String(top - i)));
      expect((await schedule(10)).games.map((g) => g.key)).toEqual(keys(111));
      sql.exec(
        `INSERT INTO games(id,team_id,provider,league_ref,season_ref,game_ref,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,created_at,updated_at)
      VALUES('ours',?,?,?,?,'111',1,2,'UTC','2029-12-21','15:15','Visitors','league',1,1)`,
        team,
        provider,
        league,
        season,
      );
      expect((await schedule(10)).games.map((g) => g.key)).toEqual(keys(110));
      expect(sent).toHaveLength(1);
    }));

  it("shares a public read across authorized teams but keeps each team's own games and duration separate", () =>
    run(async ({ core, sql, schedule, sent, answer }) => {
      sql.exec(
        "INSERT INTO team_league_links(team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at) VALUES('other',?,?,?,'3','admin',1)",
        provider,
        league,
        season,
      );
      await schedule();
      await scoutSchedule(core, "other", opponent, 3, now);
      expect(sent).toHaveLength(1);
      answer(first(sent), sample);
      expect((await schedule()).games.map((g) => [g.key, g.minutes])).toEqual([
        [id("10"), 90],
      ]);
      expect(
        (await scoutSchedule(core, "other", opponent, 3, now)).games.map(
          (g) => [g.key, g.minutes],
        ),
      ).toEqual([[id("11"), 75]]);
    }));

  it("consumes the Workshop league hook with the linked timezone and leaves ordinary schedules alone", () =>
    run(async ({ core, sql, schedule, sent }) => {
      sql.exec("UPDATE team_league_sources SET zone='America/New_York'");
      await schedule();
      const { id: job, key } = first(sent);
      core.storage.transactionSync(() =>
        teamModule.league?.(core, job, {
          key,
          status: 200,
          body: sample,
          fromCache: true,
          fetchedAt: now * 1000,
        }),
      );
      expect((await schedule()).games.map((g) => [g.key, g.startsAt])).toEqual([
        [id("10"), Date.parse("2029-12-28T20:15:00Z") / 1000],
      ]);
      expect(sql.exec("SELECT * FROM league_jobs").toArray()).toEqual([]);
      expect(sql.exec("SELECT * FROM games").toArray()).toEqual([]);
      expect(outbound).not.toHaveBeenCalled();
    }));
});
