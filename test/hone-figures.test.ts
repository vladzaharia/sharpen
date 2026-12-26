import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { Env } from "../src/env";
import { forgetFilm } from "../src/team/coaching/forget";
import { markForgotten } from "../src/team/coaching/forgotten";
import { figures, filmFigures } from "../src/team/coaching/record/figures";
import {
  type Head,
  headKey,
  type PartName,
  type PathRow,
  recordKey,
  type Shift,
  type Tally,
  unpackPart,
} from "../src/team/coaching/record/form";
import { writeNumbers } from "../src/team/coaching/record/numbers";
import list from "../src/team/coaching/record/stats.json";
import * as store from "../src/team/coaching/record/store";
import { storeTally } from "../src/team/coaching/record/store";
import { archivePrefix } from "../src/team/coaching/replays";
import madeUp from "./fixtures/record/made-up.json";
import { guildId, workshop } from "./helpers";

// The drawn film: path 1 is 9 until 20.0 and 17 from 50.0 in one shift (1), 10 is shift 2, 22 is shift 8. Shifts 3 and
// 4 are the other team's. Shift 0 is our team.
const head = madeUp.head as unknown as Head;
const drawnRows = madeUp.numbers as unknown as Parameters<
  typeof writeNumbers
>[3];
// Without the second reading of 10 at one moment, which closes their shift as worn by two.
const read = drawnRows.filter((r) => r[0] !== 10);
type Rows = typeof read;
const files = madeUp.files as unknown as Record<
  PartName,
  Record<string, string>
>;
const raw = (gz: string) =>
  Uint8Array.from(atob(gz), (c) => c.charCodeAt(0)).buffer;
const pack = (value: unknown) =>
  new Response(
    new Blob([JSON.stringify(value)])
      .stream()
      .pipeThrough(new CompressionStream("gzip")),
  ).arrayBuffer();
const bucket = () => (env as Env).HONE_FILM;
const db = <T>(fn: (sql: SqlStorage) => T) =>
  runInDurableObject(workshop(), (_, state) => fn(state.storage.sql));

const jobOf = (i: number) =>
  `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const gameOf = (i: number) => `game-${jobOf(i)}`;

const keys = list.sums.map((s) => s.key);
/** What is in the tally says which shift it was: `top` is a hundred times its id, shift 0 is 500. */
const tally = (more = 0): Tally => ({
  list: list.version,
  keys,
  rows: [0, 1, 2, 3, 5, 8].flatMap((shift) =>
    keys.flatMap((_, key) =>
      [1, 3].map((period): Tally["rows"][number] => [
        ...([shift, period, key] as [number, number, number]),
        shift ? shift * 100 + more : 500,
        2000,
      ]),
    ),
  ),
  bins: [0, 2, 8].flatMap((shift) =>
    keys.map((_, key): Tally["bins"][number] => [
      ...([shift, 1, key] as [number, number, number]),
      Array.from({ length: 16 }, (_, i) =>
        i === 4 ? 40 : i === 5 ? 2 * more : 0,
      ),
    ]),
  ),
});

/** One game with its record; we wear `color`, side a. p wears `p`, q wears `q`. */
async function addGame(
  i: number,
  {
    rows = read,
    sums = tally() as Tally | null,
    color = 1,
    p = 22,
    q = 10,
  } = {},
) {
  const job = jobOf(i);
  const prefix = archivePrefix(guildId, "t", job, true);
  const now = Math.floor(Date.now() / 1000) - 7200 - i * 86_400;
  await db((sql) => {
    sql.exec(
      `INSERT INTO games(id,team_id,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
        VALUES (?2,'t',?1,?1+3600,'America/Los_Angeles','2030-01-01','02:00','Red','manual','final',?1,?1)`,
      now,
      `g${i}`,
    );
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
        VALUES (?1,'t',?3,?3,'own','game','p','complete',?2,?2,?2,?2+3600,'t',json_array('name','red'),'Blue','Red','home','{}','{}',1,?4)`,
      job,
      now,
      `g${i}`,
      JSON.stringify({ complete: false, replay: { parts: 3, mapped: true } }),
    );
    sql.exec(
      "UPDATE hone_studies SET home_color=?,away_color=? WHERE source=?",
      color,
      7 - color,
      gameOf(i),
    );
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES (?1,?2,'p',0),(?1,?3,'q',0)",
      job,
      p,
      q,
    );
  });
  const parts = sums
    ? {
        ...head.parts,
        tally: {
          make: "0123456789ab",
          of: { code: "made-up-1" },
          from: {
            shifts: head.parts.shifts?.make,
            paths: head.parts.paths?.make,
          },
          files: 1,
        },
      }
    : head.parts;
  // Side a is the one in our color.
  const sides = { a: color, b: 7 - color };
  await bucket().put(
    headKey(prefix),
    JSON.stringify({ ...head, sides, parts }),
  );
  const put = (name: PartName, data: ArrayBuffer, n = 0) => {
    const { make, files: many } = parts[name] ?? { make: "", files: 0 };
    return bucket().put(recordKey(prefix, name, make, n, many), data, {
      customMetadata: name === "tally" ? { side: "a" } : undefined,
    });
  };
  for (const [name, some] of Object.entries(files))
    for (const [n, gz] of Object.entries(some))
      if (name !== "tally") await put(name as PartName, raw(gz), Number(n));
  if (sums) await put("tally", await pack(sums));
  const part = <T>(name: PartName) =>
    unpackPart(name, raw(files[name][0] ?? ""), head) as Promise<T>;
  const drawn = {
    paths: await part<PathRow[]>("paths"),
    shifts: await part<Shift[]>("shifts"),
  };
  const worn = rows.map(([path, number, c, ...rest]) => [
    ...[path, number === 22 ? p : number === 10 ? q : number],
    ...[c === 1 || c === 6 ? (color === 1 ? c : 7 - c) : c, ...rest],
  ]) as unknown as Rows;
  await db((sql) =>
    expect(writeNumbers(sql, "t", gameOf(i), worn, drawn)).toBe(true),
  );
  return gameOf(i);
}

async function setup(game: Parameters<typeof addGame>[1] = {}) {
  await workshop().bootstrap(guildId);
  await db((sql) => {
    sql.exec("INSERT INTO teams(id,name) VALUES ('t','Blue')");
    sql.exec("INSERT INTO people(id,name) VALUES ('p','Skater'),('q','Other')");
    sql.exec(
      "INSERT INTO team_roles(team_id,role_id,confirmed_by,confirmed_at) VALUES ('t','r','test',0)",
    );
    sql.exec(
      `INSERT INTO profiles(discord_id,person_id,roles) VALUES ('1','p','["r"]'),('2','q','["r"]')`,
    );
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1)",
    );
  });
  return addGame(1, game);
}

type Of = Parameters<typeof figures>[3];
const viewer = (staff: boolean) => ({
  ...{ teamId: "t", guildId, now: Math.floor(Date.now() / 1000) },
  ...{ admin: false, review: false, staff, personId: "p" },
});
/** p's own page, or with `staff` a Captain's. */
const season = (of: Of = {}, { staff = false, from = bucket() } = {}) =>
  runInDurableObject(workshop(), (_, state) =>
    figures(state.storage.sql, from, () => viewer(staff), of),
  );
const captain = (person?: string, of: Of = {}) =>
  season({ person, ...of }, { staff: true });
type Answer = Awaited<ReturnType<typeof season>>;
const row = (got: Answer, id: string) => got.figures.find((f) => f.id === id);
/** Two films of p as 22 and q as 10. */
async function twice(game: Parameters<typeof addGame>[1] = {}) {
  await setup(game);
  await addGame(2, game);
}
/** A third person of the team. */
const third = (sql: SqlStorage, id = "r", discord = "3") => {
  sql.exec("INSERT INTO people(id,name) VALUES (?1,?1)", id);
  sql.exec(
    `INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,?,'["r"]')`,
    discord,
    id,
  );
};
const leave = (sql: SqlStorage, who: string) =>
  sql.exec("UPDATE profiles SET roles='[]' WHERE person_id=?", who);
/** Every read of the bucket is told of first. */
const watched = (before: (key: string) => unknown) =>
  ({
    get: async (key: string) => {
      await before(key);
      return bucket().get(key);
    },
  }) as unknown as R2Bucket;

async function writeShifts(i: number, shifts: unknown[]) {
  const prefix = archivePrefix(guildId, "t", jobOf(i), true);
  const { make, files: many } = head.parts.shifts ?? { make: "", files: 0 };
  await bucket().put(
    recordKey(prefix, "shifts", make, 0, many),
    await pack(shifts),
  );
}
const shiftOf = (id: number, path: number, on: number, off: number) => ({
  ...{ id, side: "a", kind: "skater", on, off },
  ...{ parts: [[path, on, off]], sure: [[95, off - on + 1]], fill: [] },
});
/** Shifts of 22 alone, each 0.2 s after the one before, in place of the drawn ones. */
const resting = (i: number) =>
  writeShifts(
    i,
    [0, 1, 2, 3, 4, 5].map((k) => shiftOf(21 + k, 9, 300 + k * 5, 303 + k * 5)),
  );

describe("Who is told a season's figures", () => {
  it("tells a player their own, the same bytes whoever they ask for", async () => {
    await twice();
    const own = await season();
    expect(own).toMatchObject({ about: "player", games: 2 });
    expect(row(own, "shifts")?.value).toBe(3200);
    expect(row(own, "together")).toMatchObject({ with: 10, mate: "Other" });
    for (const person of ["q", "nobody", ""])
      expect(JSON.stringify(await season({ person }))).toBe(
        JSON.stringify(own),
      );
  });

  it("tells a Captain a present member's, else the very bytes of the team's", async () => {
    await twice();
    expect(row(await captain("q"), "shifts")?.value).toBe(800);
    const team = await captain();
    expect(team).toMatchObject({ about: "team", games: 2 });
    expect(row(team, "ready")).toBeDefined();
    await db((sql) => {
      third(sql);
      leave(sql, "r");
    });
    for (const person of ["nobody", "r", "%00'", "p,q"])
      expect(JSON.stringify(await captain(person))).toBe(JSON.stringify(team));
  });

  it("takes both colors and a changed number for one player", async () => {
    await setup();
    await addGame(2, { color: 6, p: 41 });
    const own = await season();
    expect(own).toMatchObject({ games: 2 });
    expect(row(own, "shifts")?.value).toBe(3200);
    // Shown under the number worn in the newest film.
    expect(row(await captain("q"), "together")).toMatchObject({
      ...{ with: 22, mate: "Skater" },
    });
  });

  it("gives nobody a number two people wore, also when one of them has left", async () => {
    await twice();
    await db((sql) => {
      third(sql);
      sql.exec(
        "INSERT INTO hone_numbers(job,number,color,person_id,goalie) VALUES (?,22,1,'r',0)",
        jobOf(2),
      );
    });
    const none = { games: 1, figures: [] };
    expect(await captain("p")).toMatchObject(none);
    await db((sql) => leave(sql, "r"));
    expect(await captain("p")).toMatchObject(none);
  });

  it.each([
    [
      "left out",
      (sql: SqlStorage) =>
        sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('q',1)"),
    ],
    ["forgotten", (sql: SqlStorage) => forgetFilm(sql, "q", 1)],
    ["gone from the team", (sql: SqlStorage) => leave(sql, "q")],
    [
      "merged into another",
      (sql: SqlStorage) => {
        third(sql);
        sql.exec("UPDATE people SET merged_into='r' WHERE id='q'");
      },
    ],
  ])(
    "has no time together for either of two when one is %s",
    async (_, close) => {
      await twice();
      expect(row(await season(), "together")).toBeDefined();
      await db(close);
      const own = await season();
      expect(row(own, "together")).toBeUndefined();
      expect(row(own, "shifts")?.value).toBe(3200);
      const theirs = await captain("q");
      expect(row(theirs, "together")).toBeUndefined();
      expect(theirs.figures.filter((f) => f.value !== null && f.with)).toEqual(
        [],
      );
    },
  );

  it("has no time together with one who leaves while the films are read", async () => {
    await twice();
    for (const i of [3, 4, 5, 6]) await addGame(i);
    let done = false;
    const from = watched(async (key) => {
      if (done || !key.includes(jobOf(5))) return;
      done = true;
      await db((sql) => leave(sql, "q"));
    });
    const own = await season({}, { from });
    expect(own.games).toBeGreaterThan(1);
    expect(row(own, "together")).toBeUndefined();
  });

  it("counts no film closed to the player, and says only the number that count", async () => {
    await twice();
    await addGame(3);
    await db((sql) =>
      markForgotten(
        sql,
        { team_id: "t", film: gameOf(3), number: 22, color: 1 },
        0,
      ),
    );
    await addGame(4, { sums: null });
    await addGame(5, { sums: { ...tally(), list: list.version + 1 } });
    const own = await season();
    expect(own).toMatchObject({ games: 2 });
    expect(Object.keys(own).sort()).toEqual(["about", "figures", "games"]);
    expect(row(own, "shifts")?.value).toBe(3200);
    expect(await captain()).toMatchObject({ games: 3 });
  });

  it("has no figures from one film, and none with Hone+ off", async () => {
    await setup();
    expect(await season()).toEqual({ about: "player", games: 1, figures: [] });
    expect(await captain()).toEqual({ about: "team", games: 1, figures: [] });
    await addGame(2);
    await db((sql) => sql.exec("UPDATE team_hone SET plus_enabled=0"));
    expect(await season()).toEqual({ about: "player", games: 0, figures: [] });
    expect(await captain()).toEqual({ about: "team", games: 0, figures: [] });
  });

  it("reads only games against another team", async () => {
    await twice();
    await addGame(3);
    await db((sql) => {
      // A film's kind is its game's.
      sql.exec("UPDATE games SET kind='scrimmage' WHERE id='g3'");
      sql.exec("UPDATE hone_jobs SET kind='scrimmage' WHERE id=?", jobOf(3));
      // A changed kind asks for the colors again.
      sql.exec(
        "UPDATE hone_studies SET home_color=1,away_color=6 WHERE source=?",
        gameOf(3),
      );
    });
    expect(await captain()).toMatchObject({ games: 2 });
    expect(await season()).toMatchObject({ games: 2 });
  });

  it("takes the season of the newest game, or the one named", async () => {
    await twice();
    await addGame(3);
    await addGame(4);
    await db((sql) =>
      sql.exec(
        "UPDATE games SET provider='x',league_ref='1',season_ref=CASE WHEN id IN ('g1','g2') THEN '2' ELSE '1' END",
      ),
    );
    await addGame(5);
    await db((sql) =>
      sql.exec(
        "UPDATE games SET provider='x',league_ref='1',season_ref='1' WHERE id='g5'",
      ),
    );
    expect(await captain()).toMatchObject({ games: 2 });
    expect(await captain(undefined, { season: "x:1:1" })).toMatchObject({
      games: 3,
    });
    expect(await captain(undefined, { season: "x" })).toMatchObject({
      games: 0,
    });
  });
});

describe("A season that changes while it is read", () => {
  it("has nothing counted of a side that is corrected while it is read", async () => {
    await twice();
    const from = watched(async (key) => {
      if (key.includes("/tally"))
        await db((sql) =>
          sql.exec("UPDATE hone_studies SET home_color=6,away_color=1"),
        );
    });
    expect(await season({}, { staff: true, from })).toMatchObject({
      ...{ games: 0, figures: [] },
    });
  });

  // The fifth film is read after the first four are reduced.
  it.each([
    [
      "its numbers noted",
      (sql: SqlStorage) => {
        third(sql);
        sql.exec(
          "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES (?,77,'r',0)",
          jobOf(1),
        );
      },
      5,
    ],
    [
      "its color",
      (sql: SqlStorage) =>
        sql.exec(
          "UPDATE hone_studies SET home_color=6,away_color=1 WHERE source=?",
          gameOf(1),
        ),
      5,
    ],
    [
      "somebody left out",
      (sql: SqlStorage) =>
        sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('q',1)"),
      2,
    ],
    ["the person gone", (sql: SqlStorage) => leave(sql, "p"), 0],
  ])(
    "asks again at the end and drops a film for %s",
    async (_, change, games) => {
      await twice();
      for (const i of [3, 4, 5, 6]) await addGame(i);
      let done = false;
      const from = watched(async (key) => {
        if (done || !key.includes(jobOf(5))) return;
        done = true;
        await db(change);
      });
      expect((await season({ person: "p" }, { staff: true, from })).games).toBe(
        games,
      );
    },
  );

  it("asks the reader's rank again after the films are read", async () => {
    await twice();
    let asked = 0;
    const got = runInDurableObject(workshop(), (_, state) =>
      figures(state.storage.sql, bucket(), () => {
        if (asked++) throw new Error("no longer a Captain");
        return viewer(true);
      }),
    );
    await expect(got).rejects.toThrow("no longer a Captain");
  });

  it("holds four films at a time and reads one season at a time", async () => {
    await twice();
    for (const i of [3, 4, 5, 6]) await addGame(i);
    let now = 0;
    let most = 0;
    const from = {
      get: async (key: string) => {
        const head = key.endsWith("/head.json");
        if (head) most = Math.max(most, ++now);
        try {
          return await bucket().get(key);
        } finally {
          if (head) now--;
        }
      },
    } as unknown as R2Bucket;
    const got = await runInDurableObject(workshop(), (_, state) =>
      Promise.all(
        [true, false, true].map((staff) =>
          figures(state.storage.sql, from, () => viewer(staff)),
        ),
      ),
    );
    expect(got.map((one) => one.games)).toEqual([6, 6, 6]);
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(4);
  });
});

describe("What a season's figure is made of", () => {
  it("says no number with nothing counted or no film", async () => {
    await setup({ sums: null });
    await addGame(2, { sums: null });
    expect(await captain()).toEqual({ about: "team", games: 0, figures: [] });
    expect(await captain(undefined, { season: "x:1:1" })).toMatchObject({
      games: 0,
    });
  });

  it("adds games up and shows the usual path only once own games weigh half", async () => {
    // Other numbers nobody wears in each film: enough for there to be a usual.
    for (let i = 1; i <= 20; i++) {
      const rows = read.map((r) =>
        r[1] === 10 && r[2] === 1 ? [r[0], 40 + i, ...r.slice(2)] : r,
      ) as unknown as Rows;
      await (i === 1
        ? setup({ rows, sums: tally(1) })
        : addGame(i, { rows, sums: tally(i % 3) }));
    }
    const gets = vi.spyOn(bucket(), "get");
    const own = await season();
    // A game's six files, each once: no request per row.
    expect(gets.mock.calls.length).toBeLessThanOrEqual(20 * 6);
    gets.mockRestore();
    expect(own.games).toBe(20);
    expect(row(own, "shifts")?.low).toBeNull();
    const team = await captain();
    for (const figure of [row(own, "shift"), row(team, "ready")]) {
      expect(figure?.low).toBeLessThan(figure?.value as number);
      expect(figure?.high).toBeGreaterThan(figure?.value as number);
    }
  });

  // p, q and r are three. Films with no name noted add a number only where nobody wears it in any film.
  it.each([
    ["numbers somebody wears", {}, false],
    ["numbers nobody wears", { p: 51, q: 52 }, true],
  ])("counts to five people, plus %s", async (_, unnamed, ranged) => {
    for (let i = 1; i <= 8; i++)
      await (i === 1
        ? setup({ sums: tally(1) })
        : addGame(i, { sums: tally(i % 3) }));
    await db((sql) => third(sql));
    await addGame(9, { sums: tally(2) });
    await db((sql) =>
      sql.exec(
        "UPDATE hone_numbers SET person_id='r' WHERE job=? AND number=22",
        jobOf(9),
      ),
    );
    await addGame(10, { ...unnamed, sums: tally(1) });
    await db((sql) =>
      sql.exec("DELETE FROM hone_numbers WHERE job=?", jobOf(10)),
    );
    const shift = row(await captain("p"), "shift");
    expect(shift?.value).toBeGreaterThan(0);
    expect(shift?.low !== null).toBe(ranged);
  });

  it("reads the rows of a film through once, however many numbers it answers", async () => {
    await setup();
    let read = 0;
    let rows = 0;
    const counted = <T extends unknown[]>(all: T) => {
      rows += all.length;
      return new Proxy(all, {
        get: (target, key, receiver) => {
          if (typeof key === "string" && /^\d+$/.test(key)) read++;
          return Reflect.get(target, key, receiver);
        },
      });
    };
    const real = store.storedTally;
    const watched = vi
      .spyOn(store, "storedTally")
      .mockImplementation(async (...args) => {
        const tally = await real(...args);
        return (
          tally && {
            ...tally,
            rows: counted(tally.rows),
            bins: counted(tally.bins),
          }
        );
      });
    onTestFinished(() => watched.mockRestore());
    const got = await runInDurableObject(workshop(), (_, state) =>
      filmFigures(
        state.storage.sql,
        bucket(),
        {
          ...{ teamId: "t", guildId, now: Math.floor(Date.now() / 1000) },
          ...{ admin: false, review: false, staff: false, personId: "p" },
        },
        gameOf(1),
        { number: 22, color: 1 },
      ),
    );
    expect(got?.about).toBe("player");
    expect(got?.figures.length).toBeGreaterThan(10);
    expect(rows).toBeGreaterThan(0);
    expect(read).toBe(rows);
  });

  it("says the steps of the rests over a season, never one film's exact middle", async () => {
    await twice();
    await resting(1);
    await resting(2);
    expect(row(await season(), "rest")?.value).toBe(10);
  });

  it("says one number for standing still and the first share of the speeds", async () => {
    await twice();
    const own = await season();
    const pace = row(own, "pace")?.value as number[];
    expect(pace.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(row(own, "still")?.value).toBe(pace[0]);
    expect(own.figures.some((f) => f.moments)).toBe(false);
  });

  it("calls too few chances few, with no number", async () => {
    await twice({
      sums: { ...tally(), rows: [[0, 1, keys.indexOf("ready"), 3, 10]] },
    });
    expect(row(await captain(), "ready")).toMatchObject({
      ...{ value: null, low: null, why: "few" },
    });
  });

  // Near the most one film's counts may be, sixty times.
  it("answers from sixty films of the largest size", async () => {
    // 399 shifts of one moment each, of four sweaters; the team is shift 0: three periods of thirty sums each.
    const at = [
      [9, 300, 330],
      [2, 20, 300],
      [1, 60, 200],
      [1, 500, 680],
    ].flatMap(([path, from, to]) =>
      Array.from(
        { length: (to as number) - (from as number) + 1 },
        (_, i) => [path as number, (from as number) + i] as const,
      ),
    );
    const shifts = Array.from({ length: 399 }, (_, i) => {
      const [path, moment] = at[
        Math.floor((i * at.length) / 399)
      ] as (typeof at)[number];
      return shiftOf(i + 1, path, moment, moment);
    });
    const big: Tally = {
      ...tally(),
      rows: Array.from({ length: 36_000 }, (_, i): Tally["rows"][number] => [
        ...([Math.floor(i / 90), 1 + (i % 3), Math.floor(i / 3) % 30] as [
          number,
          number,
          number,
        ]),
        ...([i % 90, 100] as [number, number]),
      ]),
      bins: Array.from({ length: 6_000 }, (_, i): Tally["bins"][number] => [
        ...([Math.floor(i / 30), 1, i % 30] as [number, number, number]),
        Array.from({ length: 16 }, (_, step) => (step === 4 ? 40 : 0)),
      ]),
    };
    for (let i = 1; i <= 60; i++) {
      await (i === 1 ? setup({ sums: big }) : addGame(i, { sums: big }));
      await writeShifts(i, shifts);
    }
    for (const staff of [false, true]) {
      const got = await season({}, { staff });
      expect(got.games).toBe(60);
      expect(got.figures.length).toBeGreaterThan(0);
    }
  }, 240_000);

  it("reads what the film job counted, as it is stored for our side", async () => {
    await twice({ sums: null });
    const { file, part } = madeUp.tally;
    for (const i of [1, 2]) {
      const prefix = archivePrefix(guildId, "t", jobOf(i), true);
      await storeTally(bucket(), prefix, raw(file), 1, part as never);
    }
    const own = await season();
    expect(row(own, "shifts")?.value).toBe(2);
    expect(row(own, "ice")?.value).toBeGreaterThan(0);
  });
});

// Group B: may be taken out of stats.json for the first release, with these.
describe("Figures that wait for the next privacy text", () => {
  const ids = ["crowd", "still", "late", "distance", "top", "pace", "third"];
  it("are told of oneself, and not without their sums", async () => {
    await twice();
    const own = await season();
    const got = own.figures.filter((f) => ids.includes(f.id));
    expect(got.filter((f) => f.value !== null).length).toBeGreaterThan(3);
    expect(row(own, "crowd")?.value).toBe(0.4);
  });
});
