import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LEAGUE_SOURCES } from "../src/team/league/sources";
import { teamModule } from "../src/team/module";
import { DEFAULT_TEAM_SETTINGS } from "../src/team/settings";
import { admin, guildId, registerPlayer, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

const source = Object.values(LEAGUE_SOURCES).find(
  (s) => s.league,
) as (typeof LEAGUE_SOURCES)[keyof typeof LEAGUE_SOURCES];
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const role = (n: number) => `1000000000000001${n}`;
const member = (roles: string[]) => ({ ...admin, permissions: "0", roles });
const manager = member([role(10)]);
const DECIDER = "100000000000000999";

async function seed() {
  await workshop().bootstrap(guildId);
  await registerPlayer(DECIDER);
  await runInDurableObject(workshop(), (_, state) => {
    const { sql, kv } = state.storage;
    kv.put("settings", {
      ...kv.get<object>("settings"),
      managerRoleIds: manager.roles,
      operatorRoleId: role(11),
      captainRoleId: role(12),
      alternateRoleId: role(13),
      team: DEFAULT_TEAM_SETTINGS,
    });
    sql.exec("INSERT OR IGNORE INTO teams (id,name) VALUES ('t1','Owls')");
    sql.exec(
      `INSERT OR IGNORE INTO team_league_links (team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at,sync)
      VALUES ('t1',?,?,'2120','900','m',1,'auto')`,
      source.id,
      source.league?.refs[0],
    );
    sql.exec("DELETE FROM league_review");
    const add = (
      id: string,
      kind: string,
      decision: string | null,
      by: string | null,
      at: number,
    ) =>
      sql.exec(
        "INSERT INTO league_review(id,kind,subject,detail,created_at,updated_at,decision,decided_by,decided_at) VALUES (?,?,?,?,1,1,?,?,?)",
        id,
        kind,
        id,
        JSON.stringify({
          league: { for: 4, against: 2 },
          yours: { for: 3, against: 2 },
          secret: "kept inside",
        }),
        decision,
        by,
        at,
      );
    add("open", "result", null, null, 0);
    add("closed", "result", "closed", DECIDER, 900);
    add("suspension", "suspension", "apply", DECIDER, 800);
    add("system", "result", "apply", "Sharpen", 700);
    add("person", "result", "keep", DECIDER, 600);
    add("nameless", "result", "keep", "100000000000000998", 500);
    sql.exec(
      "UPDATE league_review SET detail = json_set(detail, '$.answeredAs', 'captain') WHERE id = 'nameless'",
    );
    for (let n = 0; n < 60; n++)
      add(`old${n}`, "missing", "keep", DECIDER, n + 1);
  });
}

describe("decisions already taken", () => {
  it("lists named fields and a name, newest first, up to the limit", async () => {
    await seed();
    for (const actor of [admin, manager]) {
      const view = await workshop().teamLeague(actor);
      const rows = view?.decided ?? [];
      expect(rows).toHaveLength(50);
      expect(rows.slice(0, 2)).toMatchObject([
        { id: "system", by: "Sharpen", value: "4–2", decision: "apply" },
        {
          id: "person",
          by: "Skater 999",
          value: "3–2",
          decision: "keep",
          at: 600,
        },
      ]);
      expect(rows[2]).toMatchObject({ id: "nameless", by: "A Captain" });
      expect(rows.map((row) => row.id)).not.toContain("suspension");
      expect(rows.map((row) => row.id)).not.toContain("closed");
      const sent = JSON.stringify(rows);
      expect(sent).not.toContain(DECIDER);
      expect(sent).not.toContain("kept inside");
    }
  });
  it.each([
    ["a Sharpener", [role(11)]],
    ["a Captain", [role(12)]],
    ["an Alternate", [role(13)]],
    ["a player", []],
  ])("is refused to %s", async (_, roles) => {
    await seed();
    expect(await workshop().teamLeague(manager)).not.toBeNull();
    expect(await workshop().teamLeague(member(roles))).toBeNull();
  });
});
