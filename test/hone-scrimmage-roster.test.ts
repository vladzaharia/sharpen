import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  linkScrimmage,
  scrimmageHistory,
} from "../src/team/coaching/scrimmages";
import type { CoachingActor } from "../src/team/coaching/view";
import {
  DEFAULT_CHOICES,
  joinPlayers,
  linkAccount,
  unlinkAccount,
} from "../src/team/merge";
import { teamModule } from "../src/team/module";
import { ensureRoster, readRoster } from "../src/team/roster";
import { filmOverlaps } from "../src/team/smartmatch/film";
import { guildId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const dates = ["2030-01-06", "2030-01-13"];
const now = Date.UTC(2030, 0, 21, 12) / 1000;
const captain: CoachingActor = {
  guildId,
  teamId: "t",
  userId: "captain",
  personId: "t-b",
  staff: true,
  admin: false,
  review: false,
  now,
};
const run = (test: (sql: SqlStorage) => void) =>
  runInDurableObject(workshop(), (_, { storage }) =>
    storage.transactionSync(() => {
      const sql = storage.sql;
      seedTeam(sql, "t");
      sql.exec(
        "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
      );
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id) VALUES('captain','t-b')",
      );
      for (const date of dates)
        sql.exec(
          "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
          date,
          JSON.stringify(scrimmageFixture(date)),
        );
      test(sql);
    }),
  );

const history = (sql: SqlStorage) => scrimmageHistory(sql, captain);
const assign = (
  sql: SqlStorage,
  person: string,
  number = 0,
  version = history(sql)?.version,
) => linkScrimmage(sql, captain, { dates, number, person, version });

function account(sql: SqlStorage, id: string) {
  sql.exec("INSERT INTO people(id,name,number) VALUES(?,'Player t-a','7')", id);
  sql.exec(
    "INSERT INTO profiles(discord_id,person_id,roles) VALUES(?,?,?)",
    `account-${id}`,
    id,
    JSON.stringify(["unrelated-role"]),
  );
}

describe("Scrimmage jersey identities", () => {
  it("excludes departed accounts even with a cached role or manual entry, retaining unregistered skaters", () =>
    run((sql) => {
      sql.exec(`INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES('t','team-role','test',0);
        DELETE FROM team_players WHERE person_id='t-c';
        INSERT INTO profiles(discord_id,person_id,roles) VALUES
          ('manual-account','t-a','["team-role"]'), ('role-account','t-c','["team-role"]');
        INSERT INTO members(id,name) VALUES('manual-account','Manual'),('role-account','Role')`);
      const original = history(sql);
      expect(original?.roster).toHaveLength(4);
      sql.exec(
        "UPDATE members SET left_at=0 WHERE id IN ('manual-account','role-account')",
      );
      expect(history(sql)?.roster).toEqual([
        { id: "t-b", name: "Player t-b", number: "7" },
        { id: "t-d", name: "Player t-d", number: "7" },
      ]);
      expect(() => assign(sql, "t-c", 0, original?.version)).toThrow(/changed/);
      for (const person of ["t-a", "t-c"])
        expect(() => assign(sql, person)).toThrow(/Choose a player/);
      assign(sql, "t-d");
      expect(history(sql)?.sessions.map((s) => s.links)).toEqual(
        dates.map(() => [{ number: 0, personId: "t-d" }]),
      );
    }));

  it("lets nobody but the player link one who asked to be left out", () =>
    run((sql) => {
      sql.exec(
        "INSERT INTO lineup_excluded(person_id,at) VALUES('t-b',1),('t-d',1)",
      );
      expect(() => assign(sql, "t-d")).toThrow(
        /^Choose another player for \d+\.$/,
      );
      expect(sql.exec("SELECT * FROM hone_scrimmage_links").toArray()).toEqual(
        [],
      );
      // The Captain's own number.
      assign(sql, "t-b");
      expect(
        sql.exec("SELECT person_id FROM hone_scrimmage_links").toArray(),
      ).toEqual(dates.map(() => ({ person_id: "t-b" })));
    }));

  it("invalidates confirmation when a visually identical player gains or changes accounts without exposing profile data", () =>
    run((sql) => {
      account(sql, "first");
      account(sql, "second");
      const unlinked = history(sql);
      linkAccount(sql, "account-first", "t-a", DEFAULT_CHOICES, "manager", now);
      const linked = history(sql);
      expect(linked?.roster).toEqual(unlinked?.roster);
      expect(() => assign(sql, "t-a", 0, unlinked?.version)).toThrow(/changed/);
      unlinkAccount(sql, "account-first", "manager", now);
      linkAccount(
        sql,
        "account-second",
        "t-a",
        DEFAULT_CHOICES,
        "manager",
        now,
      );
      const replacement = history(sql);
      expect(replacement?.roster).toEqual(linked?.roster);
      expect(JSON.stringify(replacement)).not.toMatch(
        /account-second|unrelated-role|discord_id|roles/,
      );
      expect(() => assign(sql, "t-a", 0, linked?.version)).toThrow(/changed/);
      expect(sql.exec("SELECT * FROM hone_scrimmage_links").toArray()).toEqual(
        [],
      );
      assign(sql, "t-a", 0, replacement?.version);
    }));
});

function drafts(sql: SqlStorage, person: string) {
  sql.exec("INSERT INTO teams(id,name) VALUES('other','Other')");
  for (const id of [
    "future",
    "empty",
    "past",
    "published",
    "paused",
    "other",
  ]) {
    const starts = id === "past" ? now - 86400 : now + 86400;
    sql.exec(
      `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,source,created_at,updated_at)
       VALUES (?,?,?,?,'America/Los_Angeles',?,'04:00','manual',0,0)`,
      id,
      id === "other" ? "other" : "t",
      starts,
      starts + 3600,
      id === "past" ? "2030-01-20" : "2030-01-22",
    );
    if (id !== "future" && id !== "empty")
      sql.exec(
        "INSERT INTO rosters(game_id,state,paused,input_hash,updated_at) VALUES(?,?,?,'original',0)",
        id,
        id === "published" ? "published" : "draft",
        Number(id === "paused"),
      );
  }
  for (const id of [person, "t-b"]) {
    sql.exec(
      "INSERT INTO availability(game_id,person_id,status,source,set_by,set_at,first_set_at) VALUES('future',?,'in','web','account-first',?,?)",
      id,
      now,
      now,
    );
  }
  ensureRoster(sql, "future", "test", now);
  sql.exec(
    "UPDATE roster_slots SET locked=1,source='ca' WHERE game_id='future' AND person_id='t-b'",
  );
  ensureRoster(sql, "future", "test", now);
}

describe("Withdrawing scrimmage links on identity changes", () => {
  it.each(["link", "unlink", "join"])(
    "refreshes only affected future drafts after %s settles the roster",
    (action) =>
      run((sql) => {
        account(sql, "first");
        const link = () =>
          linkAccount(
            sql,
            "account-first",
            "t-a",
            DEFAULT_CHOICES,
            "manager",
            now,
          );
        if (action === "unlink") link();
        assign(sql, "t-a");
        assign(sql, "t-b", 8);
        drafts(sql, action === "link" ? "first" : "t-a");
        const before = readRoster(sql, "future");
        const lock = before?.slots.find((s) => s.locked);
        expect(lock?.personId).toBe("t-b");
        expect(filmOverlaps(sql, "t", "future")).toHaveLength(2);
        if (action === "link") link();
        else if (action === "unlink")
          unlinkAccount(sql, "account-first", "manager", now);
        else joinPlayers(sql, "t-d", "t-a", "manager", now);
        expect(filmOverlaps(sql, "t", "future")).toEqual([]);
        const after = readRoster(sql, "future");
        expect(after?.inputHash).not.toBe(before?.inputHash);
        expect(after?.slots).toContainEqual(lock);
        // A second build must see the final identities and the same inputs.
        ensureRoster(sql, "future", "test", now);
        expect(readRoster(sql, "future")).toEqual(after);
        expect(
          sql
            .exec(
              "SELECT game_id FROM rosters WHERE game_id!='future' AND input_hash!='original'",
            )
            .toArray(),
        ).toEqual([]);
        expect(
          sql.exec("SELECT gameday_revision FROM games WHERE id='empty'").one()
            .gameday_revision,
        ).toBe(1);
        expect(sql.exec("SELECT count(*) n FROM rosters").one().n).toBe(5);
      }),
  );
});
