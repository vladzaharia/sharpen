import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError } from "../src/errors";
import type { Actor } from "../src/settings";
import { teamModule } from "../src/team/module";
import { readRanking, saveRanking } from "../src/team/positions";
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
        state: on ? "on" : "off",
        quietStart: "22:00",
        quietEnd: "08:00",
      },
    });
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
  inServer((sql) => readRanking(sql, person2(sql, name)));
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

  it("reads optional number and Discord name columns, and semicolons", () => {
    const [row] = parsePositionsCsv(
      "Discord name;Number;Name;Center;Wing;Defense;Goalie\njdoe;12;Jane;1;2;3;4",
    );
    expect(row).toMatchObject({ discord: "jdoe", number: "12", name: "Jane" });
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
        "Mara Boss: Use each rank once",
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
    expect(await inServer((sql) => readRanking(sql, "t2"))).not.toBeNull();
    const byDiscord = await run(
      `Discord,Center,Wing,Defense,Goalie\n${player.name},4,3,2,1`,
    );
    expect(byDiscord.matched + byDiscord.unmatched).toBe(1);
  });

  it("never overwrites a newer self entry; an older one is overwritten after an import", async () => {
    await server();
    const jane = await person("Jane Doe");
    const save = (source: "self" | "ca", at: number) =>
      inServer((sql) =>
        saveRanking(
          sql,
          jane,
          { C: 2, W: 1, D: null, G: null },
          source,
          player.id,
          at,
        ),
      );
    await save("self", Date.now());
    const first = await run(`${HEADER}\nJane Doe,1,2,3,4`);
    expect(first).toMatchObject({ newer: 1, imported: 0, matched: 0 });
    expect((await ranking("Jane Doe"))?.source).toBe("self");
    // A later import: the self entry now predates the last import, so it is replaced.
    const second = await run(
      `${HEADER}\nJane Doe,1,2,3,4`,
      false,
      Date.now() + 1000,
    );
    expect(second).toMatchObject({ newer: 0 });
    // The self entry was made after that first import: kept.
    await save("ca", Date.now() + 5000);
    const third = await run(
      `${HEADER}\nJane Doe,4,3,2,1`,
      false,
      Date.now() + 6000,
    );
    expect(third.newer + third.imported).toBe(1);
  });

  it("replaces a self entry made before the last import", async () => {
    await server();
    const jane = await person("Jane Doe");
    await run(`${HEADER}\nMara Boss,1,2,3,4`, false, 1000);
    await inServer((sql) =>
      saveRanking(
        sql,
        jane,
        { C: 2, W: 1, D: null, G: null },
        "self",
        "x",
        500,
      ),
    );
    const result = await run(`${HEADER}\nJane Doe,1,2,3,4`, false, 2000);
    expect(result).toMatchObject({ imported: 1, newer: 0 });
    expect(await ranking("Jane Doe")).toMatchObject({
      source: "import",
      ranking: { C: 1, W: 2, D: 3, G: 4 },
    });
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
      sql.exec("UPDATE position_ranks SET rank = NULL WHERE position = 'G'"),
    );
    expect(await send(manager, body(), requestId)).toEqual(first);
    expect((await ranking("Jane Doe"))?.ranking.G).toBeNull();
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
      error: "Teams are off.",
    });
  });
});
