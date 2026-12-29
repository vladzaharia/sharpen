import { runInDurableObject } from "cloudflare:test";
import { env as bindings } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import "../src/team/module";
import { addExams, noExam, proven } from "../src/team/who-comes/exam";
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
const C = "300000000000000005";
const D = "300000000000000006";
const NOW = Date.UTC(2026, 5, 1, 20);

const directory = <T>(run: (object: Workshop, sql: SqlStorage) => T) =>
  runInDurableObject(
    namespace().getByName("member-directory"),
    (object, { storage }) => run(object as Workshop, storage.sql),
  );

/** The exam of `games` games, each missed by so many: ours, counting the In, the average. */
const of = (games: number, ours: number, ins: number, average: number) => ({
  games,
  ours: ours * games,
  ins: ins * games,
  average: average * games,
  leadIns: (ins - ours) * games,
  leadIns2: (ins - ours) ** 2 * games,
  leadAverage: (average - ours) * games,
  leadAverage2: (average - ours) ** 2 * games,
});

const sums = (n: number, came: number, games = 1): Pool => {
  const exam = games ? { ...of(games, 1, 0, 1) } : noExam();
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
  const none = { format: POOL_FORMAT, looks: {} };

  it("says nothing with fewer than two other servers", async () => {
    await fresh();
    // One server, then two: nobody gets another's sums.
    expect(await send(A, sums(10, 9))).toEqual(none);
    expect(await send(B, sums(4, 1, 3))).toEqual(none);
    expect(await send(A, sums(10, 9))).toEqual(none);
  });

  it("gives each of three servers the total of the other two", async () => {
    await fresh();
    await send(A, sums(10, 9));
    await send(B, sums(4, 1, 3));
    const forC = await send(C, sums(6, 3, 2));
    expect(forC.looks[48]?.kinds).toEqual({ in: [14, 10] });
    expect(forC.looks[48]?.exam).toMatchObject({ games: 4, ours: 4 });
    expect((await send(A, sums(10, 9))).looks[48]?.kinds).toEqual({
      in: [10, 4],
    });
    // No id in the answer.
    expect(JSON.stringify(forC)).not.toMatch(/3000000000/);
  });

  it("does not count a server that has stopped sending", async () => {
    await fresh();
    await send(A, sums(10, 9));
    await send(B, sums(4, 1));
    await directory(
      (_, sql) =>
        void sql.exec(
          "UPDATE platform_who_comes SET at = ? WHERE guild_id = ?",
          Date.now() - 15 * 86_400_000,
          A,
        ),
    );
    expect(await send(C, sums(6, 3))).toEqual(none);
    await send(D, sums(2, 2));
    expect((await send(C, sums(6, 3))).looks[48]?.kinds).toEqual({
      in: [6, 3],
    });
  });

  it("leaves out what only one other server has", async () => {
    await fresh();
    const lone = sums(5, 5, 0);
    await send(A, {
      ...lone,
      looks: {
        48: {
          ...sums(10, 9).looks[48],
          kinds: { in: [10, 9], maybe: [3, 1] },
        },
        24: lone.looks[48],
      },
    });
    await send(B, sums(4, 1, 0));
    const forC = await send(C, sums(1, 1));
    expect(forC.looks).toEqual({
      48: { kinds: { in: [14, 10] }, exam: noExam(), recent: noExam() },
    });
  });

  it("counts a server sent twice once", async () => {
    await fresh();
    await send(A, sums(10, 9));
    await send(A, sums(12, 9));
    await send(B, sums(1, 1));
    expect((await send(C, sums(1, 1))).looks[48]?.kinds).toEqual({
      in: [13, 10],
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

  const look = (exam: Pool["looks"][48] & object) => ({
    format: POOL_FORMAT,
    looks: { 48: exam },
  });
  const graded = (exam: ReturnType<typeof of>) =>
    look({ kinds: {}, exam, recent: noExam() });

  // The asker's own 500 games, and a pool of one big server beside a small one.
  it.each([
    ["50 bad games silence 500 good ones", of(500, 1, 3, 3), of(50, 15, 1, 1)],
    [
      "200 flattering ones unlock 500 bad ones",
      of(500, 3, 2, 2),
      of(200, 0, 15, 15),
    ],
  ])("does not let one server's %s", async (_, own, lone) => {
    await fresh();
    await send(HUGE, graded(lone));
    await send(B, graded(of(1, 1, 1, 1)));
    const pool = (await send(D, graded(noExam()))).looks[48]?.exam ?? noExam();
    expect(pool.games).toBe(41);
    expect(proven(addExams(own, pool))).toBe(proven(own));
  });

  it("leaves out misses no team has", async () => {
    await fresh();
    await send(A, graded(of(5, 1, 2, 2)));
    await send(B, graded(of(5, 16, 2, 2)));
    expect((await send(C, graded(noExam()))).looks).toEqual({});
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
      // A lead that is not the difference of its misses, squares too small, sums of no game, recent above the whole.
      withLook({ exam: { ...of(2, 1, 3, 3), leadIns: 5 } }),
      withLook({ exam: { ...of(2, 1, 3, 3), leadIns2: 4 } }),
      withLook({ exam: { ...of(1, 1, 3, 3), games: 0 } }),
      withLook({ recent: of(9, 1, 0, 1) }),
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
    await send(C, sums(6, 3));
    await server(A, async (core) => {
      await shareWhoComes(core, NOW);
      expect(kept(core.storage.sql)?.looks[48]?.kinds).toEqual({ in: [10, 4] });
    });
    expect((await send(B, sums(4, 1))).looks[48]?.kinds).toEqual({
      in: [16, 12],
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
