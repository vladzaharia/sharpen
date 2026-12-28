import { runInDurableObject } from "cloudflare:test";
import { env as bindings } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import "../src/team/module";
import { noExam } from "../src/team/who-comes/exam";
import { POOL_FORMAT, type Pool } from "../src/team/who-comes/pool";
import {
  serverTotals,
  shareWhoComes,
  tickWhoComes,
} from "../src/team/who-comes/store";
import type { Workshop } from "../src/workshop";
import { namespace } from "./helpers";

const env = bindings as unknown as Env;
const A = "300000000000000001";
const B = "300000000000000002";
const HUGE = "300000000000000003";
const NOW = Date.UTC(2026, 5, 1, 20);

const directory = <T>(run: (object: Workshop, sql: SqlStorage) => T) =>
  runInDurableObject(
    namespace().getByName("member-directory"),
    (object, { storage }) => run(object as Workshop, storage.sql),
  );

const sums = (n: number, came: number, games = 1): Pool => {
  const exam = { ...noExam(), games, ours: 2, leadIns: -1, leadIns2: 1 };
  return {
    format: POOL_FORMAT,
    looks: { 48: { kinds: { in: [n, came] }, exam, recent: noExam() } },
  };
};
const send = (guildId: string, body: unknown) =>
  directory((object) => object.platformWhoComes(guildId, body));
const fresh = () =>
  directory((_, sql) => void sql.exec("DELETE FROM platform_who_comes"));

describe("the pool of who came", () => {
  it("gives two servers each other's sums, not their own", async () => {
    await fresh();
    expect(await send(A, sums(10, 9))).toEqual({
      format: POOL_FORMAT,
      looks: {},
    });
    expect((await send(B, sums(4, 1, 3))).looks[48]?.kinds).toEqual({
      in: [10, 9],
    });
    const forA = await send(A, sums(10, 9));
    expect(forA.looks[48]).toEqual(sums(4, 1, 3).looks[48]);
    // No id in the answer.
    expect(JSON.stringify(forA)).not.toMatch(/3000000000/);
  });

  it("counts a server sent twice once", async () => {
    await fresh();
    await send(A, sums(10, 9));
    await send(A, sums(12, 9));
    expect((await send(B, sums(1, 1))).looks[48]?.kinds).toEqual({
      in: [12, 9],
    });
  });

  it("holds a huge server to its limit", async () => {
    await fresh();
    await send(HUGE, sums(8000, 6000));
    await send(A, sums(10, 9));
    expect((await send(B, sums(1, 1))).looks[48]?.kinds).toEqual({
      in: [410, 309],
    });
  });

  it("refuses bad bodies and keeps nothing of them", async () => {
    await fresh();
    const good = sums(10, 9);
    const at = good.looks[48];
    const withLook = (change: object) => ({
      ...good,
      looks: { 48: { ...at, ...change } },
    });
    const bad: unknown[] = [
      undefined,
      null,
      [],
      {},
      { ...good, format: POOL_FORMAT + 1 },
      { ...good, team: "t" },
      { ...good, looks: { 72: at } },
      withLook({ kinds: { in: [9, 10] } }),
      withLook({ kinds: { in: [1.5, 1] } }),
      withLook({ kinds: { in: [-1, -1] } }),
      withLook({ kinds: { in: [1] } }),
      withLook({ kinds: { gone: [1, 1] } }),
      withLook({ exam: { ...noExam(), ours: -1 } }),
      withLook({ exam: { ...noExam(), games: "1" } }),
      withLook({ exam: { games: 1 } }),
      withLook({ recent: undefined }),
      { ...good, looks: { 48: { ...at, note: "x".repeat(5000) } } },
    ];
    await directory((object, sql) => {
      for (const body of bad)
        expect(() => object.platformWhoComes(A, body)).toThrow();
      expect(() => object.platformWhoComes("not a server", good)).toThrow();
      expect(sql.exec("SELECT 1 FROM platform_who_comes").toArray()).toEqual(
        [],
      );
    });
  });

  it("is refused outside the directory", async () => {
    await runInDurableObject(namespace().getByName(A), (object) => {
      expect(() =>
        (object as Workshop).platformWhoComes(A, sums(1, 1)),
      ).toThrow("Unknown action.");
    });
  });

  it("forgets a deleted server's sums", async () => {
    await fresh();
    await send(A, sums(10, 9));
    await send(B, sums(4, 1));
    await directory((object, sql) => {
      sql.exec(
        "INSERT INTO platform_servers (guild_id, installed_at, removed_at, updated_at) VALUES (?, 1, 2, 2)",
        A,
      );
      sql.exec(
        "INSERT INTO platform_deletions (guild_id, left_at, granted_at) VALUES (?, 2, 3)",
        A,
      );
      expect(
        object.platformDeleted({
          guildId: A,
          leftAt: 2,
          tables: 1,
          rows: 1,
          files: 0,
          credits: [],
        }),
      ).toBe(true);
      expect(
        sql.exec("SELECT guild_id FROM platform_who_comes").toArray(),
      ).toEqual([{ guild_id: B }]);
    });
  });
});

describe("the night's exchange", () => {
  /** A server with one team's sums, ticked at noon in Los Angeles. */
  const server = <T>(
    guildId: string,
    run: (core: { storage: DurableObjectStorage; env: Env }) => T | Promise<T>,
  ) =>
    runInDurableObject(namespace().getByName(guildId), (_, { storage }) => {
      storage.kv.put("guild-id", guildId);
      storage.sql.exec(
        "INSERT OR REPLACE INTO who_comes (team_id, format, counted_at, counts, silent) VALUES ('t', ?, 0, ?, 0)",
        POOL_FORMAT,
        JSON.stringify(sums(10, 9)),
      );
      return run({ storage, env });
    });
  const kept = (sql: SqlStorage) => {
    const row = sql
      .exec<{ counts: string }>("SELECT counts FROM who_comes WHERE team_id=''")
      .one();
    return (JSON.parse(row.counts) as { pool?: Pool }).pool;
  };

  it("sends this server's sums and keeps the others'", async () => {
    await fresh();
    await send(B, sums(4, 1));
    await server(A, async (core) => {
      await shareWhoComes(core, NOW);
      expect(kept(core.storage.sql)?.looks[48]?.kinds).toEqual({ in: [4, 1] });
    });
    expect((await send(B, sums(4, 1))).looks[48]?.kinds).toEqual({
      in: [10, 9],
    });
  });

  it("goes on from its own sums when the directory fails", async () => {
    const failing = {
      WORKSHOPS: {
        getByName: () => ({
          platformWhoComes: () => Promise.reject(new Error("down")),
        }),
      },
    } as unknown as Env;
    await server("300000000000000004", async (core) => {
      await expect(
        shareWhoComes({ ...core, env: failing }, NOW),
      ).resolves.toBeUndefined();
      expect(kept(core.storage.sql)).toBeUndefined();
      expect(serverTotals(core.storage.sql).looks[48]).toBeDefined();
      // The walk is over for today.
      expect(tickWhoComes(core, NOW)).toBe(false);
    });
  });
});
