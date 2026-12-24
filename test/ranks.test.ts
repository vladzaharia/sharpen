import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { confirm } from "../src/core/links";
import { runMigrations } from "../src/core/migrations";
import { Profiles } from "../src/profiles";
import { gamedayPlayers } from "../src/team/gameday-home";
import { personFacts } from "../src/team/list-people";
import { linkAccount, unlinkAccount } from "../src/team/merge";
import {
  effectiveRank,
  requestMemberSync,
  setOverride,
} from "../src/team/ranks";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { namespace } from "./helpers";

const settings = { captainRoleId: "cap", alternateRoleId: "alt" };
const admin = { administrator: true, manager: true };
const manager = { administrator: false, manager: true };
const player = { administrator: false, manager: false };
let sequence = 0;

/** A server with Blue (role b) and Purple (role p), and a helper to add members. */
async function inServer<T>(
  run: (ctx: {
    sql: SqlStorage;
    blue: string;
    purple: string;
    member: (id: string, roles: string[]) => string;
  }) => T,
): Promise<T> {
  const stub = namespace().getByName(`ranks-${sequence++}`);
  return runInDurableObject(stub, async (_, state) => {
    runMigrations(state.storage, TEAM_SCHEMA_MIGRATIONS, "team");
    const sql = state.storage.sql;
    const profiles = new Profiles(sql);
    const blue = profiles.saveTeam({ name: "Blue Team" });
    const purple = profiles.saveTeam({ name: "Purple Team" });
    confirm(sql, "team-role", blue, "b", "admin");
    confirm(sql, "team-role", purple, "p", "admin");
    const member = (id: string, roles: string[]) => {
      profiles.ensure({ id, name: id, roles, permissions: "0" });
      return sql
        .exec<{ person_id: string }>(
          "SELECT person_id FROM profiles WHERE discord_id = ?",
          id,
        )
        .one().person_id;
    };
    return run({ sql, blue, purple, member });
  });
}
const rank = (
  sql: SqlStorage,
  person: string,
  team: string,
  roles?: string[],
) => effectiveRank(sql, settings, person, team, roles);

describe("effective rank", () => {
  it("takes the default from roles, Captain over Alternate, on every team", () =>
    inServer(({ sql, blue, purple, member }) => {
      const both = member("1", ["b", "p", "cap", "alt"]);
      const alt = member("2", ["b", "alt"]);
      const plain = member("3", ["b"]);
      expect(rank(sql, both, blue)).toBe("captain");
      expect(rank(sql, both, purple)).toBe("captain");
      expect(rank(sql, alt, blue)).toBe("alternate");
      expect(rank(sql, alt, purple)).toBeNull();
      expect(rank(sql, plain, blue)).toBe("player");
    }));

  it("has no rank without an account, and uses live roles over cached ones", () =>
    inServer(({ sql, blue, member }) => {
      sql.exec("INSERT INTO people(id) VALUES ('ghost')");
      expect(rank(sql, "ghost", blue)).toBeNull();
      const person = member("1", ["b"]);
      expect(rank(sql, person, blue)).toBe("player");
      expect(rank(sql, person, blue, ["b", "cap"])).toBe("captain");
      expect(rank(sql, person, blue, [])).toBeNull();
    }));

  it("applies an override in either direction only to a member on the team", () =>
    inServer(({ sql, blue, purple, member }) => {
      const captain = member("1", ["b", "p", "cap"]);
      const plain = member("2", ["b"]);
      setOverride(sql, admin, purple, captain, "player", "admin", undefined, {
        captainRoleId: "",
        alternateRoleId: "",
      });
      setOverride(sql, admin, blue, plain, "captain", "admin", undefined, {
        captainRoleId: "",
        alternateRoleId: "",
      });
      expect(rank(sql, captain, blue)).toBe("captain");
      expect(rank(sql, captain, purple)).toBe("player");
      expect(rank(sql, plain, blue)).toBe("captain");
      expect(() =>
        setOverride(
          sql,
          admin,
          purple,
          plain,
          "alternate",
          "admin",
          undefined,
          { captainRoleId: "", alternateRoleId: "" },
        ),
      ).toThrow("Not on Purple Team.");
      // Leaving the team: the override is kept but grants nothing, and returns with the role.
      expect(rank(sql, plain, blue, [])).toBeNull();
      expect(rank(sql, plain, blue, ["b"])).toBe("captain");
    }));

  it("counts a linked manual player only on their own active team and never promotes by server role alone", () =>
    inServer(({ sql, blue, purple, member }) => {
      const id = member("1", ["cap"]);
      sql.exec("DELETE FROM team_roles");
      sql.exec(
        "INSERT INTO team_players(team_id,person_id,added_by,added_at) VALUES (?,?,'admin',0)",
        blue,
        id,
      );
      expect(rank(sql, id, blue, [])).toBe("player");
      expect(rank(sql, id, blue)).toBe("player");
      expect(rank(sql, id, purple)).toBeNull();
      sql.exec("DELETE FROM team_players");
      expect(rank(sql, id, blue)).toBeNull();
    }));
  it("gives a linked roster member player access unless overridden", () =>
    inServer(({ sql, blue, member }) => {
      const person = member("1", []);
      const roster = () => true;
      expect(
        effectiveRank(sql, settings, person, blue, undefined, roster),
      ).toBe("player");
      setOverride(sql, admin, blue, person, "alternate", "admin", roster, {
        captainRoleId: "",
        alternateRoleId: "",
      });
      expect(
        effectiveRank(sql, settings, person, blue, undefined, roster),
      ).toBe("alternate");
    }));
});

describe("setOverride", () => {
  it("refuses everyone but managers and administrators", () =>
    inServer(({ sql, blue, member }) => {
      const person = member("1", ["b"]);
      expect(() =>
        setOverride(sql, player, blue, person, "captain", "m", undefined, {
          captainRoleId: "",
          alternateRoleId: "",
        }),
      ).toThrow("Only a manager");
      expect(
        sql.exec("SELECT * FROM team_rank_overrides").toArray(),
      ).toHaveLength(0);
      expect(
        sql.exec("SELECT * FROM team_audit WHERE subject = 'rank'").toArray(),
      ).toHaveLength(0);
    }));

  it("audits each change and clears, and cascades with the team", () =>
    inServer(({ sql, blue, member }) => {
      const person = member("1", ["b"]);
      setOverride(sql, admin, blue, person, "captain", "admin", undefined, {
        captainRoleId: "",
        alternateRoleId: "",
      });
      setOverride(sql, admin, blue, person, "captain", "admin", undefined, {
        captainRoleId: "",
        alternateRoleId: "",
      });
      setOverride(sql, admin, blue, person, "player", "admin2", undefined, {
        captainRoleId: "",
        alternateRoleId: "",
      });
      setOverride(sql, admin, blue, person, null, "admin", undefined, {
        captainRoleId: "",
        alternateRoleId: "",
      });
      const audit = sql
        .exec<{
          before: string | null;
          after: string | null;
          actor_id: string;
          subject: string;
        }>(
          "SELECT subject, before, after, actor_id FROM team_audit WHERE team_id = ? AND subject = 'rank' ORDER BY id",
          blue,
        )
        .toArray();
      expect(
        audit.map((row) => [row.subject, row.before, row.after, row.actor_id]),
      ).toEqual([
        ["rank", null, "captain", "admin"],
        ["rank", "captain", "player", "admin2"],
        ["rank", "player", null, "admin"],
      ]);
      setOverride(sql, admin, blue, person, "alternate", "admin", undefined, {
        captainRoleId: "",
        alternateRoleId: "",
      });
      sql.exec("DELETE FROM teams WHERE id = ?", blue);
      expect(
        sql.exec("SELECT * FROM team_rank_overrides").toArray(),
      ).toHaveLength(0);
    }));

  it("clears an inactive override and rejects an unknown rank", () =>
    inServer(({ sql, blue, member }) => {
      const person = member("1", ["b"]);
      setOverride(sql, admin, blue, person, "captain", "admin", undefined, {
        captainRoleId: "",
        alternateRoleId: "",
      });
      sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = ?", person);
      setOverride(sql, admin, blue, person, null, "admin", undefined, {
        captainRoleId: "",
        alternateRoleId: "",
      });
      expect(
        sql.exec("SELECT * FROM team_rank_overrides").toArray(),
      ).toHaveLength(0);
      expect(() =>
        setOverride(
          sql,
          admin,
          blue,
          person,
          "staff" as never,
          "admin",
          undefined,
          { captainRoleId: "", alternateRoleId: "" },
        ),
      ).toThrow();
    }));
});

describe("background audience staleness", () => {
  const HOUR = 3_600_000;
  const kv = (job: unknown) => {
    const store = new Map<string, unknown>([["member-sync", job]]);
    return {
      get: <T>(key: string) => store.get(key) as T | undefined,
      put: (key: string, value: unknown) => void store.set(key, value),
    };
  };
  const done = (completedAt: number, next = completedAt + 6 * HOUR) => ({
    after: "0",
    count: 0,
    next,
    completedAt,
    error: null,
  });
  const now = 100 * HOUR;

  it("requests a sync when something is due within the hour and the last sync is old", () => {
    const store = kv(done(now - 2 * HOUR));
    expect(requestMemberSync(store, now + 30 * 60_000, now)).toBe(true);
    expect(store.get<{ next: number }>("member-sync")?.next).toBe(now);
  });

  it("leaves a fresh sync, a far-off open, a sync under way and a pending sync alone", () => {
    expect(
      requestMemberSync(kv(done(now - 10 * 60_000)), now + 1000, now),
    ).toBe(false);
    expect(
      requestMemberSync(kv(done(now - 2 * HOUR)), now + 2 * HOUR, now),
    ).toBe(false);
    expect(
      requestMemberSync(
        kv({ ...done(now - 2 * HOUR), after: "55" }),
        now + 1000,
        now,
      ),
    ).toBe(false);
    expect(
      requestMemberSync(kv(done(now - 2 * HOUR, now - 1)), now + 1000, now),
    ).toBe(false);
    expect(
      requestMemberSync({ get: () => undefined, put() {} }, now, now),
    ).toBe(false);
  });
});

describe("the letter a list shows", () => {
  it("shows Rally the letter of a player added by hand", () =>
    inServer(({ sql, blue, member }) => {
      const person = member("1", []);
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 'm', 0)",
        blue,
        person,
      );
      setOverride(sql, admin, blue, person, "captain", "admin", undefined, {
        captainRoleId: "",
        alternateRoleId: "",
      });
      const listed = gamedayPlayers(
        sql,
        { manager: true, rank: () => null },
        blue,
        settings,
      );
      expect(listed.groups.flatMap((group) => group.players)).toMatchObject([
        { personId: person, rank: "captain" },
      ]);
    }));

  it("drops the office letter of someone who left the team", () =>
    inServer(({ sql, blue, member }) => {
      const person = member("1", ["b"]);
      setOverride(sql, admin, blue, person, "captain", "admin", undefined, {
        captainRoleId: "",
        alternateRoleId: "",
      });
      const letters = () =>
        personFacts(sql, settings, 0, [{ personId: person, teams: [blue] }])[0]
          ?.letters;
      expect(letters()).toEqual({ [blue]: "C" });
      sql.exec("UPDATE profiles SET roles = '[]' WHERE person_id = ?", person);
      expect(letters()).toEqual({});
    }));
});

describe("a letter that waits for an account", () => {
  const waiting = (
    run: (ctx: {
      sql: SqlStorage;
      team: string;
      player: string;
      link: (letters?: { teamId: string; rank: string }[]) => void;
      seen: () => unknown[];
    }) => void,
  ) =>
    inServer(({ sql, blue, member }) => {
      const account = member("123456789012345678", []);
      const id = "hand";
      sql.exec("INSERT INTO people (id, name) VALUES (?, 'Sam')", id);
      sql.exec(
        "INSERT INTO team_players (team_id, person_id, added_by, added_at) VALUES (?, ?, 'm', 0)",
        blue,
        id,
      );
      setOverride(sql, manager, blue, id, "captain", "m", undefined, {
        captainRoleId: "",
        alternateRoleId: "",
      });
      run({
        sql,
        team: blue,
        player: id,
        link: (letters) =>
          void linkAccount(
            sql,
            "123456789012345678",
            id,
            { name: "account", number: "account", team: "account" },
            "m",
            0,
            letters,
          ),
        // What every message, thread and page asks, and what Rally lists.
        seen: () => [
          effectiveRank(sql, settings, id, blue),
          gamedayPlayers(
            sql,
            { manager: true, rank: () => null },
            blue,
            settings,
          )
            .groups.flatMap((group) => group.players)
            .find((row) => row.personId !== account)?.rank,
        ],
      });
    });

  it("gives nothing after a link that does not name it, until a manager confirms", () =>
    waiting(({ sql, team, player, link, seen }) => {
      expect(seen()).toEqual([null, null]);
      link();
      expect(seen()).toEqual(["player", "player"]);
      setOverride(sql, manager, team, player, "captain", "m", undefined, {
        captainRoleId: "",
        alternateRoleId: "",
      });
      expect(seen()).toEqual(["captain", "captain"]);
    }));

  it("keeps 'None' beside a waiting letter where a Discord role would give one", () =>
    waiting(({ sql, team, player, link, seen }) => {
      link();
      sql.exec(`UPDATE profiles SET roles = '["b","cap"]'`);
      setOverride(
        sql,
        manager,
        team,
        player,
        "player",
        "m",
        undefined,
        settings,
      );
      expect(seen()).toEqual(["player", "player"]);
    }));

  it("clears a waiting letter on 'None' where no role gives one", () =>
    waiting(({ sql, team, player, link }) => {
      link();
      sql.exec(`UPDATE profiles SET roles = '["b"]'`);
      setOverride(
        sql,
        manager,
        team,
        player,
        "player",
        "m",
        undefined,
        settings,
      );
      expect(
        sql.exec("SELECT 1 FROM team_rank_overrides").toArray(),
      ).toHaveLength(0);
    }));

  it("keeps an account's 'Player' over the waiting letter it is linked to, and Unlink restores both", () =>
    waiting(({ sql, team, link, seen }) => {
      const account = sql
        .exec<{ person_id: string }>("SELECT person_id FROM profiles")
        .one().person_id;
      sql.exec(`UPDATE profiles SET roles = '["b","cap"]'`);
      setOverride(sql, manager, team, account, "player", "m", undefined, {
        captainRoleId: "",
        alternateRoleId: "",
      });
      const stored = () =>
        sql
          .exec(
            "SELECT person_id, rank, set_by FROM team_rank_overrides ORDER BY rank",
          )
          .toArray();
      const before = stored();
      link();
      expect(seen()[0]).toBe("player");
      expect(stored()).toHaveLength(1);
      unlinkAccount(sql, "123456789012345678", "m", 1);
      expect(stored()).toEqual(before);
    }));

  it("takes effect with a link that names it", () =>
    waiting(({ team, link, seen }) => {
      link([{ teamId: team, rank: "captain" }]);
      expect(seen()).toEqual(["captain", "captain"]);
    }));
});
