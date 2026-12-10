import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError } from "../src/errors";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import { readPositions, savePositions } from "../src/team/positions";
import {
  importPositions,
  type PositionsImport,
  parsePositionsCsv,
} from "../src/team/positions-import";
import { guildId, workshop } from "./helpers";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const teamRole = "100000000000000031";
const managerRole = "100000000000000043";
const actor = (n: number, roles: string[]): Actor => ({
  id: `1000000000000002${String(n).padStart(2, "0")}`,
  name: `Actor ${n}`,
  roles,
  permissions: "0",
});
const manager = actor(1, [managerRole]);
const player = actor(2, [teamRole]);
const HEADER = "Name,Center,Wing,Defense,Goalie";

async function server(on = true) {
  await workshop().bootstrap(guildId);
  await runInDurableObject(workshop(), (_, state) => {
    const stored = state.storage.kv.get<object>("settings") ?? {};
    state.storage.kv.put("settings", {
      ...stored,
      managerRoleIds: [managerRole],
      team: {
        quietStart: "22:00",
        quietEnd: "08:00",
      },
    });
    state.storage.kv.put("modules", { team: { on, at: 0, by: "test" } });
  });
  for (const who of [manager, player])
    await workshop().profileMutation(who, {
      requestId: crypto.randomUUID(),
      action: "profile-save",
      name: who === manager ? "Mara Boss" : "Jane Doe",
      number: who === manager ? "7" : "12",
      team: "Independent",
      preferredHollow: "radius-1_2",
      currentHollow: "radius-1_2",
      currentHollowConfirmed: true,
    });
}
const inServer = <T>(run: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => run(state.storage.sql));
const person = (name: string) =>
  inServer(
    (sql) =>
      sql
        .exec<{ id: string }>("SELECT id FROM people WHERE name = ?", name)
        .one().id,
  );
const run = (csv: string, dryRun = false, now = Date.now()) =>
  inServer((sql) => importPositions(sql, csv, manager.id, dryRun, now));
const ranking = async (name: string) =>
  inServer((sql) => readPositions(sql, person2(sql, name)));
const person2 = (sql: SqlStorage, name: string) =>
  sql.exec<{ id: string }>("SELECT id FROM people WHERE name = ?", name).one()
    .id;
const send = (who: Actor, body: Record<string, unknown>, requestId?: string) =>
  workshop().submitTeam(who, {
    requestId: requestId ?? crypto.randomUUID(),
    ...body,
  });
const rowsOf = (result: PositionsImport) =>
  result.rows.map((r) => `${r.name}: ${r.reason}`);

describe("positions CSV", () => {
  it("tolerates header case and order, a BOM, quotes, blank rows and line endings", () => {
    const rows = parsePositionsCsv(
      `﻿GOALIE,defense,"Wing",CENTER,# ,Player\r\n` +
        `4,3,2,1,12,"Doe, Jane ""JD"""\r\n\r\n,,,,,\r\n"1st",No,,2,,Bob\r`,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      name: 'Doe, Jane "JD"',
      cells: { C: "1", W: "2", D: "3", G: "4" },
      line: 2,
    });
    expect(rows[1]).toMatchObject({ name: "Bob", line: 5 });
  });

  it("counts physical lines, drops control and bidi characters, and caps a cell", () => {
    const rows = parsePositionsCsv(
      `${HEADER}\n"Jane\nDoe",1,2,3,4\nBo\u202Eb\u0007,1,2,3,4\n${"y".repeat(500)},1,2,3,4\n"open,1,2,3,4`,
    );
    expect(rows[0]).toMatchObject({ line: 2, name: "JaneDoe" });
    expect(rows[1]).toMatchObject({ line: 4, name: "Bob" });
    expect(rows[2]?.name).toHaveLength(80);
    expect(rows[3]?.line).toBe(6);
  });

  it("reads optional number and Discord name columns, and semicolons", () => {
    const [row] = parsePositionsCsv(
      "Discord name;Number;Name;Center;Wing;Defense;Goalie\njdoe;12;Jane;1;2;3;4",
    );
    expect(row).toMatchObject({ discord: "jdoe", number: "12", name: "Jane" });
  });

  it("joins separate First name and Last name columns, tolerating case, spaces and punctuation", () => {
    const rows = parsePositionsCsv(
      "FIRST  NAME,last_name,Center,Wing,Defense,Goalie\nJane,Doe,1,2,3,4\n,Solo,1,2,3,4",
    );
    expect(rows.map((r) => r.name)).toEqual(["Jane Doe", "Solo"]);
    const [single] = parsePositionsCsv(
      "Name,First name,Center,Wing,Defense,Goalie\nJane Doe,Ignored,1,2,3,4",
    );
    expect(single?.name).toBe("Jane Doe");
  });

  it("refuses a missing column, an empty file and a file too big", () => {
    for (const bad of [
      "Name,Center,Wing\nJane,1,2",
      "",
      `${HEADER}\n`,
      `${HEADER}\n${"Jane,1,2,3,4\n".repeat(1001)}`,
      `${HEADER}\n${"x".repeat(200_001)}`,
    ])
      expect(() => parsePositionsCsv(bad)).toThrow(InputError);
  });
});

describe("positions import", () => {
  it("imports matched rows and lists unmatched, ambiguous and invalid ones", async () => {
    await server();
    await inServer((sql) => {
      for (const [id, name] of [
        ["twin1", "Sam Twin"],
        ["twin2", "Sam Twin"],
      ])
        sql.exec("INSERT INTO people (id, name) VALUES (?, ?)", id, name);
    });
    const csv = [
      HEADER,
      "Jane Doe,1,2,3,4",
      "Nobody Here,1,2,3,4",
      "Sam Twin,1,2,3,4",
      "Mara Boss,1,1,3,4",
      "Mara Boss,5,2,3,4",
      ",1,2,3,4",
    ].join("\n");
    const result = await run(csv);
    expect(result).toMatchObject({
      matched: 1,
      imported: 1,
      unmatched: 2,
      invalid: 3,
    });
    expect(rowsOf(result)).toEqual(
      expect.arrayContaining([
        "Nobody Here: No match",
        "Sam Twin: More than one match",
        "Mara Boss: Rank used twice",
      ]),
    );
    expect((await ranking("Jane Doe"))?.source).toBe("import");
    expect(await ranking("Mara Boss")).toBeNull();
    expect(
      await inServer(
        (sql) =>
          sql
            .exec("SELECT 1 FROM position_ranks WHERE person_id LIKE 'twin%'")
            .toArray().length,
      ),
    ).toBe(0);
  });

  it("settles a tie by number, and matches a Discord name", async () => {
    await server();
    await inServer((sql) => {
      sql.exec(
        "INSERT INTO people (id, name, number) VALUES ('t1', 'Sam Twin', '5'), ('t2', 'Sam Twin', '6')",
      );
    });
    const result = await run(
      "Name,Number,Center,Wing,Defense,Goalie\nSam Twin,6,1,2,3,4",
    );
    expect(result.imported).toBe(1);
    expect(await inServer((sql) => readPositions(sql, "t2"))).not.toBeNull();
    const byDiscord = await run(
      `Discord,Center,Wing,Defense,Goalie\n${player.name},4,3,2,1`,
    );
    expect(byDiscord.matched + byDiscord.unmatched).toBe(1);
  });

  it("never replaces a self or Captain entry, on the first import or any later one", async () => {
    await server();
    const jane = await person("Jane Doe");
    const mara = await person("Mara Boss");
    const save = (id: string, source: "self" | "ca", at: number) =>
      inServer((sql) =>
        savePositions(
          sql,
          id,
          { kind: "skater", C: 2, W: 1, D: null },
          source,
          player.id,
          at,
        ),
      );
    await save(jane, "self", 1);
    await save(mara, "ca", 1);
    const csv = `${HEADER}\nJane Doe,1,2,3,4\nMara Boss,1,2,3,4`;
    for (const at of [1000, 2000, 3000]) {
      const result = await run(csv, false, at);
      expect(result).toMatchObject({ kept: 2, imported: 0, matched: 0 });
    }
    expect((await ranking("Jane Doe"))?.source).toBe("self");
    expect((await ranking("Mara Boss"))?.source).toBe("ca");
  });

  it("fills a missing ranking and replaces an earlier import", async () => {
    await server();
    await run(`${HEADER}\nJane Doe,1,2,3,4`, false, 1000);
    const again = await run(`${HEADER}\nJane Doe,2,1,3,4`, false, 2000);
    expect(again).toMatchObject({ imported: 1, kept: 0 });
    expect(await ranking("Jane Doe")).toMatchObject({
      source: "import",
      kind: "skater",
      ranking: { C: 2, W: 1, D: 3 },
    });
  });

  it("a placeholder Discord name is no evidence", async () => {
    await server();
    await inServer((sql) => {
      sql.exec("INSERT INTO members (id, name) VALUES ('m9', '🏒🏒')");
      sql.exec("INSERT INTO people (id, name) VALUES ('ben', 'Ben Other')");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id) VALUES ('m9', 'ben')",
      );
    });
    const result = await run(
      "Name,Discord,Center,Wing,Defense,Goalie\nJane Doe,-,1,2,3,4\nNobody Known,🏒🏒,1,2,3,4",
    );
    expect(result).toMatchObject({ imported: 1, unmatched: 1 });
    expect(await ranking("Jane Doe")).not.toBeNull();
    expect(await inServer((sql) => readPositions(sql, "ben"))).toBeNull();
  });

  it("a placeholder Discord name beside a real name never reaches the symbol-named member", async () => {
    await server();
    await inServer((sql) => {
      sql.exec("INSERT INTO members (id, name) VALUES ('m9', '🏒🏒')");
      sql.exec("INSERT INTO people (id, name) VALUES ('sym', 'Sym Holder')");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id) VALUES ('m9', 'sym')",
      );
    });
    const result = await run(
      "Name,Discord,Center,Wing,Defense,Goalie\nJane Doe,🏒🏒,1,2,3,4",
    );
    expect(result).toMatchObject({ imported: 1, unmatched: 0 });
    expect(await ranking("Jane Doe")).not.toBeNull();
    expect(await inServer((sql) => readPositions(sql, "sym"))).toBeNull();
  });

  it("lists a row whose name and Discord name point at different people", async () => {
    await server();
    await inServer((sql) => {
      sql.exec("INSERT INTO members (id, name) VALUES ('m8', 'bob_r')");
      sql.exec("INSERT INTO people (id, name) VALUES ('bob', 'Bob Rivers')");
      sql.exec(
        "INSERT INTO profiles (discord_id, person_id) VALUES ('m8', 'bob')",
      );
    });
    const result = await run(
      "Name,Discord,Center,Wing,Defense,Goalie\nJane Doe,bob_r,1,2,3,4",
    );
    expect(result).toMatchObject({ imported: 0, unmatched: 1 });
    expect(rowsOf(result)).toEqual(["Jane Doe: Name and Discord name differ"]);
    expect(await inServer((sql) => readPositions(sql, "bob"))).toBeNull();
  });

  it("imports neither of two rows for one person that disagree, and skips an x", async () => {
    await server();
    const result = await run(
      `${HEADER}\nJane Doe,1,2,3,4\nJane Doe,2,1,3,4\nMara Boss,1,x,3,4`,
    );
    expect(result).toMatchObject({ imported: 0, unmatched: 2, invalid: 1 });
    expect(rowsOf(result)).toContain("Mara Boss: Use 1 to 4 or No");
  });

  it("records who got which ranking from which row and what it replaced", async () => {
    await server();
    await run(`${HEADER}\nJane Doe,1,2,3,4`, false, 1000);
    await run(`\n${HEADER}\nJane Doe,2,1,3,4`.trim(), false, 2000);
    const rows = await inServer((sql) =>
      sql
        .exec<{ person_id: string; before: string; after: string }>(
          "SELECT person_id, before, after FROM team_audit WHERE subject = 'positions' ORDER BY id",
        )
        .toArray(),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]?.before).toBe("null");
    expect(JSON.parse(rows[1]?.before ?? "")).toMatchObject({
      source: "import",
      ranking: { C: 1, W: 2 },
    });
    expect(JSON.parse(rows[1]?.after ?? "")).toMatchObject({ line: 2 });
  });

  it("a 1,000 row import against 500 people indexes the pool once", async () => {
    await server();
    await inServer((sql) => {
      for (let n = 0; n < 500; n++)
        sql.exec(
          "INSERT INTO people (id, name) VALUES (?, ?)",
          `p${n}`,
          `Player${n} Surname${n}`,
        );
    });
    const lines = Array.from(
      { length: 1000 },
      (_, n) => `Player${n % 500} Surname${n % 500},1,2,3,4`,
    );
    const count = await inServer((sql) => {
      const seen: string[] = [];
      const counted = {
        exec: (query: string, ...args: unknown[]) => {
          seen.push(query);
          return sql.exec(query, ...args);
        },
      };
      const result = importPositions(
        counted as unknown as SqlStorage,
        `${HEADER}\n${lines.join("\n")}`,
        manager.id,
        false,
      );
      expect(result.imported).toBe(500);
      return {
        pool: seen.filter((q) => q.includes("FROM people LEFT JOIN profiles"))
          .length,
        total: seen.length,
      };
    });
    expect(count.pool).toBe(1);
    expect(count.total).toBeLessThan(500 * 12);
  });

  it("a re-import changes nothing", async () => {
    await server();
    const csv = `${HEADER}\nJane Doe,1,2,3,4`;
    expect((await run(csv)).imported).toBe(1);
    const before = await ranking("Jane Doe");
    const again = await run(csv, false, Date.now() + 10_000);
    expect(again).toMatchObject({ matched: 1, imported: 0 });
    expect(await ranking("Jane Doe")).toEqual(before);
  });

  it("a preview writes nothing", async () => {
    await server();
    const result = await run(`${HEADER}\nJane Doe,1,2,3,4`, true);
    expect(result).toMatchObject({ matched: 1, imported: 0 });
    expect(await ranking("Jane Doe")).toBeNull();
    expect(
      await inServer(
        (sql) =>
          sql
            .exec("SELECT 1 FROM team_audit WHERE subject = 'positions-import'")
            .toArray().length,
      ),
    ).toBe(0);
  });
});

describe("positions import action", () => {
  const body = (extra: Record<string, unknown> = {}) => ({
    action: "positions-import",
    csv: `${HEADER}\nJane Doe,1,2,3,4`,
    ...extra,
  });

  it("is manager-only, audited, and delivered twice imports once", async () => {
    await server();
    expect(await send(player, body())).toMatchObject({
      error: "Only a manager can do this.",
    });
    const requestId = crypto.randomUUID();
    const first = await send(manager, body(), requestId);
    expect(first).toMatchObject({
      result: { saved: true, positions: { imported: 1 } },
    });
    await inServer((sql) =>
      sql.exec("UPDATE position_ranks SET rank = NULL WHERE position = 'D'"),
    );
    expect(await send(manager, body(), requestId)).toEqual(first);
    expect((await ranking("Jane Doe"))?.ranking?.D).toBeNull();
    const audit = await inServer((sql) =>
      sql
        .exec<{ actor_id: string; after: string }>(
          "SELECT actor_id, after FROM team_audit WHERE subject = 'positions-import'",
        )
        .toArray(),
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actor_id).toBe(manager.id);
    expect(JSON.parse(audit[0]?.after ?? "")).toMatchObject({ imported: 1 });
  });

  it("sends a row naming a merged-away person to the surviving record", async () => {
    await server();
    await inServer((sql) => {
      sql.exec("INSERT INTO people (id, name) VALUES ('gone', 'Janet Old')");
      sql.exec(
        "UPDATE people SET merged_into = ?, merged_at = 1 WHERE id = 'gone'",
        person2(sql, "Jane Doe"),
      );
    });
    const result = await run(`${HEADER}\nJanet Old,4,3,2,1`);
    expect(result).toMatchObject({ matched: 1, imported: 1, unmatched: 0 });
    // Goalie 1st in the file is a Goalie, with no skating ranking.
    expect(await ranking("Jane Doe")).toMatchObject({
      kind: "goalie",
      ranking: null,
    });
    expect(
      await inServer(
        (sql) =>
          sql
            .exec("SELECT 1 FROM position_ranks WHERE person_id = 'gone'")
            .toArray().length,
      ),
    ).toBe(0);
  });

  it("previews without writing, and refuses a bad file", async () => {
    await server();
    expect(await send(manager, body({ dryRun: true }))).toMatchObject({
      result: { positions: { matched: 1, imported: 0 } },
    });
    expect(await ranking("Jane Doe")).toBeNull();
    expect(await send(manager, body({ csv: "Name\nJane" }))).toHaveProperty(
      "error",
    );
  });

  it("refuses while Teams is off", async () => {
    await server(false);
    expect(await send(manager, body())).toMatchObject({
      error: "Team management is off.",
    });
  });
});
