import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { confirm } from "../src/core/links";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import { InputError } from "../src/errors";
import { Profiles } from "../src/profiles";
import { forgetPhone, phoneFor, setPhone } from "../src/team/phone";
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
      // Person ids are random and may hold any digits, so they are left out of the search for the number.
      const withoutIds = (list: Record<string, unknown>[]) =>
        JSON.stringify(list.map(({ person_id, actor_id, ...rest }) => rest));
      expect(withoutIds(rows)).not.toMatch(/555|\+1/);
      expect(
        withoutIds(
          sql
            .exec<Record<string, string | null>>("SELECT * FROM team_audit")
            .toArray(),
        ),
      ).not.toMatch(/0132|0199|0111/);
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
