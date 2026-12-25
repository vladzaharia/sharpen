import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Profiles } from "../src/profiles";
import { activeLinks } from "../src/team/league/active";
import { leagueJobResponse } from "../src/team/league/jobs";
import { stageKey } from "../src/team/league/source";
import { leagueTeamOptions } from "../src/team/league/source-view";
import { LEAGUE_SOURCES } from "../src/team/league/sources";
import { seasonNames } from "../src/team/league/sources/khl";
import { applyBatch, planJobs } from "../src/team/league/sync";
import { teamModule } from "../src/team/module";
import { gameSeasonStarted } from "../src/team/posts";
import {
  findSeason,
  leagueSeasons,
  seasonName,
  seasonTick,
} from "../src/team/season";
import { DEFAULT_TEAM_SETTINGS } from "../src/team/settings";
import { myStats } from "../src/team/stats";
import standings from "./fixtures/khl/division_standings_10a.html?raw";
import suspensions from "./fixtures/league-replay/site/suspensions-p1.html?raw";
import { admin, guildId, teamsOff, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const source = Object.values(LEAGUE_SOURCES).find((s) => s.league);
if (!source?.league) throw new Error("Missing league source");
const provider = source.id;
const leagueRef = source.league.refs[0];
const seasonRef = "2120";
const link = { provider, leagueRef, seasonRef, leagueTeamRef: "900" };
const season = [provider, leagueRef, seasonRef].join(":");
const manager = { ...admin, permissions: "0", roles: ["100000000000000043"] };
const now = () => Math.floor(Date.now() / 1000);
const inside = <T>(
  run: (sql: SqlStorage, storage: DurableObjectStorage) => T,
) =>
  runInDurableObject(workshop(), (_, state) =>
    run(state.storage.sql, state.storage),
  );

async function seed() {
  await workshop().bootstrap(guildId);
  await inside((sql, storage) => {
    storage.kv.put("settings", {
      ...storage.kv.get<object>("settings"),
      managerRoleIds: manager.roles,
      team: { ...DEFAULT_TEAM_SETTINGS, autoRollover: true },
    });
    sql.exec("INSERT INTO teams (id,name) VALUES ('t1','Owls')");
    sql.exec(
      `INSERT INTO league_seasons (provider,league_ref,season_ref,discovered_at,first_game_at) VALUES (?,?,?,0,?)`,
      provider,
      leagueRef,
      seasonRef,
      now() + 600,
    );
    sql.exec(
      `INSERT INTO team_league_links (team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at,sync)
      VALUES ('t1',?,?,?,'900','m',1,'auto')`,
      provider,
      leagueRef,
      seasonRef,
    );
  });
}
function addGame(
  sql: SqlStorage,
  id = "past",
  team = "t1",
  status = "scheduled",
) {
  sql.exec(
    `INSERT INTO games (id,team_id,provider,league_ref,season_ref,game_ref,starts_at,ends_at,time_zone,local_date,local_time,source,status,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,'America/Los_Angeles','2024-08-26','17:00','league',?,0,0)`,
    id,
    team,
    provider,
    leagueRef,
    seasonRef,
    id,
    now() - 3600,
    now(),
    status,
  );
}
async function preview() {
  const read = await workshop().teamSeason(admin, season);
  if (!read || read === "forbidden" || !read.removal)
    throw new Error("No season preview");
  return read.removal;
}
const submit = (
  preview: string,
  options: Record<string, unknown> = {},
  actor = admin,
) =>
  workshop().submitTeam(actor, {
    requestId: crypto.randomUUID(),
    action: "season-delete",
    season,
    preview,
    confirmed: true,
    ...options,
  });

describe("Front Office season removal", () => {
  it("takes the season's goals with it and leaves the others", async () => {
    await seed();
    await inside((sql) => {
      for (const at of [season, "other:1:1"])
        sql.exec(
          "INSERT INTO season_goals (team_id,season,kind,number,set_by,set_at,version) VALUES ('t1',?,'wins',5,'m',1,1)",
          at,
        );
    });
    expect(await submit((await preview()).token)).toHaveProperty("result");
    await inside((sql) =>
      expect(sql.exec("SELECT season FROM season_goals").toArray()).toEqual([
        { season: "other:1:1" },
      ]),
    );
  });

  it("takes labels from the season menu alone without creating seasons or replacing manager names", async () => {
    await seed();
    for (const page of [standings, suspensions])
      expect(seasonNames(page)[seasonRef]).toBe("Summer Playoffs 2024");
    const menu =
      '<button class="dropdown-toggle">Season</button><ul class="dropdown-menu"><li><a href="/standings/1?season=2120">Ice &amp; Snow</a></li></ul>';
    expect(seasonNames(menu)[seasonRef]).toBe("Ice & Snow");
    expect(seasonNames(menu + menu.replace("Ice", "Sun"))).toEqual({});
    expect(
      seasonNames(menu.replace("Ice &amp; Snow", "https://example.invalid")),
    ).toEqual({});
    expect(seasonNames(menu.replace("Season", "Division 10A"))).toEqual({});
    await inside((sql, storage) => {
      sql.exec(
        "INSERT INTO league_jobs (id,team_id,kind,payload,due_at,updated_at,state,request_key) VALUES ('read','t1','suspensions',?,0,0,'waiting','page')",
        JSON.stringify({ ...link, pageNumber: 1 }),
      );
      leagueJobResponse({ storage }, "read", {
        key: "page",
        status: 200,
        body: suspensions,
        fetchedAt: Date.now(),
        fromCache: false,
      });
      expect(
        sql.exec("SELECT state FROM league_jobs WHERE id='read'").one(),
      ).toEqual({ state: "done" });
      expect(leagueSeasons(sql).seasons.map((s) => s.name)).toEqual([
        "Summer Playoffs 2024",
      ]);
      sql.exec(
        "INSERT INTO team_defaults (kind,choice,version,set_by,set_at,from_date) VALUES ('league',?,1,'m',1,'2024-01-01')",
        provider,
      );
      storage.kv.put(`league-directory:${provider}`, {
        next: 1,
        teams: [{ name: "Bears", leagueTeamRef: "802", seasonRef }],
      });
      const option = () => leagueTeamOptions({ storage })?.teams[0]?.season;
      expect(option()).toBe("Summer Playoffs 2024");
      sql.exec("UPDATE league_seasons SET name='Club finals'");
      expect(option()).toBe("Club finals");
      const found = findSeason(sql, season);
      expect(found && seasonName(found)).toBe("Club finals");
      expect(sql.exec("SELECT count(*) AS n FROM league_seasons").one().n).toBe(
        1,
      );
    });
    expect(await submit((await preview()).token)).toHaveProperty("result");
    await inside((_, storage) =>
      expect(leagueTeamOptions({ storage })?.teams).toEqual([]),
    );
  });

  it("protects preview, actor, full identity and replay across deletion, eviction and restoration", async () => {
    await seed();
    const original = await preview();
    expect(original).toMatchObject({
      teams: ["Owls"],
      connected: 1,
      blocking: 0,
      games: 0,
      deletedAt: null,
    });
    expect(await workshop().teamSeason(manager, season)).not.toHaveProperty(
      "removal.token",
    );
    expect(await submit(original.token, {}, manager)).toHaveProperty("error");
    expect(
      await submit(original.token, {}, { ...admin, id: "100000000000000063" }),
    ).toHaveProperty("error");
    expect(await submit(original.token, { confirmed: false })).toHaveProperty(
      "error",
    );
    expect(await submit(original.token, { season: seasonRef })).toHaveProperty(
      "error",
    );
    await inside((_, storage) =>
      storage.kv.put("settings", {
        ...storage.kv.get<object>("settings"),
        timeZone: "America/New_York",
      }),
    );
    expect(await submit(original.token)).toHaveProperty("error");
    const zoned = await preview();
    await inside((sql) =>
      sql.exec("UPDATE teams SET name='Silver Owls' WHERE id='t1'"),
    );
    expect(await submit(zoned.token)).toHaveProperty("error");
    const changed = await preview();
    const requestId = crypto.randomUUID();
    const [first, second] = await Promise.all([
      submit(changed.token, { requestId }),
      submit(changed.token, { requestId }),
    ]);
    expect(first).toHaveProperty("result.version", 1);
    expect(second).toEqual(first);
    expect(await submit(changed.token)).toHaveProperty("error");
    expect(await submit(changed.token, { requestId }, manager)).toHaveProperty(
      "error",
    );
    expect(
      await submit(changed.token, {
        requestId,
        action: "season-name",
        name: "Wrong",
      }),
    ).toHaveProperty("error");
    await evictDurableObject(workshop());
    expect(await submit(changed.token, { requestId })).toEqual(first);
    expect(await workshop().teamSeason(manager, season)).toBeNull();
    expect(await workshop().teamLeague(manager)).toMatchObject({ seasons: [] });
    expect(await workshop().teamLeague(admin)).toMatchObject({
      seasons: [],
      deletedSeasons: [{ key: season }],
    });
    const removed = await preview();
    // Who deleted it goes to administrators; a manager is told nothing of a deleted season.
    expect(removed.deletedBy).toBe(admin.name);
    expect(
      await submit(removed.token, { action: "season-restore", requestId }),
    ).toHaveProperty("error");
    expect(
      await submit(removed.token, { action: "season-restore" }),
    ).toHaveProperty("result.version", 2);
    expect(await submit(changed.token, { requestId })).toHaveProperty("error");
    expect(await submit(changed.token)).toHaveProperty("error");
    await inside((sql, storage) => {
      seasonTick({ storage }, now());
      expect(findSeason(sql, season)).toMatchObject({
        started_at: null,
        removed_at: null,
      });
      expect(activeLinks({ storage })).toHaveLength(1);
      expect(
        sql
          .exec(
            "SELECT count(*) AS n FROM team_audit WHERE subject=?",
            `season:${season}`,
          )
          .one().n,
      ).toBe(2);
    });
    const restored = await preview();
    await teamsOff();
    expect(await submit(restored.token)).toHaveProperty("error");
  });

  it("scopes repeated calendar references to the chosen team and rechecks its link before restore", async () => {
    await seed();
    const source = Object.values(LEAGUE_SOURCES).find(
      (s) => s.link === "calendar-url",
    );
    if (!source) throw new Error("Missing calendar source");
    await inside((sql) => {
      for (const team of ["Red", "Blue"]) {
        sql.exec("INSERT INTO teams (id,name) VALUES (?,?)", team, team);
        sql.exec(
          "INSERT INTO league_seasons (provider,league_ref,season_ref,discovered_at,first_game_at) VALUES (?,?,'cal',0,?)",
          source.id,
          team,
          now(),
        );
        sql.exec(
          "INSERT INTO team_league_links (team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at) VALUES (?,?,?,'cal','team','m',1)",
          team,
          source.id,
          team,
        );
        sql.exec(
          "UPDATE team_league_sources SET link_json=? WHERE team_id=?",
          JSON.stringify({
            leagueRef: team,
            urlHash: "private-hash",
            host: "calendar.invalid",
          }),
          team,
        );
      }
    });
    const key = `${source.id}:Red:cal`;
    const read = async () => {
      const view = await workshop().teamSeason(admin, key);
      if (!view || view === "forbidden" || !view.removal)
        throw new Error("Missing calendar preview");
      expect(JSON.stringify(view)).not.toMatch(
        /private-hash|calendar\.invalid/,
      );
      expect(view.removal.teams).toEqual(["Red"]);
      return view.removal;
    };
    expect(await submit((await read()).token, { season: key })).toHaveProperty(
      "result",
    );
    const original = await read();
    await inside((sql, storage) => {
      expect(activeLinks({ storage }, "Red")).toEqual([]);
      expect(activeLinks({ storage }, "Blue")).toHaveLength(1);
      sql.exec(
        "UPDATE team_league_links SET conflict='other' WHERE team_id='Red'",
      );
    });
    const restore = { season: key, action: "season-restore" };
    expect(await submit(original.token, restore)).toHaveProperty("error");
    const fresh = await read();
    expect(fresh.connected).toBe(0);
    expect(await submit(fresh.token, restore)).toHaveProperty("result");
    await inside((_, storage) =>
      expect(activeLinks({ storage }, "Red")).toEqual([]),
    );
  });

  it("never resolves a bare season against a different league, even when one is deleted", async () => {
    await seed();
    await inside((sql) => {
      sql.exec(
        "INSERT INTO league_seasons (provider,league_ref,season_ref,name,discovered_at) VALUES (?,'other',?,'Visitor',1)",
        provider,
        seasonRef,
      );
      expect(() => findSeason(sql, seasonRef)).toThrow("Choose a season");
    });
    expect(await submit((await preview()).token)).toHaveProperty("result");
    await inside((sql) => {
      expect(() => findSeason(sql, seasonRef)).toThrow("Choose a season");
      expect(findSeason(sql, season)).toBeNull();
      expect(leagueSeasons(sql, true).seasons.map((s) => s.name)).toEqual([
        "Visitor",
      ]);
    });
    expect(
      await submit("", {
        action: "season-name",
        season: seasonRef,
        name: "Wrong",
      }),
    ).toHaveProperty("error");
  });

  it("leaves a shared read alive, drops queued work and skips only the deleted probe after a restart", async () => {
    await seed();
    const earlier = "2119";
    const stage = stageKey(provider, leagueRef, "past");
    if (!stage) throw new Error("Missing sheet source");
    await inside((sql, storage) => {
      addGame(sql);
      sql.exec(
        "INSERT INTO league_seasons (provider,league_ref,season_ref,started_at,discovered_at,last_game_at) VALUES (?,?,?,1,0,?)",
        provider,
        leagueRef,
        earlier,
        now(),
      );
      sql.exec(
        "INSERT INTO team_league_links (team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at,sync) VALUES ('t1',?,?,?,'900','m',1,'auto')",
        provider,
        leagueRef,
        earlier,
      );
      storage.kv.put(stage, "partial");
      for (const [id, kind, ref, key, extra] of [
        ["gone", "schedule-check", seasonRef, "old", {}],
        ["coalesced", "schedule-check", seasonRef, "shared", {}],
        ["live", "schedule-check", earlier, "shared", {}],
        ["still-needed", "suspensions", seasonRef, "list", {}],
        ["skip", "season-probe", earlier, "probe", { probe: 1 }],
        ["sheet", "game-sheet", earlier, "stats", { gameId: "past" }],
      ] as const)
        sql.exec(
          "INSERT INTO league_jobs (id,team_id,kind,payload,due_at,updated_at,state,request_key) VALUES (?,'t1',?,?,0,0,'waiting',?)",
          id,
          kind,
          JSON.stringify({ ...link, seasonRef: ref, ...extra }),
          key,
        );
    });
    expect(
      await submit((await preview()).token, { acknowledged: true }),
    ).toHaveProperty("result");
    await evictDurableObject(workshop());
    await inside((sql, storage) => {
      expect(storage.kv.get(stage)).toBeUndefined();
      expect(
        sql
          .exec(
            "SELECT id, json_extract(payload,'$.seasonRef') AS ref FROM league_jobs WHERE state='waiting' ORDER BY id",
          )
          .toArray(),
      ).toEqual([
        { id: "live", ref: earlier },
        { id: "still-needed", ref: earlier },
      ]);
      const answer = (id: string, key: string, body: string) =>
        leagueJobResponse({ storage }, id, {
          key,
          body,
          fetchedAt: Date.now(),
          status: 200,
          fromCache: false,
        });
      answer("gone", "old", "obsolete");
      answer("still-needed", "list", suspensions);
      expect(findSeason(sql, season, true)?.source_name).toBe("");
      expect(findSeason(sql, earlier)?.source_name).toBeTruthy();
      planJobs({ storage }, now(), { scope: "full", disallowed: [] });
      const probes = sql
        .exec(
          "SELECT DISTINCT json_extract(payload,'$.probe') AS probe FROM league_jobs WHERE kind='season-probe' ORDER BY probe",
        )
        .toArray();
      expect(probes).toEqual([{ probe: 2 }, { probe: 3 }]);
      expect(
        sql
          .exec(
            "SELECT 1 FROM league_jobs WHERE json_extract(payload,'$.seasonRef')=?",
            seasonRef,
          )
          .toArray(),
      ).toEqual([]);
      const game = {
        gameRef: "past",
        seasonRef,
        localDate: "2030-01-18",
        localTime: "15:00",
        status: "scheduled" as const,
        home: { ref: "900", name: "Owls" },
        away: { ref: "702", name: "Waves" },
        rink: "North",
      };
      const batch = {
        coverage: { season: seasonRef, complete: true },
        warnings: [],
        games: [game],
      };
      expect(
        applyBatch(
          { storage },
          { kind: "schedule-check", ...link },
          batch,
          now(),
        ).applied,
      ).toBe(false);
      applyBatch(
        { storage },
        { kind: "season-probe", ...link, seasonRef: earlier },
        {
          ...batch,
          seasons: [
            { seasonRef, name: "Gone" },
            { seasonRef: "2122", name: "Upcoming" },
          ],
          games: [game, { ...game, gameRef: "new", seasonRef: "2122" }],
        },
        now(),
      );
      applyBatch(
        { storage },
        { kind: "results", provider, leagueRef },
        {
          ...batch,
          coverage: { season: "", complete: false },
          games: [{ ...game, seasonRef: "" }],
        },
        now(),
      );
      expect(findSeason(sql, season, true)?.source_name).toBe("");
      expect(findSeason(sql, "2122")?.source_name).toBe("Upcoming");
      expect(
        sql.exec("SELECT local_date FROM games WHERE id='past'").one()
          .local_date,
      ).toBe("2024-08-26");
      expect(
        sql
          .exec("SELECT * FROM league_teams WHERE season_ref=?", seasonRef)
          .toArray(),
      ).toEqual([]);
    });
  });

  it("blocks live, future, uncertain and unarchived postponed games on hidden teams and rejects stale acknowledgements", async () => {
    await seed();
    const empty = await preview();
    await inside((sql) => {
      sql.exec(
        "INSERT INTO teams (id,name,archived_at) VALUES ('hidden','Away',1)",
      );
      addGame(sql, "g", "hidden");
    });
    expect(await submit(empty.token)).toHaveProperty("error");
    const late = await preview();
    expect(late).toMatchObject({
      missing: 1,
      blocking: 0,
      teams: ["Away", "Owls"],
    });
    expect(await submit(late.token)).toHaveProperty("error");
    for (const update of [
      "ends_at=ends_at+1",
      "starts_at=ends_at+60,ends_at=ends_at+120",
      "starts_at=0,ends_at=1,time_issue='ambiguous'",
      "time_issue=NULL,status='postponed'",
    ]) {
      await inside((sql) =>
        sql.exec(`UPDATE games SET ${update} WHERE id='g'`),
      );
      const blocked = await preview();
      expect(blocked).toMatchObject({ blocking: 1, firstBlocker: "g" });
      expect(
        await submit(blocked.token, { acknowledged: true }),
      ).toHaveProperty("error");
    }
    await inside((sql) => {
      sql.exec("UPDATE games SET archived_at=1 WHERE id='g'");
      addGame(sql, "practice");
      sql.exec("UPDATE games SET kind='practice' WHERE id='practice'");
      addGame(sql, "cancelled", "t1", "cancelled");
      sql.exec(
        "INSERT INTO league_review (id,game_id,kind,subject,detail,created_at,updated_at) VALUES ('open','g','edited','game:g','{}',0,0),('keep','g','edited','recheck','{\"source\":\"rink\"}',0,0)",
      );
    });
    const before = await preview();
    expect(before).toMatchObject({ missing: 0, reviews: 1, blocking: 0 });
    expect(await submit(before.token)).toHaveProperty("error");
    await inside((sql) =>
      sql.exec("UPDATE league_review SET updated_at=1 WHERE id='open'"),
    );
    expect(await submit(before.token, { acknowledged: true })).toHaveProperty(
      "error",
    );
    expect(
      await submit((await preview()).token, { acknowledged: true }),
    ).toHaveProperty("result");
    await inside((sql) => {
      expect(
        sql.exec("SELECT decision FROM league_review WHERE id='open'").one()
          .decision,
      ).toBe("closed");
      expect(
        sql.exec("SELECT decision FROM league_review WHERE id='keep'").one()
          .decision,
      ).toBeNull();
      expect(
        sql.exec("SELECT status FROM games WHERE id='g'").one().status,
      ).toBe("postponed");
    });
  });

  it("keeps an adopted manual game under its original id through delete, restore and reimport", async () => {
    await seed();
    const sync = (storage: DurableObjectStorage) =>
      applyBatch(
        { storage },
        { kind: "schedule-check", ...link },
        {
          coverage: { season: seasonRef, complete: true },
          warnings: [],
          games: [
            {
              gameRef: "807",
              seasonRef,
              localDate: "2024-08-26",
              localTime: "17:00",
              status: "scheduled",
              home: { ref: "900", name: "Owls" },
              away: { ref: "702", name: "Waves" },
              rink: "North",
            },
          ],
        },
        now(),
      );
    const id = "original";
    await inside((sql, storage) => {
      const at = Date.UTC(2024, 7, 27) / 1000;
      sql.exec(
        "INSERT INTO games (id,team_id,starts_at,ends_at,time_zone,local_date,local_time,source,status,created_at,updated_at) VALUES (?, 't1',?,?,'America/Los_Angeles','2024-08-26','17:00','manual','scheduled',0,0)",
        id,
        at,
        at + 3600,
      );
      expect(sync(storage).adopted).toEqual([id]);
    });
    expect(
      await submit((await preview()).token, { acknowledged: true }),
    ).toHaveProperty("result");
    await inside((_, storage) => expect(sync(storage).applied).toBe(false));
    expect(
      await submit((await preview()).token, { action: "season-restore" }),
    ).toHaveProperty("result");
    await inside((sql, storage) => {
      expect(sync(storage)).toMatchObject({
        applied: true,
        inserted: [],
        adopted: [],
      });
      expect(sql.exec("SELECT id,game_ref FROM games").toArray()).toEqual([
        { id, game_ref: "807" },
      ]);
    });
  });

  it("keeps historical player stats, team links and completed games while stopping notices through restore", async () => {
    await seed();
    const person = await inside((sql) => {
      sql.exec(
        "UPDATE league_seasons SET started_at=1,state='archived',archived_at=3",
      );
      addGame(sql, "played", "t1", "final");
      addGame(sql);
      new Profiles(sql).ensure(admin);
      const person = sql
        .exec<{ person_id: string }>(
          "SELECT person_id FROM profiles WHERE discord_id=?",
          admin.id,
        )
        .one().person_id;
      sql.exec(
        "INSERT INTO player_league_links (person_id,provider,league_ref,player_ref,confirmed_by,confirmed_at) VALUES (?,?,?,'7','m',1)",
        person,
        provider,
        leagueRef,
      );
      sql.exec(
        `INSERT INTO game_player_stats (provider,league_ref,game_ref,player_ref,league_team_ref,source,sheet_hash,fetched_at,sheet_name,goalie,goals,assists,pim)
        VALUES (?,?,'played','7','900','league','h',0,'Skater',0,2,1,0)`,
        provider,
        leagueRef,
      );
      sql.exec(`INSERT INTO posts (id,kind,channel_id,expires_at,publish_at,next_attempt,module,message_id)
        VALUES ('game:played:result','game-card','c',1,1,1,'team',NULL), ('game:played:card','game-card','c',1,1,1,'team','posted')`);
      expect(gameSeasonStarted(sql, "played")).toBe(true);
      expect(myStats(sql, person)).toMatchObject({ games: 1, points: 3 });
      return person;
    });
    const before = await preview();
    expect(before.missing).toBe(1);
    expect(await submit(before.token, { acknowledged: true })).toHaveProperty(
      "result",
    );
    for (const removed of [true, false]) {
      if (!removed)
        expect(
          await submit((await preview()).token, { action: "season-restore" }),
        ).toHaveProperty("result");
      await inside((sql, storage) => {
        expect(myStats(sql, person)).toMatchObject({ games: 1, points: 3 });
        expect(activeLinks({ storage })).toHaveLength(removed ? 0 : 1);
        expect(
          sql.exec("SELECT status FROM games WHERE id='past'").one().status,
        ).toBe("scheduled");
        expect(gameSeasonStarted(sql, "played")).toBe(false);
        expect(
          sql
            .exec("SELECT active FROM posts WHERE id='game:played:result'")
            .one().active,
        ).toBe(0);
        expect(
          sql.exec("SELECT active FROM posts WHERE id='game:played:card'").one()
            .active,
        ).toBe(1);
      });
    }
  });
});
