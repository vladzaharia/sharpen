import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { withdrawSkates } from "../src/team/coaching/people";
import { scrimmageKey } from "../src/team/coaching/scrimmage-types";
import { coachingPanel } from "../src/team/coaching/service";
import { type CoachingActor, honeView } from "../src/team/coaching/view";
import { playerFilm } from "../src/team/film";
import { teamModule } from "../src/team/module";
import { scrimmageSource } from "../src/team/scrimmage-source";
import { filmOverlaps } from "../src/team/smartmatch/film";
import { lineupSettings } from "../src/team/smartmatch/method";
import { guildId, namespace, workshop } from "./helpers";
import { scrimmageFixture as report } from "./scrimmage-fixture";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
const now = Date.UTC(2030, 0, 21, 12) / 1000;
const later = "2030-01-13",
  earlier = "2030-01-06";
const club = "t",
  other = "q";
const captain: CoachingActor = {
  guildId,
  teamId: club,
  staff: true,
  userId: "captain",
  personId: "t-b",
  now,
  review: false,
  admin: false,
};
const player: CoachingActor = {
  ...captain,
  staff: false,
  userId: "player",
  personId: "t-a",
};
const run = <T>(fn: (sql: SqlStorage, store: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, st) => fn(st.storage.sql, st.storage));
const read = (a = captain) => run((sql) => honeView(sql, a));
const write = (body: Record<string, unknown>, a = captain) =>
  run((_, storage) => coachingPanel(storage, a, body));
const make = async (
  number = 0,
  person: string | null = "t-a",
  dates = [later, earlier],
) => ({
  requestId: crypto.randomUUID(),
  action: "scrimmage-link",
  number,
  person,
  dates,
  version: (await read()).scrimmages?.version,
});
const facts = () =>
  run((sql) => ({
    links: sql.exec("SELECT * FROM hone_scrimmage_links").toArray(),
    overlaps: filmOverlaps(sql, club),
    games: sql.exec("SELECT count(*) AS n FROM games").one().n,
    attendance: sql.exec("SELECT count(*) AS n FROM attendance").one().n,
    jobs: sql.exec("SELECT count(*) AS n FROM hone_jobs").one().n,
    audit: sql
      .exec(
        "SELECT count(*) AS n FROM team_audit WHERE subject='scrimmage-link'",
      )
      .one().n,
  }));
beforeEach(async () => {
  await workshop().bootstrap(guildId);
  await run((sql) => {
    seedTeam(sql, club);
    seedTeam(sql, other);
    sql.exec(
      "INSERT INTO profiles(discord_id,person_id,roles) VALUES('player','t-a','[]'),('captain','t-b','[]')",
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES(?,1,1),(?,1,0)",
      club,
      other,
    );
    for (const d of [earlier, later, "2030-01-27"])
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES(?,?,?)",
        club,
        d,
        JSON.stringify(report(d)),
      );
  });
});

describe("Private scrimmage history", () => {
  it("restores the verified venue only for the imported sheet in authorized history", async () => {
    await run((sql) => {
      sql.exec(
        `UPDATE hone_scrimmages SET report=json_set(report,
         '$.rink', CASE WHEN local_date=? THEN 'VMFH' ELSE ? END,
         '$.venue','Unverified') WHERE team_id=?`,
        earlier,
        scrimmageSource.rink,
        club,
      );
    });
    for (const viewer of [player, captain]) {
      const { scrimmages } = await read(viewer);
      expect(scrimmages?.sessions).toHaveLength(2);
      const [verified, unknown] = scrimmages?.sessions ?? [];
      expect(verified).toMatchObject({
        date: later,
        venue: "Kraken Community Iceplex",
        rink: "Virginia Mason Franciscan Health Rink",
      });
      expect(verified).not.toHaveProperty("video");
      expect(verified).not.toHaveProperty("room");
      expect(unknown).toMatchObject({ date: earlier, rink: "VMFH" });
      expect(unknown).not.toHaveProperty("venue");
    }
    expect(await read({ ...captain, review: true })).not.toHaveProperty(
      "scrimmages",
    );
    expect(await facts()).toMatchObject({ games: 0, attendance: 0 });
  });
  it("separates dated jerseys from accounts, calendars, attendance and scoring", async () => {
    const staff = await read();
    expect(staff.scrimmages?.roster).toHaveLength(4);
    expect(staff.scrimmages?.sessions.map((s) => s.date)).toEqual([
      later,
      earlier,
    ]);
    const member = await read(player);
    expect(member.scrimmages?.sessions).toHaveLength(2);
    expect(member.scrimmages).not.toHaveProperty("roster");
    expect(member.scrimmages).not.toHaveProperty("version");
    for (const s of member.scrimmages?.sessions ?? []) {
      expect(s).not.toHaveProperty("myNumber");
      expect(s).not.toHaveProperty("links");
      expect(s.skaters.map((p) => p.number)).toEqual([0, 8]);
    }
    expect(member).toMatchObject({ reviews: [], last: null, next: null });
    expect(await facts()).toEqual({
      links: [],
      overlaps: [],
      games: 0,
      attendance: 0,
      jobs: 0,
      audit: 0,
    });
  });
  it("requires the exact server and team and both active switches even for retained data", async () => {
    expect(await read({ ...captain, teamId: other })).not.toHaveProperty(
      "scrimmages",
    );
    expect(await read({ ...captain, review: true })).not.toHaveProperty(
      "scrimmages",
    );
    const second = namespace().getByName("100000000000000099");
    await runInDurableObject(second, (_, s) => {
      seedTeam(s.storage.sql, club);
      s.storage.sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled) VALUES('t',1)",
      );
      expect(lineupSettings(s.storage.sql, club)).toMatchObject({
        honePlusEnabled: false,
        honePlusGranted: false,
      });
    });
    await write(await make());
    for (const field of ["enabled", "plus_enabled", "plus_granted"]) {
      const payload = await make(8, "t-b");
      await run((sql) => {
        sql.exec(`UPDATE team_hone SET ${field}=0`);
      });
      expect(await read(player)).not.toHaveProperty("scrimmages");
      expect(await run((sql) => playerFilm(sql, club, "t-a", now))).toEqual([]);
      await expect(write(payload)).rejects.toThrow();
      await run((sql) => {
        sql.exec(`UPDATE team_hone SET ${field}=1`);
      });
    }
    await run((sql) => {
      sql.exec("INSERT INTO server_hone(id,enabled) VALUES(1,0)");
    });
    expect(await read()).not.toHaveProperty("scrimmages");
  });
  it("rejects inaccurate dates, another team, an invalid target or an ineligible actor before changing any rows", async () => {
    const req = await make();
    for (const body of [
      { dates: [] },
      { dates: [earlier, earlier] },
      { dates: [later, "2030-01-27"] },
      { dates: [later, "somewhere"] },
      { number: 1 },
      { number: "0" },
      { person: "q-a" },
      { person: null },
      { version: undefined },
    ]) {
      await expect(write({ ...req, ...body })).rejects.toThrow();
    }
    for (const a of [
      player,
      { ...captain, staff: false },
      { ...captain, admin: true },
      { ...captain, readOnly: true },
      { ...captain, review: true },
      { ...captain, userId: "other" },
      { ...captain, teamId: other },
    ]) {
      await expect(write(req, a)).rejects.toThrow();
    }
    expect(await facts()).toMatchObject({ links: [], audit: 0 });
  });
  it("publishes only reviewed dates to the right skater and narrows stale corrections to the right version", async () => {
    const req = await make(0, "t-a", [later]);
    await Promise.all([write(req), write(req)]);
    await evictDurableObject(workshop());
    await write(req);
    const me = await read(player);
    expect(me.reviews).toHaveLength(1);
    const game = scrimmageKey(later);
    expect(me.reviews?.[0]).toMatchObject({
      gameId: game,
      title: "Scrimmage",
      number: 0,
      role: "skater",
      kind: "scrimmage",
      official: null,
    });
    expect(me.practice.priorities).toContain(me.reviews?.[0]?.drill);
    expect(me.scrimmages?.sessions[0]?.myNumber).toBe(0);
    const friend = await read({ ...captain, staff: false });
    expect(friend.scrimmages?.sessions[0]).not.toHaveProperty("links");
    expect(friend.scrimmages?.sessions[0]).not.toHaveProperty("myNumber");
    expect(friend.reviews).toEqual([]);
    expect(await facts()).toMatchObject({ audit: 1, overlaps: [] });
    const dispute = {
      action: "dispute",
      requestId: crypto.randomUUID(),
      game,
      version: me.reviewVersions?.[game],
    };
    await write(await make(0, null, [later]));
    await write(await make(0, "t-a", [later]));
    await expect(write(dispute, player)).rejects.toThrow(/changed/);
    await write(
      { ...dispute, version: (await read(player)).reviewVersions?.[game] },
      player,
    );
    expect((await read(player)).reviews).toEqual([]);
    expect((await read(player)).scrimmages?.sessions).toHaveLength(2);
  });
  it("never partially overwrites an existing link or accepts a stale confirmation", async () => {
    const stale = await make();
    await write(await make(8, "t-a", [earlier]));
    await expect(write(stale)).rejects.toThrow(/changed/);
    await expect(write(await make())).rejects.toThrow();
    await expect(write(await make(8, "t-b"))).rejects.toThrow();
    expect(await facts()).toMatchObject({
      audit: 1,
      links: [{ person_id: "t-a", number: 8, local_date: earlier }],
    });
    const ready = await make(0, "t-b");
    await run((sql) => {
      sql.exec("DELETE FROM team_players WHERE person_id='t-b'");
    });
    await expect(write(ready)).rejects.toThrow();
  });
  it("does not double count a second upload of a reviewed date", async () => {
    await write(await make());
    await write(await make(8, "t-b"));
    const session = report(later);
    await run((sql) => {
      sql.exec(
        `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,kind,status,source,created_at,updated_at)
        VALUES ('reread','t',?,?,'America/Los_Angeles',?,'17:00','scrimmage','final','manual',0,0)`,
        session.startsAt,
        session.endsAt,
        later,
      );
      for (const r of session.skaters)
        sql.exec(
          "INSERT INTO game_film(game_id,person_id,report) VALUES('reread',?,?)",
          r.number === 0 ? "t-a" : "t-b",
          JSON.stringify(r),
        );
    });
    expect((await facts()).overlaps).toHaveLength(2);
    expect((await read(player)).scrimmages?.sessions[0]).not.toHaveProperty(
      "myNumber",
    );
    expect((await read()).scrimmages?.sessions[0]?.links?.[0]?.withheld).toBe(
      true,
    );
    expect((await read(player)).reviews?.map((r) => r.gameId)).toEqual([
      "reread",
      scrimmageKey(earlier),
    ]);
    await run((sql) => {
      sql.exec("UPDATE games SET archived_at=1 WHERE id='reread'");
    });
    expect((await read(player)).reviews?.map((r) => r.gameId)).toEqual([
      scrimmageKey(later),
      scrimmageKey(earlier),
    ]);
  });
  it("keeps older confirmed assignments correctable after twelve newer imports", async () => {
    await write(await make());
    await run((sql) => {
      for (let i = 1; i <= 14; i++) {
        const d = new Date((now + (i * 7 - 1) * 86400) * 1000)
          .toISOString()
          .slice(0, 10);
        if (d !== "2030-01-27")
          sql.exec(
            "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES(?,?,?)",
            club,
            d,
            JSON.stringify(report(d)),
          );
      }
    });
    // No confirmed jerseys in any of the later sessions.
    const then = now + 105 * 86400;
    const staff = { ...captain, now: then };
    const me = { ...player, now: then };
    const history = (await read(staff)).scrimmages;
    expect(history?.sessions.length).toBeGreaterThan(14);
    const game = scrimmageKey(earlier);
    await write(
      {
        action: "dispute",
        requestId: crypto.randomUUID(),
        game,
        version: (await read(me)).reviewVersions?.[game],
      },
      me,
    );
    expect((await read(me)).reviews?.map((r) => r.gameId)).toEqual([
      scrimmageKey(later),
    ]);
    await write(
      {
        action: "scrimmage-link",
        requestId: crypto.randomUUID(),
        number: 0,
        person: null,
        dates: [later],
        version: (await read(staff)).scrimmages?.version,
      },
      staff,
    );
    expect((await facts()).links).toEqual([]);
  });
  it("counts only repeated reciprocal links as familiarity and withdraws it immediately", async () => {
    await write(await make());
    expect((await facts()).overlaps).toEqual([]);
    await write(await make(8, "t-b"));
    const result = await facts();
    expect(result.overlaps).toHaveLength(2);
    expect(result.overlaps[0]).toMatchObject({
      a: "t-a",
      b: "t-b",
      scrimmage: 1,
      won: null,
      seconds: 191,
    });
    expect(result).toMatchObject({ attendance: 0, games: 0, jobs: 0 });
    await run((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=0");
    });
    expect((await facts()).overlaps).toEqual([]);
    await run((sql) => {
      sql.exec("UPDATE team_hone SET plus_granted=1");
    });
    await run((sql) => withdrawSkates(sql, "t-a", "t-c", "member"));
    expect((await facts()).overlaps).toEqual([]);
    expect((await read(player)).reviews).toEqual([]);
    expect((await facts()).links).toHaveLength(2);
  });
});
