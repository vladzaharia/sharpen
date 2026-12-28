import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { Env } from "../src/env";
import { forgetFilm } from "../src/team/coaching/forget";
import { markForgotten } from "../src/team/coaching/forgotten";
import {
  figures,
  filmFigures,
  gamesOnFilm,
  ownGames,
} from "../src/team/coaching/record/figures";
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
import { countedFor } from "../src/team/coaching/record/grant";
import { writeNumbers } from "../src/team/coaching/record/numbers";
import { Busy, Places } from "../src/team/coaching/record/places";
import list from "../src/team/coaching/record/stats.json";
import * as store from "../src/team/coaching/record/store";
import { storeOurs } from "../src/team/coaching/record/store";
import { archivePrefix } from "../src/team/coaching/replays";
import { kitChoices, updateKits } from "../src/team/coaching/study-library";
import { currentSeason } from "../src/team/stats";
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

type Of = Parameters<typeof figures>[5];
const viewer = (staff: boolean) => ({
  ...{ teamId: "t", guildId, now: Math.floor(Date.now() / 1000) },
  ...{ admin: false, review: false, staff, personId: "p" },
});
/** p's own page, or with `staff` a Captain's. */
const season = (of: Of = {}, { staff = false, from = bucket() } = {}) =>
  runInDurableObject(workshop(), (_, state) =>
    figures(
      state.storage.sql,
      from,
      new Places(),
      "p",
      () => viewer(staff),
      of,
    ),
  );
const captain = (person?: string, of: Of = {}) =>
  season({ person, ...of }, { staff: true });
/** p's own page of one film. */
const oneFilm = (i: number, sweater?: { number: number; color: number }) =>
  runInDurableObject(workshop(), (_, state) =>
    filmFigures(
      state.storage.sql,
      bucket(),
      new Places(),
      () => viewer(false),
      gameOf(i),
      sweater,
    ),
  );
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

  it("gives a player no number another is noted for, only the team's", async () => {
    await twice();
    await db((sql) => {
      third(sql);
      // p is noted for 22 without a color.
      sql.exec(
        "INSERT INTO hone_numbers(job,number,color,person_id,goalie) VALUES (?,22,1,'r',0)",
        jobOf(2),
      );
    });
    expect(JSON.stringify(await oneFilm(2, { number: 22, color: 1 }))).toBe(
      JSON.stringify(await oneFilm(2)),
    );
    expect((await oneFilm(1, { number: 22, color: 1 }))?.about).toBe("player");
    expect(await season()).toEqual({ about: "player", games: 1, figures: [] });
  });

  it("counts the older film of a game whose newest has no counts", async () => {
    await twice();
    await addGame(3, { sums: null });
    await db((sql) =>
      sql.exec(
        `UPDATE hone_jobs SET game_id='g2',created=created+90000,
          starts_at=g.starts_at,ends_at=g.ends_at FROM games g WHERE g.id='g2' AND hone_jobs.id=?`,
        jobOf(3),
      ),
    );
    expect((await captain()).games).toBe(2);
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

/** A Captain's season of six films, with what happens at every turn others get. */
async function turns(
  at: (turn: number, sql: SqlStorage) => void,
  ask: Of = {},
) {
  await twice();
  for (const i of [3, 4, 5, 6]) await addGame(i);
  // `null`: a break begins. A number: the one that ends. A text: the film asked about.
  const log: (string | number | null)[] = [];
  let turn = 0;
  const wait = scheduler.wait.bind(scheduler);
  return runInDurableObject(workshop(), async (_, state) => {
    const spy = vi.spyOn(scheduler, "wait").mockImplementation(async (ms) => {
      log.push(null);
      await wait(ms);
      log.push(++turn);
      at(turn, state.storage.sql);
    });
    const sql = {
      exec: (query: string, ...args: string[]) => {
        // Asked of one film at a time.
        if (query.startsWith("SELECT number+100*color"))
          log.push(String(args[0]));
        return state.storage.sql.exec(query, ...args);
      },
    } as unknown as SqlStorage;
    try {
      const got = await figures(
        sql,
        bucket(),
        new Places(),
        "p",
        () => viewer(true),
        ask,
      );
      return { got, log };
    } finally {
      spy.mockRestore();
    }
  });
}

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

  // Six turns while the films are read: at the seventh all are reduced and none is checked.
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
      0,
    ],
    [
      "who was there",
      (sql: SqlStorage) =>
        sql.exec(
          "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES ('g1','p','no_show','roll-call','test',0)",
        ),
      5,
    ],
    ["the person gone", (sql: SqlStorage) => leave(sql, "p"), 0],
    [
      "a number changed by hand",
      (sql: SqlStorage) =>
        sql.exec(
          "INSERT INTO hone_number_fixes(team_id,film,path,first,moment,number,by,at) VALUES ('t',?,1,50,60,77,'1',1)",
          gameOf(1),
        ),
      5,
    ],
  ])(
    "asks again at the end and drops a film for %s",
    async (_, change, games) => {
      const { got } = await turns(
        (turn, sql) => {
          if (turn === 7) change(sql);
        },
        { person: "p" },
      );
      expect(got.games).toBe(games);
    },
  );

  it("asks the reader's rank again after the films are read", async () => {
    await twice();
    let asked = 0;
    const got = runInDurableObject(workshop(), (_, state) =>
      figures(state.storage.sql, bucket(), new Places(), "p", () => {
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
    const places = new Places();
    const got = await runInDurableObject(workshop(), (_, state) =>
      Promise.all(
        [true, false, true].map((staff, i) =>
          figures(state.storage.sql, from, places, `${i}`, () => viewer(staff)),
        ),
      ),
    );
    expect(got.map((one) => one.games)).toEqual([6, 6, 6]);
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(4);
  });
});

/** Six of the team, each in a sweater of their own on a stretch of a path. */
const worn = [
  ...[
    ["p", 22, 9, 270, 460],
    ["q", 10, 1, 50, 400],
  ],
  ...[
    ["r", 41, 1, 410, 690],
    ["s", 42, 2, 0, 170],
  ],
  ...[
    ["t", 43, 2, 180, 350],
    ["u", 44, 8, 0, 250],
  ],
] as [string, number, number, number, number][];
/** Three shifts each. `longest`: where q's last shift of the first game begins. */
const shiftsOfSix = (game: number, longest: number) =>
  worn
    .flatMap(([who, , path, from]) => {
      // p rests 5 s, the others 1 s, q once for longer.
      const gap = who === "p" ? 60 : 20;
      const last = who === "q" && game === 1 ? longest : from + 2 * gap;
      return [from, from + gap, last].map((on) => [path, on] as const);
    })
    .map(([path, on], n) => shiftOf(n + 1, path, on, on + 10));
async function six() {
  const rows = worn.map(([, number, path, first, last]) => [
    ...[path, number, 1, 30, 95],
    ...[first, last],
  ]) as unknown as Rows;
  for (let i = 1; i <= 3; i++) {
    await (i === 1 ? setup({ rows }) : addGame(i, { rows }));
    await db((sql) => {
      for (const [n, [id, number]] of worn.slice(2).entries()) {
        if (i === 1) third(sql, id, `${n + 3}`);
        sql.exec(
          "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES (?,?,?,0)",
          jobOf(i),
          number,
          id,
        );
      }
    });
    await writeShifts(i, shiftsOfSix(i, 380));
  }
}

describe("What a season tells of a teammate", () => {
  it("has the same usual rest whatever a teammate's rest is within its step", async () => {
    await six();
    const first = row(await season(), "rest");
    expect(first?.low).not.toBeNull();
    // 30 s and 25 s, both between 20 and 40.
    await writeShifts(1, shiftsOfSix(1, 330));
    expect(row(await season(), "rest")).toEqual(first);
  });

  it("counts nobody toward the five who leaves while the films are read", async () => {
    await six();
    expect(row(await season(), "rest")?.low).not.toBeNull();
    let asked = 0;
    const own = await runInDurableObject(workshop(), (_, state) =>
      figures(state.storage.sql, bucket(), new Places(), "p", () => {
        // Asked the second time, every film is read and summed.
        if (++asked === 2) {
          leave(state.storage.sql, "r");
          leave(state.storage.sql, "s");
        }
        return viewer(false);
      }),
    );
    expect(own.games).toBe(3);
    expect(row(own, "rest")?.value).not.toBeNull();
    expect(row(own, "rest")?.low).toBeNull();
  });
});

describe("Others during a season's figures", () => {
  it("has a turn for others between any two films", async () => {
    const { got, log } = await turns(() => {});
    expect(got.games).toBe(6);
    const films = log.filter((x) => typeof x === "string");
    expect(new Set(films).size).toBe(6);
    // Before another film is worked on, a break has begun since the last one, and ended.
    let last: string | undefined;
    let begun = false;
    for (const x of log)
      if (x === null) begun = true;
      else if (typeof x === "number") {
        if (begun) last = undefined;
      } else {
        expect(last ?? x).toBe(x);
        [last, begun] = [x, false];
      }
  });

  it("asks all films again when something was written during the last check", async () => {
    // Six turns while the films are read, then one before each film of the check: the first is checked by the eighth.
    const { got } = await turns((turn, sql) => {
      if (turn === 8)
        sql.exec(
          "UPDATE hone_studies SET home_color=6,away_color=1 WHERE source=?",
          gameOf(1),
        );
    });
    expect(got.games).toBe(5);
  });

  it("answers also when there is writing at every turn", async () => {
    const { got } = await turns((turn, sql) => {
      sql.exec("UPDATE people SET name=? WHERE id='q'", `Other ${turn}`);
    });
    expect(got.games).toBe(6);
  });
});

describe("Places for films", () => {
  /** Work that lasts until `end`. */
  function held() {
    const open: (() => void)[] = [];
    let now = 0;
    let most = 0;
    return {
      work: () =>
        new Promise<void>((done) => {
          most = Math.max(most, ++now);
          open.push(() => {
            now--;
            done();
          });
        }),
      running: () => now,
      most: () => most,
      end: async () => {
        while (open.length) {
          open.shift()?.();
          await vi.advanceTimersByTimeAsync(0);
        }
      },
    };
  }

  it("are four, and the 25th in line is told there is none", async () => {
    const places = new Places();
    const some = held();
    const all = Array.from({ length: 28 }, () => places.film(some.work));
    await expect(places.film(some.work)).rejects.toBeInstanceOf(Busy);
    expect(some.running()).toBe(4);
    await some.end();
    await Promise.all(all);
    expect(some.most()).toBe(4);
  });

  it("tell work that goes on past 30 s that its answer was given up", async () => {
    const places = new Places();
    let go = () => {};
    let over = () => false;
    const late = expect(
      places.film((asked) => {
        over = asked;
        return new Promise<void>((done) => {
          go = done;
        });
      }),
    ).rejects.toBeInstanceOf(Busy);
    expect(over()).toBe(false);
    await vi.advanceTimersByTimeAsync(30_000);
    await late;
    expect(over()).toBe(true);
    go();
  });

  it("let the running season wait behind a full line, and no other season", async () => {
    const places = new Places();
    const some = held();
    let go = () => {};
    const started = new Promise<void>((done) => {
      go = done;
    });
    const running = places.season("p", async (own) => {
      await started;
      await own.film(some.work);
    });
    const all = Promise.all([
      running,
      ...Array.from({ length: 28 }, () => places.film(some.work)),
    ]);
    await expect(places.season("q", some.work)).rejects.toBeInstanceOf(Busy);
    go();
    await vi.advanceTimersByTimeAsync(0);
    await some.end();
    await all;
  });

  it("keep one waiting season for a person, the newest", async () => {
    const places = new Places();
    const some = held();
    const done: string[] = [];
    const ask = (of: string, what: string) =>
      places.season(of, async () => done.push(what));
    const running = places.season("p", some.work);
    const older = Array.from({ length: 30 }, () =>
      expect(ask("p", "older")).rejects.toBeInstanceOf(Busy),
    );
    const other = ask("q", "q");
    const newest = ask("p", "newest");
    await Promise.all(older);
    await some.end();
    await Promise.all([running, other, newest]);
    // In the place the first of them took, ahead of who came later.
    expect(done).toEqual(["newest", "q"]);
  });

  it("are not waited for longer than 20 s", async () => {
    const places = new Places();
    const some = held();
    const all = Array.from({ length: 4 }, () => places.film(some.work));
    const late = expect(places.film(some.work)).rejects.toBeInstanceOf(Busy);
    await vi.advanceTimersByTimeAsync(20_000);
    await late;
    await some.end();
    await Promise.all(all);
    const after = places.film(some.work);
    expect(some.running()).toBe(1);
    await some.end();
    await after;
  });

  it("are given back by a read that never ends", async () => {
    const places = new Places();
    const never = () => new Promise<void>(() => {});
    const stuck = Array.from({ length: 4 }, () =>
      expect(places.film(never)).rejects.toBeInstanceOf(Busy),
    );
    await vi.advanceTimersByTimeAsync(30_000);
    await Promise.all(stuck);
    const some = held();
    const after = Array.from({ length: 4 }, () => places.film(some.work));
    expect(some.running()).toBe(4);
    await some.end();
    await Promise.all(after);
  });

  it("are given back by a season's read that never ends", async () => {
    const places = new Places();
    const never = () => new Promise<void>(() => {});
    const stuck = places.season("a", (own) =>
      Promise.all(
        Array.from({ length: 4 }, () =>
          expect(own.film(never)).rejects.toBeInstanceOf(Busy),
        ),
      ),
    );
    await vi.advanceTimersByTimeAsync(30_000);
    await stuck;
    const some = held();
    const after = Array.from({ length: 4 }, () => places.film(some.work));
    expect(some.running()).toBe(4);
    await some.end();
    await Promise.all(after);
  });

  it("are freed by one who fails", async () => {
    const places = new Places();
    const fail = () => Promise.reject(new Error("no film"));
    const all = Array.from({ length: 5 }, () => places.film(fail));
    for (const one of all) await expect(one).rejects.toThrow("no film");
    const some = held();
    const after = Array.from({ length: 4 }, () => places.film(some.work));
    expect(some.running()).toBe(4);
    await some.end();
    await Promise.all(after);
  });

  it("hold five readers of one film to four films at a time", async () => {
    await setup();
    const places = new Places();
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
        Array.from({ length: 5 }, () =>
          filmFigures(
            state.storage.sql,
            from,
            places,
            () => viewer(true),
            gameOf(1),
          ),
        ),
      ),
    );
    expect(got.map((one) => one?.about)).toEqual(Array(5).fill("team"));
    expect(most).toBe(4);
  });

  it("let one film's reader in before a season is done", async () => {
    await twice();
    for (const i of [3, 4, 5, 6, 7, 8]) await addGame(i);
    const places = new Places();
    const done: string[] = [];
    await runInDurableObject(workshop(), (_, state) =>
      Promise.all([
        figures(state.storage.sql, bucket(), places, "p", () =>
          viewer(true),
        ).then(() => done.push("season")),
        filmFigures(
          state.storage.sql,
          bucket(),
          places,
          () => viewer(true),
          gameOf(1),
        ).then(() => done.push("film")),
      ]),
    );
    expect(done).toEqual(["film", "season"]);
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
    const got = await oneFilm(1, { number: 22, color: 1 });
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

  it("leaves ready counted by the older rule out", async () => {
    // Counted before "play" was summed: "ready" meant under 3 ft/s.
    await twice({
      sums: {
        ...tally(),
        keys: keys.map((k) => (k === "play" ? "gone" : k)),
      },
    });
    expect(row(await captain(), "ready")?.value ?? null).toBeNull();
    expect((await captain()).figures).not.toEqual([]);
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
    // 399 shifts of one moment each, of four sweaters; the team is shift 0: three periods of every sum each.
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
    const sums = keys.length;
    const big: Tally = {
      ...tally(),
      rows: Array.from(
        { length: 400 * 3 * sums },
        (_, i): Tally["rows"][number] => [
          ...([
            Math.floor(i / 3 / sums),
            1 + (i % 3),
            Math.floor(i / 3) % sums,
          ] as [number, number, number]),
          ...([i % 90, 100] as [number, number]),
        ],
      ),
      bins: Array.from(
        { length: 200 * sums },
        (_, i): Tally["bins"][number] => [
          ...([Math.floor(i / sums), 1, i % sums] as [number, number, number]),
          Array.from({ length: 16 }, (_, step) => (step === 4 ? 40 : 0)),
        ],
      ),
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
      await storeOurs(bucket(), prefix, "tally", raw(file), 1, part);
    }
    const own = await season();
    expect(row(own, "shifts")?.value).toBe(2);
    expect(row(own, "ice")?.value).toBeGreaterThan(0);
  });
});

describe("A film the team plays itself in", () => {
  type Worn = [person: string, number: number, color: number];
  // Side a is color 1, side b color 6. 10 is worn on both sides: shift 2 is in color 1, shift 9 in color 6.
  const both: Worn[] = [
    ["p", 10, 1],
    ["q", 10, 6],
  ];
  /** The film job counts every shift, and the teams of side a and b as 0 and -1. */
  const everything = (): Tally => {
    const { rows, ...rest } = tally();
    return {
      ...rest,
      rows: [
        ...rows,
        ...[-1, 9].flatMap((shift) =>
          rows
            .filter((r) => r[0] === 1)
            .map(
              (r) => [shift, r[1], r[2], 900, 2000] as Tally["rows"][number],
            ),
        ),
      ],
    };
  };
  const wear = (sql: SqlStorage, i: number, worn: Worn[]) => {
    sql.exec("DELETE FROM hone_numbers WHERE job=?", jobOf(i));
    for (const [person, number, color] of worn)
      sql.exec(
        "INSERT INTO hone_numbers(job,number,color,person_id,goalie) VALUES (?,?,?,?,0)",
        ...[jobOf(i), number, color, person],
      );
    // A color is trusted where the review was asked for with it.
    sql.exec(
      "UPDATE hone_jobs SET request=? WHERE id=?",
      JSON.stringify({
        assignment: {
          numbers: worn.map(([, number, color]) => ({
            number,
            color,
            goalie: false,
          })),
        },
      }),
      jobOf(i),
    );
  };
  /** One session, with what is stored of its counts once the Workshop has said whom they are for. */
  async function session(
    i: number,
    {
      worn = both,
      kind = "scrimmage",
      own = "both" as number | "both",
      counts = everything(),
      opponent = "",
    } = {},
  ) {
    await (i === 1 ? setup({ sums: null }) : addGame(i, { sums: null }));
    await db((sql) => {
      sql.exec(
        "UPDATE games SET kind=?,opponent=? WHERE id=?",
        ...[kind, kind === "game" ? "Red" : opponent, `g${i}`],
      );
      sql.exec("UPDATE hone_jobs SET kind=? WHERE id=?", kind, jobOf(i));
      sql.exec(
        "UPDATE hone_studies SET home_color=1,away_color=6 WHERE source=?",
        gameOf(i),
      );
      wear(sql, i, worn);
    });
    await storeOurs(
      bucket(),
      archivePrefix(guildId, "t", jobOf(i), true),
      "tally",
      await pack(counts),
      own,
      madeUp.tally.part,
    );
  }
  const ask = (
    i: number,
    [number, color]: [number?, number?] = [],
    person: string | null = "p",
  ) =>
    runInDurableObject(workshop(), (_, state) =>
      filmFigures(
        state.storage.sql,
        bucket(),
        new Places(),
        // Without a person: a Captain.
        () => ({
          ...viewer(!person),
          personId: person ?? "p",
        }),
        gameOf(i),
        number ? { number, color: color ?? 0 } : undefined,
      ),
    );
  const shiftsOf = (got: Awaited<ReturnType<typeof ask>>) =>
    got && row(got as Answer, "shifts")?.value;
  const none = { about: "team", figures: [] };

  it("tells each of two in one number, one in each color, their own", async () => {
    await session(1);
    const mine = await ask(1, [10, 1]);
    expect(mine?.about).toBe("player");
    expect(shiftsOf(mine)).toBe(400);
    const theirs = await ask(1, [10, 6], "q");
    expect(theirs?.about).toBe("player");
    expect(shiftsOf(theirs)).toBe(1800);
  });

  it("follows a player who changes color between two sessions", async () => {
    await session(1);
    await session(2, {
      worn: [
        ["q", 10, 1],
        ["p", 10, 6],
      ],
    });
    expect(shiftsOf(await ask(1, [10, 1]))).toBe(400);
    expect(shiftsOf(await ask(2, [10, 6]))).toBe(1800);
    expect(await ask(2, [10, 1])).toEqual(none);
  });

  it("has nothing about a team, and tells a player of nobody else", async () => {
    await session(1);
    expect(await ask(1)).toEqual(none);
    expect(await ask(1, [], null)).toEqual(none);
    // The other's, one nobody of the server wears, and one nobody wears.
    for (const other of [
      [10, 6],
      [22, 1],
      [4, 6],
      [77, 1],
    ] as [number, number][]) {
      expect(await ask(1, other)).toEqual(none);
      if (other[0] !== 10) expect(await ask(1, other, null)).toEqual(none);
    }
  });

  it("tells a Captain the members of both colors", async () => {
    await session(1);
    expect(shiftsOf(await ask(1, [10, 1], null))).toBe(400);
    expect(shiftsOf(await ask(1, [10, 6], null))).toBe(1800);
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
      "removed from the session",
      (sql: SqlStorage) => wear(sql, 1, [["p", 22, 1]]),
    ],
  ])("tells nobody of one who is %s, and the other still", async (_, close) => {
    await session(1, {
      worn: [
        ["p", 22, 1],
        ["q", 10, 6],
      ],
    });
    expect(shiftsOf(await ask(1, [10, 6], null))).toBe(1800);
    await db(close);
    expect(await ask(1, [10, 6], null)).toEqual(none);
    expect((await ask(1, [10, 6], "q")) ?? none).toEqual(none);
    expect(shiftsOf(await ask(1, [22, 1]))).toBe(1600);
  });

  it("hides a number in both colors once one of the two who wore it is left out", async () => {
    await session(1);
    await db((sql) =>
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('q',1)"),
    );
    for (const color of [1, 6])
      expect(await ask(1, [10, color], null)).toEqual(none);
  });

  it("tells one who says only later which sweater was theirs", async () => {
    await session(1, { worn: [] });
    expect(await ask(1, [10, 1])).toEqual(none);
    await db((sql) => wear(sql, 1, both));
    expect(shiftsOf(await ask(1, [10, 1]))).toBe(400);
  });

  it("counts the time together of two in one color, and of no two in two", async () => {
    const mates = async (worn: Worn[]) => {
      await db((sql) => wear(sql, 1, worn));
      const got = await ask(1, [10, 1]);
      return got?.figures.filter((f) => f.with).map((f) => f.with);
    };
    await session(1);
    expect(await mates(both)).toEqual([]);
    expect(
      new Set(
        await mates([
          ["p", 10, 1],
          ["q", 22, 1],
        ]),
      ),
    ).toEqual(new Set([22]));
  });

  it("adds nothing to a season", async () => {
    await twice();
    const before = [await season(), await captain(), await captain("q")];
    await session(3);
    expect([await season(), await captain(), await captain("q")]).toEqual(
      before,
    );
  });

  const counted = (i: number) =>
    runInDurableObject(workshop(), (_, state) =>
      countedFor(state.storage.sql, gameOf(i)),
    );

  it("counts a scrimmage against another team for our side alone", async () => {
    await session(1, { opponent: "Red", own: 1 });
    // What the map of the recording saw. Nothing is noted yet: nobody is counted.
    await db((sql) =>
      sql.exec(
        "UPDATE hone_studies SET status='ready',home_color=NULL,away_color=NULL,motion=?",
        JSON.stringify({
          jerseys: [1, 6].map((color) => ({
            number: 10,
            color,
            seconds: 90,
            at: 45,
          })),
          pairs: [],
        }),
      ),
    );
    expect(await counted(1)).toBeUndefined();
    const captain = { ...viewer(true), userId: "1" };
    const choose = (home: number | null, away: number | null) =>
      db((sql) => {
        const [row] = kitChoices(sql, captain);
        updateKits(sql, captain, { ...row, home, away });
      });
    await choose(1, 6);
    expect(await counted(1)).toBe(1);
    expect(shiftsOf(await ask(1, [10, 1]))).toBe(400);
    // One of ours who skated for the others is not counted, nor is a team told.
    const lent = await ask(1, [10, 6], "q");
    expect(lent?.figures.filter((f) => f.value !== null)).toEqual([]);
    expect(await ask(1, [], null)).toEqual(none);
    // Which color is ours is not known: nobody is counted.
    await choose(null, null);
    expect(await counted(1)).toBeUndefined();
  });

  it("counts both sides where the other team is of the server too, or nobody is named", async () => {
    await session(1);
    expect(await counted(1)).toBe("both");
    await db((sql) => {
      sql.exec("INSERT INTO teams(id,name) VALUES ('u','Red')");
      sql.exec("UPDATE games SET opponent='Red',opponent_team_id='u'");
    });
    expect(await counted(1)).toBe("both");
  });

  it("knows no third period in a practice", async () => {
    const third = (got: Awaited<ReturnType<typeof ask>>) =>
      got?.figures.some((f) => f.id === "third");
    await session(1);
    expect(third(await ask(1, [10, 1]))).toBe(true);
    // The practice a replay is open for: ice nobody plays a game on.
    await db((sql) => {
      const ice = JSON.stringify(["ice", "0".repeat(32)]);
      sql.exec(
        `UPDATE hone_jobs SET kind='practice',game_id=NULL,home_ref=json_array('local',team_id),away_ref=?1,
          fixture=json_array(?1),request=json_patch(request,json_patch(?2,json_object('sessionStart',starts_at,'sessionEnd',ends_at)))`,
        ice,
        JSON.stringify({
          sessionId: "0".repeat(32),
          sessionKind: "stick-puck",
          recording: { view: "pano", venue: "Rink", surface: "1" },
          assignment: { expectedSide: "home" },
          feeds: [],
        }),
      );
    });
    const practice = await ask(1, [10, 1]);
    expect(shiftsOf(practice)).toBe(400);
    expect(third(practice)).toBe(false);
  });

  it("reads counts of one side for no such film, and of both sides for no game", async () => {
    await session(1, { own: 1 });
    expect(await ask(1, [10, 1])).toEqual(none);
    await session(2, { kind: "game", worn: [["p", 10, 1]] });
    expect(await ask(2, [10, 1])).toEqual(none);
  });
});

describe("How many games are on film", () => {
  /** p's own, or with `staff` a Captain's for the team or one person. */
  const onFilm = (staff = false, person?: string) =>
    runInDurableObject(workshop(), (_, state) => {
      const { sql } = state.storage;
      const season = currentSeason(sql, "t");
      return gamesOnFilm(sql, viewer(staff), season, person);
    });

  it("leaves out a film the reader may not open", async () => {
    await twice();
    expect([await onFilm(), await onFilm(true)]).toEqual([2, 2]);
    await db((sql) =>
      sql.exec("UPDATE hone_jobs SET state='withdrawn' WHERE id=?", jobOf(2)),
    );
    expect([await onFilm(), await onFilm(true)]).toEqual([1, 1]);
  });

  it("gives a player only the films that note them, and nothing when left out", async () => {
    await twice();
    await db((sql) =>
      sql.exec(
        "DELETE FROM hone_numbers WHERE job=? AND person_id='q'",
        jobOf(2),
      ),
    );
    expect(await onFilm(true)).toBe(2);
    expect(await onFilm(true, "q")).toBe(1);
    expect(await onFilm()).toBe(2);
    // A player's own, whoever they ask for; nobody outside the team has any.
    expect(await onFilm(false, "q")).toBe(2);
    expect(await onFilm(true, "nobody")).toBe(0);
    await db((sql) =>
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('q',1)"),
    );
    expect(await onFilm(true, "q")).toBe(0);
    expect(await onFilm(true)).toBe(2);
  });

  it("counts a game with two films once, by the newest of them", async () => {
    await twice();
    await addGame(3);
    await db((sql) => {
      sql.exec(
        `UPDATE hone_jobs SET game_id='g2',created=created+90000,
          starts_at=g.starts_at,ends_at=g.ends_at FROM games g WHERE g.id='g2' AND hone_jobs.id=?`,
        jobOf(3),
      );
      // A film moved to another game loses its colors.
      sql.exec(
        "UPDATE hone_studies SET home_color=1,away_color=6 WHERE source=?",
        gameOf(3),
      );
      sql.exec(
        "DELETE FROM hone_numbers WHERE job=? AND person_id='q'",
        jobOf(3),
      );
    });
    expect(await onFilm(true)).toBe(2);
    // As the figures do it: the older film of that game is not looked into for them.
    expect(await onFilm(true, "q")).toBe(1);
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

describe("our own games for a scouting report", () => {
  const own = () =>
    runInDurableObject(workshop(), (_, state) =>
      ownGames(state.storage.sql, bucket(), viewer(true), 3),
    );

  it("answers our side of the newest games, and none without a record", async () => {
    await setup({ sums: null });
    expect(await own()).toEqual([]);
    await addGame(2);
    expect(await own()).toMatchObject([{ side: "a", row: 0 }]);
  });
});
