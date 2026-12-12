import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Profiles } from "../src/profiles";
import type { Actor } from "../src/settings";
import { todayIn } from "../src/team/discipline";
import { teamModule } from "../src/team/module";
import {
  changeRulebook,
  rulebookSettings,
} from "../src/team/rules/books/settings";
import { teamRulebook } from "../src/team/rules/books/team";
import { rulesAt } from "../src/team/rules/resolve";
import { admin, namespace } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

describe("dashboard rulebook settings", () => {
  it("gates administrators, managers and teams in the current server and serializes conflicting choices", async () => {
    const stub = namespace().getByName("rulebook-settings-a");
    const other = namespace().getByName("rulebook-settings-b");
    const manager = { ...admin, roles: ["m"], permissions: "0" };
    const player = { ...manager, roles: [] };
    const team = await runInDurableObject(stub, (_, state) => {
      state.storage.kv.put("settings", { managerRoleIds: ["m"] });
      return new Profiles(state.storage.sql).saveTeam({ name: "Blue" });
    });
    const foreign = await runInDurableObject(other, (_, state) =>
      new Profiles(state.storage.sql).saveTeam({ name: "Red" }),
    );
    const action = (
      who: Actor,
      body: object,
      requestId = crypto.randomUUID(),
    ) => stub.submitTeam(who, { requestId, ...body });
    const enable = { action: "rulebooks-set", rulebook: "khl", enabled: true };
    const choose = {
      action: "team-rulebook-set",
      teamId: team,
      rulebook: "khl",
      expectedVersion: 0,
    };
    expect(
      (await stub.teamLeagueSources(manager))?.rulebooks.books.filter(
        (b) => b.enabled,
      ),
    ).toEqual([]);
    expect(await stub.teamLeagueSources(player)).toBeNull();
    expect(await action(manager, enable)).toMatchObject({
      error: expect.stringContaining("administrator"),
    });
    expect(
      await action(admin, { ...enable, rulebook: "hockey-canada" }),
    ).toHaveProperty("error");
    expect(await action(manager, choose)).toHaveProperty("error");
    expect(await action(admin, enable)).toHaveProperty("result");
    expect(await action(admin, { ...enable, rulebook: "usah" })).toHaveProperty(
      "result",
    );
    expect(await action(player, choose)).toHaveProperty("error");
    expect(
      await action(manager, { ...choose, teamId: foreign }),
    ).toHaveProperty("error");
    const requests = [crypto.randomUUID(), crypto.randomUUID()];
    const results = await Promise.all([
      action(manager, choose, requests[0]),
      action(manager, { ...choose, rulebook: "usah" }, requests[1]),
    ]);
    expect(results.filter((result) => "error" in result)).toHaveLength(1);
    const selected = (await stub.teamLeagueSources(manager))?.rulebooks
      .teams[0];
    expect(selected?.version).toBe(1);
    const winner = selected?.rulebook === "khl" ? 0 : 1;
    const replay = await action(
      manager,
      { ...choose, rulebook: selected?.rulebook },
      requests[winner],
    );
    expect(replay).toEqual(results[winner]);
    expect(
      await action(admin, {
        ...enable,
        rulebook: selected?.rulebook,
        enabled: false,
      }),
    ).toHaveProperty("error", "Used by Blue.");
    expect(
      (await other.teamLeagueSources(admin))?.rulebooks.books.every(
        (b) => !b.enabled,
      ),
    ).toBe(true);
    expect(
      await action(manager, {
        ...choose,
        rulebook: "none",
        expectedVersion: 1,
      }),
    ).toHaveProperty("result");
    expect(
      await action(admin, {
        ...enable,
        rulebook: selected?.rulebook,
        enabled: false,
      }),
    ).toHaveProperty("result");
  });

  it("uses the Workshop local day, keeps historical choices and requires confirmation for a team with suspensions", async () => {
    const stub = namespace().getByName("rulebook-settings-history");
    await runInDurableObject(stub, (_, state) => {
      const sql = state.storage.sql;
      const teamId = new Profiles(sql).saveTeam({ name: "Blue" });
      const access = { manager: true, administrator: true };
      const write = (body: Record<string, unknown>, instant: string) => {
        const now = Date.parse(instant) / 1000;
        return state.storage.transactionSync(() =>
          changeRulebook(
            sql,
            access,
            "actor",
            body,
            todayIn(now, "America/Los_Angeles").toString(),
            now,
          ),
        );
      };
      const saturday = "2027-01-03T07:59:59Z";
      const sunday = "2027-01-03T08:00:00Z";
      const book = { action: "rulebooks-set", rulebook: "khl", enabled: true };
      const choice = {
        action: "team-rulebook-set",
        rulebook: "khl",
        expectedVersion: 0,
        teamId,
      };
      write(book, saturday);
      write(choice, saturday);
      sql.exec("INSERT INTO people (id) VALUES ('player')");
      sql.exec(
        `INSERT INTO suspensions (id, person_id, team_id, source, state, on_date, games, entered_by, created_at)
        VALUES ('suspension', 'player', ?, 'entered', 'active', '2027-01-02', 1, 'actor', 1)`,
        teamId,
      );
      const clear = { ...choice, rulebook: "none", expectedVersion: 1 };
      expect(() => write(clear, sunday)).toThrow("Confirm");
      write({ ...clear, confirmed: true }, sunday);
      write({ ...book, enabled: false }, sunday);
      expect(teamRulebook(sql, teamId, "2000-01-01")).toBe("khl");
      expect(teamRulebook(sql, teamId, "2027-01-02")).toBe("khl");
      expect(teamRulebook(sql, teamId, "2027-01-03")).toBeNull();
      expect(
        sql
          .exec(
            "SELECT count(*) AS n FROM team_audit WHERE team_id = ?",
            teamId,
          )
          .one().n,
      ).toBe(2);
    });
  });
});

it("applies both books to inherited teams, preserving the league's decisions and dated team changes", async () => {
  const stub = namespace().getByName("combined-books");
  await runInDurableObject(stub, (_, state) => {
    const sql = state.storage.sql;
    const write = (payload: Record<string, unknown>, date = "2027-01-01") =>
      state.storage.transactionSync(() =>
        changeRulebook(
          sql,
          { administrator: true, manager: true },
          "actor",
          payload,
          date,
          1,
        ),
      );
    const choice = {
      action: "team-rulebook-set",
      scope: "server",
      rulebooks: ["usah", "khl"],
      expectedVersion: 0,
    };
    const teamId = new Profiles(sql).saveTeam({ name: "Blue" });
    const enable = { action: "rulebooks-set", enabled: true };
    write({ ...enable, rulebook: "khl" });
    expect(() => write(choice)).toThrow("enabled");
    write({ ...enable, rulebook: "usah" });
    write(choice);
    expect(() =>
      write({ ...enable, rulebook: "usah", enabled: false }),
    ).toThrow("default");
    new Profiles(sql).saveTeam({ name: "Red" });
    const settings = rulebookSettings(sql, "2027-01-01");
    expect(settings.serverDefault.selected).toEqual(["khl", "usah"]);
    expect(settings.teams.map((t) => t.selected)).toEqual([
      ["khl", "usah"],
      ["khl", "usah"],
    ]);
    sql.exec(`INSERT INTO rule_overrides(rulebook,key,from_date,state,value,schema_version,set_by,set_at,version) VALUES
    ('usah','game_misconduct_games','2027-01-01','value','{"games":9}',1,'admin',1,1),
    ('usah','served_on_forfeit','2027-01-01','value','true',1,'admin',1,1)`);
    write(
      {
        action: "team-rulebook-set",
        teamId,
        rulebooks: ["usah"],
        expectedVersion: 1,
      },
      "2027-01-02",
    );
    const both = rulesAt(sql, { teamId, date: "2027-01-01" });
    expect(both.book).toBe("khl");
    expect(both.claim("game_misconduct_games")?.value).toEqual({ games: 9 });
    expect(both.claim("served_on_forfeit")).toBeNull();
    expect(rulesAt(sql, { teamId, date: "2027-01-02" }).book).toBe("usah");
    write(
      {
        action: "team-rulebook-set",
        teamId,
        rulebook: "default",
        expectedVersion: 2,
      },
      "2027-01-03",
    );
    expect(rulebookSettings(sql, "2027-01-03").teams[0]?.selected).toEqual([
      "khl",
      "usah",
    ]);
  });
});
