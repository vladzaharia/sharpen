import {
  env as bindings,
  evictDurableObject,
  runInDurableObject,
} from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Core } from "../src/core/module";
import type { Env } from "../src/env";
import { keepAway } from "../src/people/removed";
import { lookAt } from "../src/person-removal/look";
import { removePerson } from "../src/person-removal/store";
import { forgetFilm } from "../src/team/coaching/forget";
import { withdraw } from "../src/team/coaching/jobs";
import type { RatingRow } from "../src/team/coaching/rating-row";
import {
  dropAllRatings,
  ratingsDay,
  ratingsWake,
  sendRatings,
} from "../src/team/coaching/ratings-send";
import { headKey, recordKey } from "../src/team/coaching/record/form";
import { archivePrefix } from "../src/team/coaching/replays";
import { runGameMerged } from "../src/team/league/game-merged";
import { teamModule } from "../src/team/module";
import madeUp from "./fixtures/record/made-up.json";
import { FIXED, NOT_ME } from "./fixtures/thumb-rows";
import { admin, guildId, userId, workshop } from "./helpers";
import {
  player,
  plays,
  press,
  seed as seedPlays,
} from "./hone-ratings-fixture";
import { outbound } from "./setup";
import { seedGame, seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  expect(outbound).not.toHaveBeenCalled();
});

const now = Date.UTC(2030, 0, 15, 20) / 1000;
const SECRET = "a comment nobody reads";

/** The learning store as the server sees it. `lose` stores and then loses the answer. */
function store() {
  const rows = new Map<string, RatingRow>();
  const puts: number[] = [];
  const state = { lose: false };
  const env = {
    HONE_RATINGS: {
      async put(_: string, sent: RatingRow[]) {
        puts.push(sent.length);
        for (const row of sent) rows.set(row.id, row);
        if (state.lose) throw new Error("Lost");
        return { kept: sent.map((row) => row.id) };
      },
      async drop(_: string, ids: string[]) {
        expect(ids.length).toBeLessThanOrEqual(200);
        for (const id of ids) rows.delete(id);
      },
    },
    HONE_SAVER: {
      getByName: () => ({
        filmOver: async (_: number, at: number) => ({ start: at - 100 }),
      }),
    },
    HONE_FILM: (bindings as Env).HONE_FILM,
  } as unknown as Pick<Env, "HONE_RATINGS" | "HONE_SAVER" | "HONE_FILM">;
  return { env, rows, puts, state };
}
type Store = ReturnType<typeof store>;

const db = <T>(fn: (sql: SqlStorage, storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, { storage }) =>
    storage.transactionSync(() => fn(storage.sql, storage)),
  );
const send = (to: Store, put = true, at = now) =>
  runInDurableObject(workshop(), (_, { storage }) =>
    sendRatings(storage, to.env, guildId, { put, now: at }),
  );

function rating(
  sql: SqlStorage,
  id: string,
  patch: {
    person?: string;
    kind?: string;
    subject?: object;
    number?: number | null;
    at?: number;
    films?: string[];
  } = {},
) {
  const kind = patch.kind ?? "play";
  const number = patch.number === undefined ? 85 : patch.number;
  sql.exec(
    `INSERT INTO hone_ratings(id,team_id,person_id,kind,game,key,fixture,second,number,subject,verdict,reason,comment,said,role,maker,made,films,first,at)
      VALUES(?1,'t',?2,?3,'first',?1,CASE WHEN ?3='play' THEN 'film-first' END,40,?4,?5,'down','notUseful',?6,'Said words','player','tracking','{"v":1}',?7,?8,?8)`,
    id,
    patch.person ?? "t-a",
    kind,
    number,
    JSON.stringify(
      patch.subject ?? {
        ...{ kind, game: "first", fixture: "film-first", at: 40 },
        ...{ metric: "press2", side: "us", about: "me", number },
        observed: true,
      },
    ),
    SECRET,
    JSON.stringify(patch.films ?? []),
    patch.at ?? now - 7200,
  );
}

const seed = () =>
  db((sql) => {
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO team_hone(team_id,plus_enabled,plus_granted) VALUES('t',1,1)",
    );
    seedGame(sql, "t", "first", 2, {});
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active)
        VALUES('first','t','first','film-first','own','game','captain','complete',?1,?1,?2,'t','w','Our team','Wolves','home',?3,'{}',1)`,
      now,
      now - 172800,
      JSON.stringify({
        recording: { venue: "Kraken Community Iceplex", surface: "Rink 1" },
      }),
    );
  });

const count = (sql: SqlStorage, query: string) =>
  sql.exec<{ n: number }>(`SELECT COUNT(*) n FROM ${query}`).one().n;

describe("What leaves for the learning store", () => {
  it("has no name, person, team, comment, shown words or exact time, and no role beside a number", async () => {
    await seed();
    const to = store();
    await db((sql) => {
      rating(sql, "numbered");
      rating(sql, "plain", { number: null });
      rating(sql, "step", {
        ...{ kind: "step", number: null },
        subject: { kind: "step", step: "s1", drill: "d1" },
      });
      rating(sql, "young", { at: now - 60 });
    });
    await send(to);
    const rows = [...to.rows.values()];
    expect(rows).toHaveLength(3);
    const text = JSON.stringify(rows);
    for (const secret of [SECRET, "Said words", "t-a", '"t"', String(now)])
      expect(text).not.toContain(secret);
    const film = { sheet: 1, at: 100, side: "us", observed: true };
    expect(rows[0]).toEqual({
      ...{ id: expect.any(String), kind: "play", verdict: "down" },
      ...{ reason: "notUseful", topic: "press2", maker: "tracking" },
      ...{ made: '{"v":1}', month: "2030-01" },
      film: { ...film, start: now - 172800 - 60, number: 85 },
    });
    expect(rows[1]).toMatchObject({ role: "skater" });
    expect(rows[1]?.film).not.toHaveProperty("number");
    expect(rows[2]).toMatchObject({ step: "s1", drill: "d1", role: "skater" });
    expect(rows[2]).not.toHaveProperty("film");
  });

  it("sends a row once, again only when it changed, and drops what it replaced", async () => {
    await seed();
    const to = store();
    await db((sql) => rating(sql, "one"));
    await send(to);
    await send(to);
    expect(to.puts).toEqual([1]);
    const [first] = to.rows.keys();
    await db((sql) =>
      sql.exec("UPDATE hone_ratings SET verdict='up',reason=NULL"),
    );
    await send(to);
    expect([...to.rows.values()].map((row) => row.verdict)).toEqual(["up"]);
    expect(to.rows.has(first!)).toBe(false);
    // Replaced without a delete.
    await db((sql) =>
      sql.exec(`INSERT OR REPLACE INTO hone_ratings
        SELECT id,team_id,person_id,kind,game,key,fixture,second,number,subject,'down',NULL,comment,said,role,maker,made,films,first,at,NULL,NULL,NULL
        FROM hone_ratings`),
    );
    await send(to);
    expect([...to.rows.values()].map((row) => row.verdict)).toEqual(["down"]);
  });

  it("sends the same rows again after a lost answer and a restart, never twice", async () => {
    await seed();
    const to = store();
    await db((sql) => rating(sql, "one"));
    // The eviction below waits for every time limit still running on a store call.
    vi.spyOn(AbortSignal, "timeout").mockImplementation(
      () => new AbortController().signal,
    );
    to.state.lose = true;
    await expect(send(to)).rejects.toThrow("Lost");
    const ids = [...to.rows.keys()];
    await evictDurableObject(workshop());
    to.state.lose = false;
    await send(to);
    expect([...to.rows.keys()]).toEqual(ids);
    await db((sql) =>
      expect(count(sql, "hone_ratings WHERE sent_at IS NULL")).toBe(0),
    );
  });

  it("takes back a row that was removed while its answer was lost", async () => {
    await seed();
    const to = store();
    await db((sql) => rating(sql, "one"));
    to.state.lose = true;
    await expect(send(to)).rejects.toThrow("Lost");
    await db((sql) => sql.exec("DELETE FROM hone_ratings"));
    await send(to, false);
    expect(to.rows.size).toBe(0);
  });

  it("takes back a row that arrives after it was dropped", async () => {
    await seed();
    const to = store();
    const late: [string, RatingRow][] = [];
    const { put } = to.env.HONE_RATINGS!;
    // The call times out here while the row is still on its way.
    to.env.HONE_RATINGS!.put = async (_, rows) => {
      for (const row of rows) late.push([row.id, row]);
      throw new Error("Timed out");
    };
    await db((sql) => rating(sql, "one"));
    await expect(send(to)).rejects.toThrow("Timed out");
    to.env.HONE_RATINGS!.put = put;
    await db((sql) => sql.exec("DELETE FROM hone_ratings"));
    await send(to);
    for (const [id, row] of late) to.rows.set(id, row);
    // Not before a day has passed.
    await send(to, true, now + 86_399);
    expect(to.rows.size).toBe(1);
    await send(to, true, now + 86_400);
    expect(to.rows.size).toBe(0);
    await db((sql) => expect(count(sql, "hone_ratings_gone")).toBe(0));
  });

  it("sends 201 rows in two calls, and takes them back the same way", async () => {
    await seed();
    const to = store();
    await db((sql) => {
      for (let i = 0; i < 201; i++) rating(sql, `r${i}`);
    });
    await send(to);
    expect(to.puts).toEqual([200, 1]);
    await db((sql) => sql.exec("DELETE FROM hone_ratings"));
    await send(to, false);
    expect(to.rows.size).toBe(0);
  });

  const actor = {
    ...{ guildId, teamId: "t", userId, now, personId: "t-c" },
    ...{ staff: true, manager: true, timeZone: "UTC" },
  } as unknown as Parameters<typeof withdraw>[1];
  const removals: [string, (sql: SqlStorage) => void][] = [
    ["a withdrawn film", (sql) => void withdraw(sql, actor, "first")],
    ["a deleted job", (sql) => void sql.exec("DELETE FROM hone_jobs")],
    ["a forgotten sweater", (sql) => void forgetFilm(sql, "t-a", now)],
    [
      "a left-out player",
      (sql) =>
        void sql.exec(
          "INSERT INTO lineup_excluded(person_id,at) VALUES('t-a',?)",
          now,
        ),
    ],
  ];
  it.each(removals)("reaches the store after %s", async (_, remove) => {
    await seed();
    const to = store();
    await db((sql) => rating(sql, "one"));
    await send(to);
    expect(to.rows.size).toBe(1);
    await db(remove);
    await send(to);
    expect(to.rows.size).toBe(0);
    await send(to, true, now + 86_400);
    await db((sql) => expect(count(sql, "hone_ratings_gone")).toBe(0));
  });

  it("reaches the store after a deleted team", async () => {
    await seed();
    const to = store();
    await db((sql) => {
      sql.exec("INSERT INTO teams(id,name) VALUES('gone','Gone')");
      rating(sql, "one");
      sql.exec("UPDATE hone_ratings SET team_id='gone'");
    });
    await send(to);
    expect(to.rows.size).toBe(1);
    await db((sql) => sql.exec("DELETE FROM teams WHERE id='gone'"));
    await send(to);
    expect(to.rows.size).toBe(0);
  });

  it("reaches the store after a removed person", async () => {
    await seed();
    const to = store();
    await db((sql) => rating(sql, "one"));
    await send(to);
    // As a server's own steps leave it: the proof reads every table.
    await db((sql) => sql.exec("DELETE FROM _migrations"));
    await db((_, storage) => {
      const roles = {
        ...{ captainRoleId: "role-c", alternateRoleId: "role-a" },
        administratorRoleIds: [admin.id],
      };
      const look = lookAt(storage, "t-a", { now, roles });
      if (!look) throw new Error("Nobody");
      removePerson({ storage } as Core, "t-a", {
        ...{ operatorId: "operator", now, roles, keepAway },
        shown: { name: look.name, counts: look.counts, film: true },
      });
    });
    await send(to);
    expect(to.rows.size).toBe(0);
  });

  it("takes back the older of two rows when games are joined, and a restored one is sent anew", async () => {
    await seed();
    const to = store();
    await db((sql) => {
      seedGame(sql, "t", "second", 3, {});
      rating(sql, "older", { at: now - 9000 });
      rating(sql, "newer");
      sql.exec("UPDATE hone_ratings SET key='k'WHERE id='older'");
      sql.exec(
        "UPDATE hone_ratings SET key='k',game='second' WHERE id='newer'",
      );
    });
    await send(to);
    await db((sql) => runGameMerged(sql, "first", "second", now));
    await send(to);
    expect(to.rows.size).toBe(1);
    // A snapshot of a sent row that is put back, as when two accounts are parted.
    await db((sql) => {
      const [row] = sql
        .exec<Record<string, string | number | null>>(
          "SELECT * FROM hone_ratings",
        )
        .toArray();
      sql.exec("DELETE FROM hone_ratings");
      sql.exec(
        `INSERT OR IGNORE INTO hone_ratings(${Object.keys(row!).join(",")}) VALUES(${Object.keys(
          row!,
        )
          .map(() => "?")
          .join(",")})`,
        ...Object.values(row!),
      );
      expect(count(sql, "hone_ratings WHERE sent_id IS NOT NULL")).toBe(0);
    });
    await send(to);
    expect(to.rows.size).toBe(1);
  });

  it("takes back everything of a deleted server", async () => {
    await seed();
    const to = store();
    await db((sql) => rating(sql, "one"));
    await send(to);
    await runInDurableObject(workshop(), (_, { storage }) =>
      dropAllRatings(storage, to.env, guildId),
    );
    expect(to.rows.size).toBe(0);
  });

  it("does nothing and fails nowhere without the store", async () => {
    await seed();
    await db((sql) => rating(sql, "one"));
    await runInDurableObject(workshop(), async (instance, { storage }) => {
      const env = {} as Env;
      await sendRatings(storage, env, guildId, { put: true, now });
      await dropAllRatings(storage, env, guildId);
      await instance.alarm();
      expect(count(storage.sql, "hone_ratings WHERE sent_id IS NULL")).toBe(1);
    });
  });

  it("runs once a day, and from a halted server only takes back", async () => {
    await seed();
    const to = store();
    await db((sql) => rating(sql, "one", { at: 1 }));
    await runInDurableObject(workshop(), async (_, { storage }) => {
      const day = (halted: boolean) =>
        ratingsDay(storage, to.env, guildId, { halted });
      await day(true);
      expect(to.puts).toEqual([]);
      await day(false);
      expect(to.puts).toEqual([1]);
      const [next] = ratingsWake(storage, to.env, Date.now());
      expect(next).toBeGreaterThan(Date.now() + 23 * 3_600_000);
      storage.sql.exec("UPDATE hone_ratings SET verdict='up',reason=NULL");
      await day(false);
      expect(to.puts).toEqual([1]);
    });
  });
});

describe("What the server knows goes along", () => {
  /** The drawn record: path 1 is ours, read as 9 from 6.0 to 20.0. t-a wears 9 and t-c 22. */
  async function filmed(made = "") {
    await seed();
    const prefix = archivePrefix(guildId, "t", "first", true) + made;
    const film = (bindings as Env).HONE_FILM;
    await film.put(headKey(prefix), JSON.stringify(madeUp.head));
    const { make, files } = madeUp.head.parts.paths;
    await film.put(
      recordKey(prefix, "paths", make, 0, files),
      Uint8Array.from(atob(madeUp.files.paths["0"]), (c) => c.charCodeAt(0)),
    );
    await db((sql) => {
      sql.exec(`INSERT OR REPLACE INTO hone_studies(team_id,source,due,home_color,away_color)
        VALUES('t','game-first',0,1,6)`);
      sql.exec(`INSERT INTO hone_numbers(job,number,person_id,goalie)
        VALUES('first',9,'t-a',0),('first',22,'t-c',0)`);
      sql.exec(
        `INSERT INTO hone_path_films(team_id,film,job,parts) VALUES('t','game-first','first','[[1,1,60,200]]')`,
      );
      sql.exec(
        `INSERT INTO hone_paths(team_id,film,path,number,color,reads,sure,first,last)
          VALUES('t','game-first',1,9,1,31,94,60,200)`,
      );
    });
  }
  const fix = (number: number | null) => (sql: SqlStorage) =>
    void sql.exec(
      `INSERT INTO hone_number_fixes(team_id,film,path,first,moment,number,by,at)
        VALUES('t','game-first',1,60,100,?,'captain',?)`,
      number,
      now,
    );
  const tap = (person: string, answer: "me" | "not") => (sql: SqlStorage) =>
    void sql.exec(
      `INSERT INTO hone_taps(team_id,film,person_id,path,first,answer,at)
        VALUES('t','game-first',?,1,60,?,?)`,
      person,
      answer,
      now,
    );
  /** A "Not me" on a play that was shown with this number. */
  const shown = (number: number) => (sql: SqlStorage) => {
    rating(sql, "one", {
      number,
      subject: {
        ...{ kind: "play", game: "first", fixture: "film-first", at: 10 },
        ...{ metric: "press2", side: "us", about: "me", number },
        observed: true,
      },
    });
    sql.exec("UPDATE hone_ratings SET reason='notMe'");
  };
  /** A second path on the ice then that read 9. */
  const alsoRead = (sql: SqlStorage) =>
    void sql.exec(
      `INSERT INTO hone_paths(team_id,film,path,number,color,reads,sure,first,last)
        VALUES('t','game-first',2,9,1,31,94,0,200)`,
    );
  const only = (to: Store) => {
    const rows = [...to.rows.values()];
    expect(rows).toHaveLength(1);
    return rows[0]!;
  };

  const cases: [string, number, (sql: SqlStorage) => void, string?][] = [
    ["nothing", 9, () => {}],
    ["a fix that agrees", 22, fix(22), "right"],
    ["a fix that contradicts", 9, fix(22), "wrong"],
    ["a fix that can't tell", 9, fix(null)],
    ['"Me" by the wearer', 9, tap("t-a", "me"), "right"],
    ['"Me" by somebody else', 9, tap("t-c", "me")],
    ['the person\'s own "Not me"', 9, tap("t-a", "not")],
    [
      '"Me" by the wearer on another shift, their number misread here',
      9,
      (sql) => {
        sql.exec(
          "UPDATE hone_path_films SET parts='[[1,1,60,200],[2,2,0,200]]'",
        );
        sql.exec(
          `INSERT INTO hone_taps(team_id,film,person_id,path,first,answer,at)
            VALUES('t','game-first','t-a',2,0,'me',?)`,
          now,
        );
      },
    ],
    [
      '"Me" by two on one shift',
      9,
      (sql) => {
        tap("t-a", "me")(sql);
        tap("t-c", "me")(sql);
      },
    ],
    [
      "a fix on a shift two claim",
      9,
      (sql) => {
        fix(22)(sql);
        tap("t-a", "me")(sql);
        tap("t-c", "me")(sql);
      },
    ],
    [
      "one of two paths with the number fixed",
      9,
      (sql) => {
        alsoRead(sql);
        fix(22)(sql);
      },
    ],
    [
      '"Me" where two paths read the number',
      9,
      (sql) => {
        alsoRead(sql);
        tap("t-a", "me")(sql);
      },
    ],
  ];
  it.each(cases)("from %s", async (_, number, say, known) => {
    await filmed();
    const to = store();
    await db((sql) => {
      shown(number)(sql);
      say(sql);
    });
    await send(to);
    const row = only(to);
    expect(row.film).toMatchObject({ number });
    expect(row.film?.known).toBe(known);
    expect(row).not.toHaveProperty("role");
  });

  it.each(["notUseful", "didntHappen"])(
    "says nothing of the number on %s",
    async (reason) => {
      await filmed();
      const to = store();
      await db((sql) => {
        shown(9)(sql);
        sql.exec("UPDATE hone_ratings SET reason=?", reason);
        fix(22)(sql);
      });
      await send(to);
      expect(only(to).film).not.toHaveProperty("known");
    },
  );

  describe("of a film that was read a second time", () => {
    const made = "2".repeat(12);
    const first = () => archivePrefix(guildId, "t", "first", true);
    /** The film's first reading, in which nobody is on the ice then. */
    async function before() {
      const { parts } = madeUp.head;
      const { make, files } = parts.paths;
      const film = (bindings as Env).HONE_FILM;
      await film.put(headKey(first()), JSON.stringify(madeUp.head));
      await film.put(
        recordKey(first(), "paths", make, 0, files),
        await new Response(
          new Blob(["[]"]).stream().pipeThrough(new CompressionStream("gzip")),
        ).arrayBuffer(),
      );
    }
    const stand = (sql: SqlStorage) =>
      void sql.exec("UPDATE hone_path_films SET made=?", made);

    it.each([
      ["while the first one is still there", before],
      ["when the first one is gone", async () => {}],
    ])("asks the reading that stands, %s", async (_, old) => {
      await filmed(`${made}/`);
      await old();
      const to = store();
      await db((sql) => {
        stand(sql);
        shown(9)(sql);
        fix(22)(sql);
      });
      await send(to);
      expect(only(to).film?.known).toBe("wrong");
    });

    it("asks again when the other one came to stand meanwhile", async () => {
      await filmed(`${made}/`);
      await before();
      const to = store();
      await db((sql) => {
        shown(9)(sql);
        fix(22)(sql);
      });
      await runInDurableObject(workshop(), async (_, { storage }) => {
        const film = to.env.HONE_FILM as R2Bucket;
        const HONE_FILM = {
          get: async (key: string) => {
            const file = await film.get(key);
            stand(storage.sql);
            return file;
          },
        } as unknown as R2Bucket;
        await sendRatings(storage, { ...to.env, HONE_FILM }, guildId, {
          ...{ put: true, now },
        });
      });
      expect(only(to).film?.known).toBe("wrong");
    });
  });

  it("sends a row again when a fix comes, and again without it when it is taken back", async () => {
    await filmed();
    const to = store();
    await db(shown(9));
    await send(to);
    const { id } = only(to);
    await db(fix(22));
    await send(to);
    expect(only(to)).toMatchObject({ id, film: { known: "wrong" } });
    await send(to);
    await db((sql) => sql.exec("DELETE FROM hone_number_fixes"));
    await send(to);
    expect(only(to).id).toBe(id);
    expect(only(to).film).not.toHaveProperty("known");
    await send(to);
    expect(to.puts).toEqual([1, 1, 1]);
  });
});

it("takes a thumb from the press to what the store is given, and takes it back", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: (player.now + 7200) * 1000 });
  const to = store();
  const start = player.now - 2 * 86_400 - 60;
  to.env.HONE_SAVER = {
    getByName: () => ({ filmOver: async () => ({ start }) }),
  } as unknown as Env["HONE_SAVER"];
  const dailyRun = () =>
    runInDurableObject(workshop(), (_, { storage }) =>
      ratingsDay(storage, to.env as Env, guildId, { halted: false }),
    );
  const nextDay = () => vi.setSystemTime(Date.now() + 25 * 3_600_000);
  const sent = (more: typeof NOT_ME) => ({
    ...more,
    id: expect.any(String),
    film: { ...more.film, start },
  });

  // Our sweater 85, t-a's, on the ice at second 10 of the film's job, where the drawn record has its path 1.
  const prefix = archivePrefix(guildId, "t", "game", true);
  const bucket = (bindings as Env).HONE_FILM;
  await bucket.put(headKey(prefix), JSON.stringify(madeUp.head));
  const { make, files } = madeUp.head.parts.paths;
  await bucket.put(
    recordKey(prefix, "paths", make, 0, files),
    Uint8Array.from(atob(madeUp.files.paths["0"]), (c) => c.charCodeAt(0)),
  );
  const [first, moment, last] = [60, 100, 200];
  await db((sql) => {
    seedPlays(sql, [[10, "press2", false, 85]]);
    sql.exec(
      "UPDATE hone_jobs SET request=?",
      JSON.stringify({
        recording: { venue: "Kraken Community Iceplex", surface: "Rink 1" },
      }),
    );
    sql.exec(`INSERT OR REPLACE INTO hone_studies(team_id,source,due,home_color,away_color)
      VALUES('t','game-game',0,1,6)`);
    sql.exec(
      `INSERT INTO hone_path_films(team_id,film,job,parts) VALUES('t','game-game','game',?)`,
      JSON.stringify([[1, 1, first, last]]),
    );
    sql.exec(
      `INSERT INTO hone_paths(team_id,film,path,number,color,reads,sure,first,last)
        VALUES('t','game-game',1,85,1,31,94,?,?)`,
      first,
      last,
    );
    const [key] = plays(sql, player);
    expect(
      press(sql, player, key!, { verdict: "down", reason: "notMe" }),
    ).toMatchObject({ rating: { verdict: "down" } });
  });
  await dailyRun();
  expect([...to.rows.values()]).toEqual([sent(NOT_ME)]);

  await db(
    (sql) =>
      void sql.exec(
        `INSERT INTO hone_number_fixes(team_id,film,path,first,moment,number,by,at)
          VALUES('t','game-game',1,?,?,71,'captain',?)`,
        first,
        moment,
        player.now,
      ),
  );
  nextDay();
  await dailyRun();
  expect([...to.rows.values()]).toEqual([sent(FIXED)]);

  await db((sql) => {
    const [key] = plays(sql, player);
    expect(press(sql, player, key!, { verdict: null })).toEqual({
      rating: null,
    });
  });
  nextDay();
  await dailyRun();
  expect(to.rows.size).toBe(0);
});
