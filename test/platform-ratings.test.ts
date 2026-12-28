import {
  createExecutionContext,
  env,
  runInDurableObject,
} from "cloudflare:test";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { markRemoved, openGeneration, recordPage } from "../src/core/platform";
import type { Env } from "../src/env";
import { type PlatformRatings, platformRatings } from "../src/platform-ratings";
import { platformRoute } from "../src/platform-routes";
import type { RatingCount } from "../src/team/coaching/rating-row";
import { teamModule } from "../src/team/module";
import { namespace } from "./helpers";
import { signedIn } from "./session";
import { expectLogs } from "./setup";
import { useTeamModule } from "./team-stub";

const operator = "100000000000000900";
const A = "100000000000000011";
const B = "100000000000000012";
const origin = "https://sharpen.example";
const directory = () => namespace().getByName("member-directory");
const at = (day: number, second = 0) =>
  Date.UTC(2026, 11, day, 20) / 1000 + second;

let counts: () => Promise<RatingCount[]>;
const testEnv = () =>
  ({
    ...env,
    HONE_RATINGS: { counts: () => counts() },
  }) as unknown as Env;

const seedServers = (ids: string[]) =>
  runInDurableObject(directory(), (_, state) => {
    const gen = openGeneration(state.storage, 1000);
    recordPage(
      state.storage,
      gen,
      ids.map((id) => ({ id, name: `Server ${id}`, icon: null })),
      1000,
    );
  });
const db = <T>(server: string, fn: (sql: SqlStorage) => T) =>
  runInDurableObject(namespace().getByName(server), (_, state) =>
    fn(state.storage.sql),
  );
const team = (server: string) =>
  db(server, (sql) => {
    sql.exec("INSERT OR IGNORE INTO teams(id,name) VALUES('t','Blues')");
  });

type Row = {
  id: string;
  at: number;
  comment?: string | null;
  person?: string;
  made?: string;
  role?: string;
  verdict?: string;
  reason?: string | null;
  kind?: string;
  fixture?: string | null;
};
const rate = (server: string, rows: Row[]) =>
  db(server, (sql) => {
    for (const row of rows)
      sql.exec(
        `INSERT INTO hone_ratings(id,team_id,person_id,kind,game,key,fixture,subject,verdict,reason,comment,said,role,maker,made,first,at)
          VALUES(?,'t',?,?,'',?,?,'{}',?,?,?,'what was shown',?,'rules',?,?,?)`,
        row.id,
        row.person ?? `person-${row.id}`,
        row.kind ?? "step",
        `key-${row.id}`,
        row.fixture ?? null,
        row.verdict ?? "up",
        row.reason ?? null,
        row.comment === undefined ? `words ${row.id}` : row.comment,
        row.role ?? "player",
        row.made ?? '{"choice":1}',
        row.at,
        row.at,
      );
  });

let cookie = "";
const call = async (query = "", environment = testEnv(), as = cookie) =>
  platformRoute(
    new Request(`${origin}/api/platform/ratings${query}`, {
      headers: as ? { Cookie: as } : {},
    }),
    environment,
    createExecutionContext(),
  );
const read = async (query = "", environment = testEnv()) => {
  const response = await call(query, environment);
  expect(response?.status).toBe(200);
  expect(response?.headers.get("Cache-Control")).toBe("private, no-store");
  return (await response!.json()) as PlatformRatings;
};

beforeAll(() => useTeamModule(teamModule));
beforeEach(async () => {
  counts = async () => [];
  cookie = (await signedIn({ id: operator, name: "Operator" })).cookie;
  await seedServers([A, B]);
  await team(A);
  await team(B);
});

describe("GET /api/platform/ratings", () => {
  it("is left to the ordinary routes for everyone but an operator", async () => {
    expect(await call("", testEnv(), "")).toBeNull();
    const other = await signedIn({ id: "100000000000000901", name: "Other" });
    expect(await call("", testEnv(), other.cookie)).toBeNull();
  });

  it("is empty with no ratings", async () => {
    expect(await read()).toEqual({
      counts: [],
      comments: [],
      next: null,
      missed: false,
    });
  });

  it("names a version by the day it was first rated, and shows no code, id or name", async () => {
    await rate(A, [
      { id: "aaa", at: at(20), made: '{"commit":"abc123"}', comment: null },
      {
        id: "bbb",
        at: at(27),
        made: '{"commit":"abc123"}',
        role: "coach",
        verdict: "down",
        reason: "notUseful",
        comment: "Too slow",
      },
    ]);
    await rate(B, [{ id: "ccc", at: at(27), comment: null }]);
    counts = async () => [
      {
        kind: "step",
        made: '{"commit":"abc123"}',
        up: 1,
        down: 1,
        reasons: { notUseful: 1 },
      },
      { kind: "step", made: '{"choice":1}', up: 1, down: 0, reasons: {} },
      { kind: "play", made: '{"old":1}', up: 4, down: 0, reasons: {} },
    ];
    const answer = await read();
    expect(answer.counts).toEqual([
      { kind: "step", since: "2026-12-27", up: 1, down: 0, reasons: {} },
      {
        kind: "step",
        since: "2026-12-20",
        up: 1,
        down: 1,
        reasons: { notUseful: 1 },
      },
      { kind: "play", since: null, up: 4, down: 0, reasons: {} },
    ]);
    expect(answer.comments).toEqual([
      {
        kind: "step",
        role: "coach",
        verdict: "down",
        reason: "notUseful",
        words: "Too slow",
        day: "2026-12-27",
        since: "2026-12-20",
      },
    ]);
    const text = JSON.stringify(answer);
    for (const secret of [
      "abc123",
      "bbb",
      "person-",
      "what was shown",
      "Blues",
      A,
      B,
    ])
      expect(text).not.toContain(secret);
  });

  it("numbers two versions of one day", async () => {
    await rate(A, [
      { id: "a", at: at(27), made: "1" },
      { id: "b", at: at(27, 60), made: "2" },
    ]);
    expect((await read()).comments.map((c) => [c.since, c.nth])).toEqual([
      ["2026-12-27", 2],
      ["2026-12-27", 1],
    ]);
  });

  it("gives 50 at a time, newest first, and neither doubles nor loses one while servers come and go", async () => {
    // Pairs share a second across the two servers, and one such pair straddles the page's end.
    const row = (n: number): Row => ({
      id: `rating-${String(n).padStart(3, "0")}`,
      at: at(1) + Math.floor((n + 1) / 2),
    });
    await rate(
      A,
      Array.from({ length: 60 }, (_, n) => row(2 * n)),
    );
    await rate(
      B,
      Array.from({ length: 60 }, (_, n) => row(2 * n + 1)),
    );
    const first = await read();
    expect(first.comments).toHaveLength(50);
    expect(first.next).toMatch(/^[\w-]+$/);
    expect(first.next).not.toContain("rating");
    const C = "100000000000000013";
    await seedServers([A, B, C]);
    await team(C);
    await rate(C, [
      { id: "new", at: at(30) },
      { id: "old", at: at(0) },
    ]);
    const second = await read(`?after=${first.next}`);
    const third = await read(`?after=${second.next}`);
    const words = [first, second, third].flatMap((page) =>
      page.comments.map((c) => c.words),
    );
    expect([second.comments.length, third.comments.length, third.next]).toEqual(
      [50, 21, null],
    );
    expect(new Set(words).size).toBe(121);
    expect(words).not.toContain("words new");
    await runInDurableObject(directory(), (_, state) =>
      markRemoved(state.storage, B, 2000),
    );
    const after = await read(`?after=${first.next}`);
    expect(after.comments.every((c) => !(Number(c.words.slice(-3)) % 2))).toBe(
      true,
    );
  });

  it("refuses a cursor it did not make", async () => {
    expect((await call("?after=nonsense"))?.status).toBe(400);
    expect((await call(`?after=${"A".repeat(60)}`))?.status).toBe(400);
  });

  it("keeps the comments when the store fails or is not bound", async () => {
    await rate(A, [{ id: "a", at: at(27) }]);
    counts = async () => {
      throw new Error("down");
    };
    const answer = await read();
    expect(answer.counts).toBeNull();
    expect(answer.comments).toHaveLength(1);
    expect(
      (await read("", { ...env, HONE_RATINGS: undefined } as unknown as Env))
        .counts,
    ).toBeNull();
  });

  it("does not wait for a slow store or server, and says one is missing", async () => {
    await rate(A, [{ id: "a", at: at(27) }]);
    counts = () => new Promise(() => {});
    const real = testEnv();
    const answer = await platformRatings(
      {
        ...real,
        WORKSHOPS: {
          getByName: (name: string) =>
            name === B
              ? { platformRatings: () => new Promise(() => {}) }
              : real.WORKSHOPS.getByName(name),
        },
      } as unknown as Env,
      null,
      100,
    );
    expect(answer.counts).toBeNull();
    expect(answer.comments.map((c) => c.words)).toEqual(["words a"]);
    expect(answer.missed).toBe(true);
  });

  it("keeps the other servers' comments when one fails", async () => {
    await rate(A, [{ id: "a", at: at(27) }]);
    await db(B, (sql) => {
      sql.exec("DROP TABLE hone_ratings");
    });
    expectLogs();
    const answer = await read();
    expect(answer.comments).toHaveLength(1);
    expect(answer.missed).toBe(true);
  });

  it("loses the comments of a person left out, and of a withdrawn film", async () => {
    await db(A, (sql) => {
      sql.exec("INSERT INTO people(id,name) VALUES('p','Skater')");
      sql.exec(
        `INSERT INTO hone_jobs(id,team_id,fixture,level,kind,owner,state,starts_at,request,quote,home_ref,away_ref,home_name,away_name,created,updated)
          VALUES('j','t','f','own','game','p','complete',0,'{}','{}','h','a','H','A',0,0)`,
      );
    });
    await rate(A, [
      { id: "left", at: at(27), person: "p" },
      { id: "film", at: at(27), kind: "play", fixture: "f" },
      { id: "stays", at: at(27) },
    ]);
    await db(A, (sql) => {
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES('p',1)");
      sql.exec("UPDATE hone_jobs SET state='withdrawn' WHERE id='j'");
    });
    expect((await read()).comments.map((c) => c.words)).toEqual([
      "words stays",
    ]);
  });
});
