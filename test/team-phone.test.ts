import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { PHONE_REFUSED } from "../src/copy";
import { confirm } from "../src/core/links";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { InputError } from "../src/errors";
import { Profiles } from "../src/profiles";
import {
  forgetPhone,
  phoneFor,
  phoneSource,
  setPhone,
} from "../src/team/phone";
import { playerPrefs, savePlayerPrefs } from "../src/team/player-prefs";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";

const roles = { captainRoleId: "cap", alternateRoleId: "alt" };
const actor = { roles };
let sequence = 0;

async function inServer<T>(
  run: (ctx: {
    sql: SqlStorage;
    blue: string;
    purple: string;
    member: (id: string, held: string[]) => string;
  }) => T,
): Promise<T> {
  return runInDurableObject(
    namespace().getByName(`team-phone-${sequence++}`),
    async (_, state) => {
      runMigrations(state.storage, CORE_MIGRATIONS);
      runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
      const sql = state.storage.sql;
      const profiles = new Profiles(sql);
      const blue = profiles.saveTeam({ name: "Blue Team" });
      const purple = profiles.saveTeam({ name: "Purple Team" });
      confirm(sql, "team-role", blue, "b", "admin");
      confirm(sql, "team-role", purple, "p", "admin");
      const member = (id: string, held: string[]) => {
        profiles.ensure({ id, name: id, roles: held, permissions: "0" });
        return sql
          .exec<{ person_id: string }>(
            "SELECT person_id FROM profiles WHERE discord_id = ?",
            id,
          )
          .one().person_id;
      };
      return run({ sql, blue, purple, member });
    },
  );
}

describe("phone numbers", () => {
  it("normalizes to E.164 with a US default and refuses anything else", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      const stored = (input: string) => {
        setPhone(sql, player, player, input, 1, actor);
        return phoneFor(sql, player, player, roles);
      };
      expect(stored("(415) 555-0132")).toBe("+14155550132");
      expect(stored("1 415 555 0132")).toBe("+14155550132");
      expect(stored("+44 20 7946 0958")).toBe("+442079460958");
      for (const bad of [
        "",
        "555-0132",
        "abc",
        "0155550132",
        "+1",
        "415-555-0132 ext 5",
      ]) {
        if (bad !== "")
          expect(() => setPhone(sql, player, player, bad, 2, actor)).toThrow();
      }
      expect(phoneFor(sql, player, player, roles)).toBe("+442079460958");
      setPhone(sql, player, player, "", 3, actor);
      expect(phoneFor(sql, player, player, roles)).toBeNull();
    }));

  it("refuses a number that is not text", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      setPhone(sql, player, player, "4155550132", 1, actor);
      for (const bad of [4155550132, {}, [], true, undefined])
        expect(() =>
          setPhone(sql, player, player, bad as never, 2, actor),
        ).toThrow(InputError);
      expect(phoneFor(sql, player, player, roles)).toBe("+14155550132");
    }));

  it("an archived team's Captain loses phone access", () =>
    inServer(({ sql, blue, member }) => {
      const player = member("1", ["b"]);
      const own = member("3", ["b", "cap"]);
      setPhone(sql, player, player, "415-555-0132", 1, actor);
      expect(phoneFor(sql, own, player, roles)).toBe("+14155550132");
      sql.exec("UPDATE teams SET archived_at = 1 WHERE id = ?", blue);
      expect(phoneFor(sql, own, player, roles)).toBeNull();
    }));

  it("phone hidden from player on another team's Captain", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      const other = member("2", ["p", "cap"]);
      const own = member("3", ["b", "cap"]);
      setPhone(sql, player, player, "415-555-0132", 1, actor);
      expect(phoneFor(sql, other, player, roles)).toBeNull();
      expect(phoneFor(sql, own, player, roles)).toBe("+14155550132");
      expect(phoneFor(sql, player, player, roles)).toBe("+14155550132");
      const teammate = member("4", ["b"]);
      expect(phoneFor(sql, teammate, player, roles)).toBeNull();
    }));

  it("phone for a player on two teams", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b", "p"]);
      const blueAlt = member("2", ["b", "alt"]);
      const purpleCap = member("3", ["p", "cap"]);
      const neither = member("4", ["cap"]);
      setPhone(sql, purpleCap, player, "4155550132", 1, actor);
      expect(phoneFor(sql, blueAlt, player, roles)).toBe("+14155550132");
      expect(phoneFor(sql, purpleCap, player, roles)).toBe("+14155550132");
      expect(phoneFor(sql, neither, player, roles)).toBeNull();
    }));

  it("refuses a write from someone with no standing, and allows a manager", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      const stranger = member("2", ["p", "cap"]);
      expect(() =>
        setPhone(sql, stranger, player, "4155550132", 1, actor),
      ).toThrow();
      setPhone(sql, "manager", player, "4155550132", 1, {
        roles,
        manager: true,
      });
      expect(phoneFor(sql, player, player, roles)).toBe("+14155550132");
    }));

  it("audit never holds the number", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      const cap = member("2", ["b", "cap"]);
      setPhone(sql, cap, player, "415-555-0132", 1, actor);
      setPhone(sql, cap, player, "415-555-0199", 2, actor);
      setPhone(sql, cap, player, "415-555-0199", 3, actor);
      setPhone(sql, cap, player, null, 4, actor);
      setPhone(sql, player, player, "415-555-0111", 5, actor);
      const rows = sql
        .exec<Record<string, string | null>>(
          "SELECT * FROM team_audit WHERE subject = 'phone' ORDER BY id",
        )
        .toArray();
      expect(rows.map((row) => row.after)).toEqual([
        "set",
        "changed",
        "cleared",
      ]);
      // Ids in a row are random and may hold any few digits, so the search is for a whole number, however it is written.
      const NUMBER = /555\D?0(132|199|111)/;
      expect(JSON.stringify(rows)).not.toMatch(NUMBER);
      expect(
        JSON.stringify(
          sql
            .exec<Record<string, string | null>>("SELECT * FROM team_audit")
            .toArray(),
        ),
      ).not.toMatch(NUMBER);
      expect(
        rows.every((row) => row.actor_id === cap && row.person_id === player),
      ).toBe(true);
    }));

  it("forgets the number", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      setPhone(sql, player, player, "4155550132", 1, actor);
      forgetPhone(sql, player);
      expect(phoneFor(sql, player, player, roles)).toBeNull();
    }));
});

/** 2023-11-14 14:13 in Los Angeles. */
const DAY = 1_700_000_000;

describe("a refused number", () => {
  const guild = "100000000000000001";
  const told = { roles, guildId: guild };
  const notices = (sql: SqlStorage) =>
    sql
      .exec<{ id: string; user_id: string; message: string }>(
        "SELECT id, user_id, message FROM notices ORDER BY id",
      )
      .toArray();

  it("is set when the person saves an empty number, and lifted when they save one", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      const cap = member("2", ["b", "cap"]);
      expect(phoneSource(sql, player)).toEqual({
        by: null,
        at: null,
        refused: false,
      });
      setPhone(sql, player, player, "", 1, actor);
      expect(phoneSource(sql, player).refused).toBe(true);
      expect(() => setPhone(sql, cap, player, "4155550132", 2, actor)).toThrow(
        new InputError(PHONE_REFUSED, "phone"),
      );
      expect(() =>
        setPhone(sql, "mgr", player, "4155550132", 2, {
          roles,
          manager: true,
        }),
      ).toThrow(PHONE_REFUSED);
      expect(phoneFor(sql, player, player, roles)).toBeNull();
      setPhone(sql, player, player, "4155550199", 3, actor);
      expect(phoneSource(sql, player)).toEqual({
        by: "self",
        at: 3,
        refused: false,
      });
      setPhone(sql, cap, player, "4155550132", 4, actor);
      expect(phoneFor(sql, player, player, roles)).toBe("+14155550132");
    }));

  it("is not set when a Captain clears a number", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      const cap = member("2", ["b", "cap"]);
      setPhone(sql, cap, player, "4155550132", 1, actor);
      setPhone(sql, cap, player, null, 2, actor);
      expect(phoneSource(sql, player)).toEqual({
        by: null,
        at: null,
        refused: false,
      });
      setPhone(sql, cap, player, "4155550133", 3, actor);
      expect(phoneFor(sql, player, player, roles)).toBe("+14155550133");
    }));

  it("is set by clearing a held number too, and outlasts leaving the server", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      const cap = member("2", ["b", "cap"]);
      setPhone(sql, cap, player, "4155550132", 1, actor);
      setPhone(sql, player, player, "", 2, actor);
      expect(phoneSource(sql, player).refused).toBe(true);
      forgetPhone(sql, player);
      expect(phoneSource(sql, player).refused).toBe(true);
      expect(() => setPhone(sql, cap, player, "4155550133", 3, actor)).toThrow(
        PHONE_REFUSED,
      );
    }));

  it("forgets the number and its setter on leaving, and a rejoin starts with no number", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      const cap = member("2", ["b", "cap"]);
      setPhone(sql, cap, player, "4155550132", 1, actor);
      forgetPhone(sql, player);
      expect(phoneSource(sql, player)).toEqual({
        by: null,
        at: null,
        refused: false,
      });
      expect(phoneFor(sql, player, player, roles)).toBeNull();
      setPhone(sql, cap, player, "4155550133", 2, actor);
      expect(phoneFor(sql, player, player, roles)).toBe("+14155550133");
    }));

  it("lets someone else clear a number of a person who refused, but not set one", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      const cap = member("2", ["b", "cap"]);
      setPhone(sql, player, player, "", 1, actor);
      // The inconsistent state a merge could once leave: refused and held at once.
      sql.exec(
        "INSERT INTO person_phones (person_id, phone, set_by, set_at) VALUES (?, '+14155550132', ?, 1)",
        player,
        cap,
      );
      setPhone(sql, cap, player, null, 2, actor);
      expect(phoneFor(sql, player, player, roles)).toBeNull();
      expect(phoneSource(sql, player).refused).toBe(true);
      expect(() => setPhone(sql, cap, player, "4155550133", 3, actor)).toThrow(
        PHONE_REFUSED,
      );
    }));

  it("says who set the number by role only", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      const cap = member("2", ["b", "cap"]);
      const alt = member("3", ["b", "alt"]);
      const source = () => phoneSource(sql, player);
      setPhone(sql, player, player, "4155550101", 1, actor);
      expect(source()).toEqual({ by: "self", at: 1, refused: false });
      setPhone(sql, cap, player, "4155550102", 2, actor);
      expect(source()).toEqual({ by: "captain", at: 2, refused: false });
      setPhone(sql, alt, player, "4155550103", 3, actor);
      expect(source()).toEqual({ by: "alternate", at: 3, refused: false });
      setPhone(sql, "mgr", player, "4155550104", 4, { roles, manager: true });
      expect(source()).toEqual({ by: "manager", at: 4, refused: false });
      setPhone(sql, "mgr", player, "4155550105", 5, {
        roles,
        manager: true,
        role: "alternate",
      });
      expect(source().by).toBe("alternate");
      expect(JSON.stringify(source())).not.toContain(cap);
    }));

  it("queues one DM a day when someone else saves or changes a number", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      const cap = member("2", ["b", "cap"]);
      // A saver nobody knows a name for is named by their role.
      sql.exec("UPDATE members SET name = '' WHERE id = '2'");
      setPhone(sql, cap, player, "4155550132", DAY, {
        ...told,
        guildName: "Pond *Hockey*",
      });
      // The same write again changes nothing and queues nothing.
      setPhone(sql, cap, player, "4155550132", DAY, told);
      setPhone(sql, cap, player, "4155550133", DAY + 60, told);
      setPhone(sql, cap, player, "4155550134", DAY + 120, told);
      const queued = notices(sql);
      expect(queued).toHaveLength(1);
      expect(queued[0]).toMatchObject({ user_id: "1" });
      expect(queued[0]?.id).toMatch(
        new RegExp(`^phone-set:${player}:2023-11-14$`),
      );
      const text = queued[0]?.message ?? "";
      expect(text).toContain("A Captain saved your phone number");
      expect(text).toContain("Pond ");
      expect(text).toContain("Hockey");
      expect(text).toContain("Your Captains, Alternates and managers see it");
      expect(text).toContain(`tm:dm:${guild}:-:phone-clear`);
      expect(text).not.toContain("5550132");
      // The delivered notice is gone, and the day still holds the bound.
      sql.exec("DELETE FROM notices");
      setPhone(sql, cap, player, "4155550135", DAY + 180, told);
      expect(notices(sql)).toHaveLength(0);
      // The next day tells once more.
      setPhone(sql, cap, player, "4155550136", DAY + 86400, told);
      setPhone(sql, cap, player, "4155550137", DAY + 86460, told);
      expect(notices(sql)).toHaveLength(1);
    }));

  it("counts the day in Los Angeles, not UTC", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      const cap = member("2", ["b", "cap"]);
      // 07:30 UTC on 2023-11-15 is still the evening of the 14th in Los Angeles.
      const early = Date.UTC(2023, 10, 15, 7, 30) / 1000;
      setPhone(sql, cap, player, "4155550132", early, told);
      expect(notices(sql)[0]?.id).toBe(`phone-set:${player}:2023-11-14`);
      // 08:30 UTC is after midnight in Los Angeles: a new day, told again.
      setPhone(sql, cap, player, "4155550133", early + 3600, told);
      expect(notices(sql).map((n) => n.id)).toEqual([
        `phone-set:${player}:2023-11-14`,
        `phone-set:${player}:2023-11-15`,
      ]);
    }));

  it("tells again when a Captain overrides after the person saved or cleared their own number the same day", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      const cap = member("2", ["b", "cap"]);
      setPhone(sql, cap, player, "4155550132", DAY, told);
      setPhone(sql, player, player, "4155550140", DAY + 60, told);
      setPhone(sql, cap, player, "4155550141", DAY + 120, told);
      expect(notices(sql)).toHaveLength(1);
      sql.exec("DELETE FROM notices");
      setPhone(sql, cap, player, "4155550142", DAY + 180, told);
      expect(notices(sql)).toHaveLength(0);
      setPhone(sql, player, player, "", DAY + 240, told);
      setPhone(sql, player, player, "4155550143", DAY + 250, told);
      setPhone(sql, cap, player, "4155550144", DAY + 300, told);
      expect(notices(sql)).toHaveLength(1);
    }));

  it("queues no DM for the person's own number, a clear, or a person with no Discord account", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      const cap = member("2", ["b", "cap"]);
      setPhone(sql, player, player, "4155550132", 1, told);
      setPhone(sql, player, player, "4155550133", 2, told);
      setPhone(sql, cap, player, null, 3, told);
      expect(notices(sql)).toEqual([]);
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES ('by-hand', 'Hand', '')",
      );
      setPhone(sql, cap, "by-hand", "4155550134", 4, {
        roles,
        manager: true,
        guildId: guild,
      });
      expect(notices(sql)).toEqual([]);
    }));

  it("names a manager and an Alternate by role", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      const alt = member("3", ["b", "alt"]);
      sql.exec("UPDATE members SET name = '' WHERE id = '3'");
      setPhone(sql, alt, player, "4155550132", DAY, told);
      setPhone(sql, "mgr", player, "4155550133", DAY + 86400, {
        roles,
        manager: true,
        guildId: guild,
      });
      const messages = notices(sql).map((row) => row.message);
      expect(messages[0]).toContain("An Alternate saved your phone number");
      expect(messages[1]).toContain("A manager saved your phone number");
    }));
});

describe("player preferences", () => {
  it("defaults to My teams and keeps what was saved", () =>
    inServer(({ sql, member }) => {
      const player = member("1", ["b"]);
      expect(playerPrefs(sql, player)).toEqual({
        subRequests: "teams",
        subPositions: [],
      });
      savePlayerPrefs(sql, player, { subRequests: "off" });
      savePlayerPrefs(sql, player, { subPositions: ["G", "D", "G"] });
      expect(playerPrefs(sql, player)).toEqual({
        subRequests: "off",
        subPositions: ["G", "D"],
      });
      expect(() =>
        savePlayerPrefs(sql, player, { subRequests: "all" as never }),
      ).toThrow();
      expect(() =>
        savePlayerPrefs(sql, player, { subPositions: ["X"] }),
      ).toThrow(InputError);
      expect(() =>
        savePlayerPrefs(sql, player, { subPositions: "GD" as never }),
      ).toThrow(InputError);
      expect(() =>
        savePlayerPrefs(sql, player, { subPositions: { 0: "G" } as never }),
      ).toThrow(InputError);
      expect(() =>
        savePlayerPrefs(sql, player, { subRequests: "off", extra: 1 } as never),
      ).toThrow(InputError);
      expect(() => savePlayerPrefs(sql, player, null as never)).toThrow(
        InputError,
      );
      expect(playerPrefs(sql, player).subPositions).toEqual(["G", "D"]);
    }));
});
