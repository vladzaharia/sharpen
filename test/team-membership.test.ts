import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { compareMembership } from "../src/people/compare";
import {
  canAnswer,
  mayActFor,
  onTeam,
  placesOf,
  placesOn,
} from "../src/people/facts";
import { type GuildMember, Profiles } from "../src/profiles";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { interaction, namespace, userId, workshop } from "./helpers";

const HOUR = 3600_000;
const LEAGUE = "9";
const [ANN, BOB] = ["300000000000000001", "300000000000000002"];
const RED_ROLE = "400000000000000001";

const member = (id: string, nick: string, roles = [RED_ROLE]): GuildMember => ({
  nick,
  roles,
  user: { id },
});

let sequence = 0;
/** A server with a Red Team that has a Discord role and a league roster. */
const inServer = <T>(
  run: (ctx: { sql: SqlStorage; profiles: Profiles; red: string }) => T,
) =>
  runInDurableObject(
    namespace().getByName(`team-membership-${sequence++}`),
    (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const sql = state.storage.sql;
      const profiles = new Profiles(sql);
      const red = profiles.saveTeam({ name: "Red Team" });
      sql.exec(
        "INSERT INTO team_roles (team_id, role_id, confirmed_by, confirmed_at) VALUES (?, ?, 'test', 0)",
        red,
        RED_ROLE,
      );
      return run({ sql, profiles, red });
    },
  );

/** One whole member pass that lists these. */
const pass = (profiles: Profiles, members: GuildMember[]) => {
  profiles.beginMemberPass();
  profiles.importMembers(members);
  profiles.finishMemberPass(true);
};
const personOf = (sql: SqlStorage, id: string) =>
  sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM profiles WHERE discord_id = ?",
      id,
    )
    .one().person_id;
const flags = (sql: SqlStorage, id: string) =>
  sql
    .exec<{ left_at: number | null; gone_at: number | null }>(
      "SELECT left_at, gone_at FROM members WHERE id = ?",
      id,
    )
    .one();
/** Somebody with no account. */
const nobody = (sql: SqlStorage, name: string) => {
  const id = crypto.randomUUID();
  sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, name);
  return id;
};
const byHand = (sql: SqlStorage, team: string, person: string) =>
  sql.exec(
    "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 'test', 0)",
    team,
    person,
  );
const onRoster = (sql: SqlStorage, team: string, person: string) => {
  sql.exec(
    "INSERT OR IGNORE INTO team_league_links (team_id, provider, league_ref, season_ref, league_team_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', ?, 's1', 'red', 'test', 1)",
    team,
    LEAGUE,
  );
  sql.exec(
    "INSERT INTO league_roster (provider, league_ref, season_ref, league_team_ref, player_ref, first_seen, last_seen) VALUES ('khl', ?, 's1', 'red', ?, 0, 0)",
    LEAGUE,
    person,
  );
  sql.exec(
    "INSERT INTO player_league_links (person_id, provider, league_ref, player_ref, confirmed_by, confirmed_at) VALUES (?, 'khl', ?, ?, 'test', 0)",
    person,
    LEAGUE,
    person,
  );
};

describe("a member who is missing from a pass", () => {
  const at = (time: number) => vi.setSystemTime(time);

  it("keeps the role's place after one pass and after a short one, and loses it after two", () =>
    inServer(({ sql, profiles, red }) => {
      vi.useFakeTimers();
      try {
        at(1_800_000_000_000);
        pass(profiles, [member(ANN, "Ann"), member(BOB, "Bob")]);
        const bob = personOf(sql, BOB);
        pass(profiles, [member(ANN, "Ann")]);
        expect(flags(sql, BOB)).toMatchObject({ gone_at: null });
        expect(onTeam(sql, bob, red)).toBe(true);
        at(1_800_000_000_000 + HOUR - 1);
        pass(profiles, [member(ANN, "Ann")]);
        expect(onTeam(sql, bob, red)).toBe(true);
        at(1_800_000_000_000 + HOUR);
        pass(profiles, [member(ANN, "Ann")]);
        expect(flags(sql, BOB).gone_at).toBe(1_800_000_000_000 + HOUR);
        expect(onTeam(sql, bob, red)).toBe(false);
        expect(canAnswer(sql, red)).toEqual([personOf(sql, ANN)]);
      } finally {
        vi.useRealTimers();
      }
    }));

  it("comes back with a pass or when seen, and not by ensure", () =>
    inServer(({ sql, profiles, red }) => {
      pass(profiles, [member(ANN, "Ann"), member(BOB, "Bob")]);
      const bob = personOf(sql, BOB);
      const away = () =>
        sql.exec(
          "UPDATE members SET left_at = 1, gone_at = 2 WHERE id = ?",
          BOB,
        );
      const actor = { id: BOB, name: "Bob", roles: [], permissions: "0" };
      away();
      profiles.ensure({ ...actor, roles: [RED_ROLE] });
      expect(flags(sql, BOB)).toEqual({ left_at: 1, gone_at: 2 });
      expect(onTeam(sql, bob, red)).toBe(false);
      // Seen with the roles of this request: the old ones do not come back.
      profiles.seen(actor);
      expect(flags(sql, BOB)).toEqual({ left_at: null, gone_at: null });
      expect(onTeam(sql, bob, red)).toBe(false);
      away();
      pass(profiles, [member(ANN, "Ann"), member(BOB, "Bob")]);
      expect(flags(sql, BOB)).toEqual({ left_at: null, gone_at: null });
      expect(onTeam(sql, bob, red)).toBe(true);
    }));

  it("sees nobody it does not know and writes no roles for somebody present", () =>
    inServer(({ sql, profiles, red }) => {
      pass(profiles, [member(ANN, "Ann")]);
      profiles.seen({ id: ANN, name: "Ann", roles: [], permissions: "0" });
      profiles.seen({ id: BOB, name: "Bob", roles: [], permissions: "0" });
      expect(onTeam(sql, personOf(sql, ANN), red)).toBe(true);
      expect(
        sql.exec("SELECT 1 FROM members WHERE id = ?", BOB).toArray(),
      ).toEqual([]);
    }));
});

describe("who is on a team", () => {
  it("counts a role, the roster and a hand, and who of them can answer", () =>
    inServer(({ sql, profiles, red }) => {
      pass(profiles, [member(ANN, "Ann")]);
      const ann = personOf(sql, ANN);
      const league = nobody(sql, "Lee");
      const hand = nobody(sql, "Hal");
      onRoster(sql, red, league);
      byHand(sql, red, hand);
      byHand(sql, red, ann);
      expect(
        placesOn(sql, red)
          .map((place) => [
            place.personId,
            place.discord,
            place.league,
            place.hand,
          ])
          .sort(),
      ).toEqual(
        [
          [ann, true, false, true],
          [league, false, true, false],
          [hand, false, false, true],
        ].sort(),
      );
      expect(placesOf(sql, [league, hand]).get(league)).toEqual([
        {
          personId: league,
          teamId: red,
          discord: false,
          league: true,
          hand: false,
        },
      ]);
      expect(canAnswer(sql, red)).toEqual([ann]);
    }));

  it("never counts a merged person or an archived team", () =>
    inServer(({ sql, profiles, red }) => {
      pass(profiles, [member(ANN, "Ann")]);
      const ann = personOf(sql, ANN);
      const other = nobody(sql, "Old Ann");
      byHand(sql, red, other);
      sql.exec("UPDATE people SET merged_into = ? WHERE id = ?", ann, other);
      expect(onTeam(sql, other, red)).toBe(false);
      sql.exec("UPDATE teams SET archived_at = 1 WHERE id = ?", red);
      expect(placesOn(sql, red)).toEqual([]);
      expect(mayActFor(sql, { id: ANN, roles: [RED_ROLE] }, red)).toBe(false);
    }));

  it("gives a right by the roles of this request", () =>
    inServer(({ sql, profiles, red }) => {
      pass(profiles, [member(ANN, "Ann", [])]);
      expect(mayActFor(sql, { id: ANN, roles: [RED_ROLE] }, red)).toBe(true);
      pass(profiles, [member(ANN, "Ann")]);
      expect(mayActFor(sql, { id: ANN, roles: [] }, red)).toBe(false);
      byHand(sql, red, personOf(sql, ANN));
      expect(mayActFor(sql, { id: ANN, roles: [] }, red)).toBe(true);
      expect(mayActFor(sql, { id: BOB, roles: [RED_ROLE] }, red)).toBe(false);
    }));

  it("asks the same number of statements however many are on the team", () =>
    inServer(({ sql, profiles, red }) => {
      const count = () => {
        let calls = 0;
        placesOn(
          {
            exec: (...args: Parameters<SqlStorage["exec"]>) => {
              calls++;
              return sql.exec(...args);
            },
          } as SqlStorage,
          red,
        );
        return calls;
      };
      const before = count();
      for (let index = 0; index < 5; index++) {
        const person = nobody(sql, `P${index}`);
        byHand(sql, red, person);
        onRoster(sql, red, person);
      }
      pass(profiles, [member(ANN, "Ann")]);
      expect(count()).toBe(before);
    }));
});

describe("old readers against new", () => {
  it("lists what differs by person id and counts doubles", () =>
    inServer(({ sql, profiles, red }) => {
      pass(profiles, [member(ANN, "Ann Lee"), member(BOB, "Bo Park")]);
      const hand = nobody(sql, "Ann Lee");
      byHand(sql, red, hand);
      const league = nobody(sql, "Cy Young");
      onRoster(sql, red, league);
      const found = compareMembership(sql);
      expect(found.differences).toContainEqual({
        teamId: red,
        personId: hand,
        reader: "noReply",
        before: true,
        after: false,
      });
      // On the roster with no account: in under both, and out of "No reply" under both.
      expect(
        found.differences.filter((row) => row.personId === league),
      ).toEqual([
        {
          teamId: red,
          personId: league,
          reader: "rank",
          before: false,
          after: true,
        },
      ]);
      expect(found.doubles).toEqual({
        likely: 1,
        twoAccounts: 0,
        twoLeaguePlayers: 0,
      });
      expect(JSON.stringify(found)).not.toContain("Ann");
    }));
});

describe("an interaction in the server", () => {
  it("brings back somebody marked as gone", async () => {
    const stub = workshop();
    await stub.profile({
      id: userId,
      name: "Skater",
      roles: [],
      permissions: "0",
    });
    const flagsNow = () =>
      runInDurableObject(stub, (_, state) => flags(state.storage.sql, userId));
    await runInDurableObject(stub, (_, state) => {
      state.storage.sql.exec(
        "UPDATE members SET left_at = 1, gone_at = 2 WHERE id = ?",
        userId,
      );
    });
    await stub.handle(
      interaction({ data: { name: "nothing-of-ours", options: [] } }),
    );
    expect(await flagsNow()).toEqual({ left_at: null, gone_at: null });
  });
});
