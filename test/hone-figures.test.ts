import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { Env } from "../src/env";
import { forgetFilm } from "../src/team/coaching/forget";
import { markForgotten } from "../src/team/coaching/forgotten";
import {
  type Ask,
  figures,
  filmFigures,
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

/** One game with its record; we wear color 1, side a. */
async function addGame(
  i: number,
  { rows = read, sums = tally() as Tally | null } = {},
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
      "UPDATE hone_studies SET home_color=1,away_color=6 WHERE source=?",
      gameOf(i),
    );
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES (?1,22,'p',0),(?1,10,'q',0)",
      job,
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
  await bucket().put(headKey(prefix), JSON.stringify({ ...head, parts }));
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
  await db((sql) =>
    expect(writeNumbers(sql, "t", gameOf(i), rows, drawn)).toBe(true),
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

const ask = (
  about: Ask["about"],
  ids: string[],
  { staff = false, games = [gameOf(1)] } = {},
) =>
  runInDurableObject(workshop(), (_, state) =>
    figures(
      state.storage.sql,
      bucket(),
      {
        ...{ teamId: "t", guildId, now: Math.floor(Date.now() / 1000) },
        ...{ admin: false, review: false, staff, personId: "p" },
      },
      { games, about, ids },
    ),
  );

/** Shifts of 22 alone, each 0.2 s after the one before, in place of the drawn ones. */
async function resting(i: number) {
  const prefix = archivePrefix(guildId, "t", jobOf(i), true);
  const { make, files: many } = head.parts.shifts ?? { make: "", files: 0 };
  const shifts = [0, 1, 2, 3, 4, 5].map((k) => {
    const [on, off] = [300 + k * 5, 303 + k * 5];
    return {
      ...{ id: 21 + k, side: "a", kind: "skater", on, off },
      ...{ parts: [[9, on, off]], sure: [[95, 4]], fill: [] },
    };
  });
  await bucket().put(
    recordKey(prefix, "shifts", make, 0, many),
    await pack(shifts),
  );
}

const mine = { player: 22, color: 1 };
const teammate = { player: 10, color: 1 };
const pair = { pair: [10, 22] as [number, number], color: 1 };
const player = ["shift", "shifts", "ice", "rest", "double"];
const team = ["spread", "long_wide", "lines", "change", "faceoffs", "ready"];
const empty = (id: string) => ({
  ...{ id, value: null, low: null, high: null },
  ...{ chances: 0, seen: 0, sure: 0, games: 0, level: false, why: "unseen" },
});
const allEmpty = (some: Awaited<ReturnType<typeof ask>>) => {
  expect(some.length).toBeGreaterThan(0);
  expect(some).toEqual(some.map((f) => empty(f.id)));
};
const one = async (...args: Parameters<typeof ask>) => {
  const [first] = await ask(...args);
  return first;
};

describe("Who is told a figure", () => {
  it("tells a player their own and nothing of a teammate, as of nobody", async () => {
    await setup();
    expect(await one(mine, ["shifts"])).toMatchObject({
      ...{ value: 800 * 2, seen: 1600, games: 1, level: false },
      ...{ low: null, high: null },
    });
    const theirs = await ask(teammate, player);
    allEmpty(theirs);
    expect(theirs).toEqual(await ask({ player: 77, color: 1 }, player));
    expect(await one(teammate, ["shifts"], { staff: true })).toMatchObject({
      value: 200 * 2,
    });
  });

  it("returns nothing of the other team", async () => {
    await setup();
    for (const number of [10, 22])
      allEmpty(
        await ask({ player: number, color: 6 }, player, { staff: true }),
      );
    expect(await one("team", ["faceoffs"])).toMatchObject({ seen: 1000 });
  });

  it("counts a shift with two numbers on it for neither of them", async () => {
    await setup();
    for (const number of [9, 17])
      allEmpty(
        await ask({ player: number, color: 1 }, player, { staff: true }),
      );
  });

  it.each([
    [
      "left out",
      (sql: SqlStorage) =>
        sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('p',1)"),
    ],
    ["forgotten", (sql: SqlStorage) => forgetFilm(sql, "p", 1)],
    [
      "closed by their number",
      (sql: SqlStorage) =>
        markForgotten(
          sql,
          { team_id: "t", film: gameOf(1), number: 22, color: 1 },
          0,
        ),
    ],
    [
      "gone from the team",
      (sql: SqlStorage) =>
        sql.exec("UPDATE profiles SET roles='[]' WHERE person_id='p'"),
    ],
  ])("has nothing of somebody %s, and nothing of the two", async (_, close) => {
    await setup();
    expect((await one(mine, ["shifts"]))?.value).toBeGreaterThan(0);
    expect((await one(pair, ["together"]))?.games).toBe(1);
    await db(close);
    for (const staff of [false, true]) {
      allEmpty(await ask(mine, player, { staff }));
      allEmpty(await ask(pair, ["together"], { staff }));
    }
  });

  it("has nothing over a season either, and counts no game of theirs", async () => {
    const games = [await setup(), await addGame(2)];
    expect(await one(mine, ["shifts"], { games })).toMatchObject({ games: 2 });
    await db((sql) =>
      markForgotten(
        sql,
        { team_id: "t", film: gameOf(2), number: 22, color: 1 },
        0,
      ),
    );
    const left = await ask(mine, ["shifts"], { games, staff: true });
    expect(left[0]?.games ?? 0).toBeLessThan(2);
    expect(left[0]?.seen ?? 0).toBeLessThanOrEqual(1600);
  });

  it("has nothing of a person merged into another", async () => {
    await setup();
    await db((sql) =>
      sql.exec("UPDATE people SET merged_into='q' WHERE id='p'"),
    );
    allEmpty(await ask(mine, player));
  });

  it("has nothing at all with Hone+ off, the team's figures too", async () => {
    await setup();
    await db((sql) => sql.exec("UPDATE team_hone SET plus_enabled=0"));
    allEmpty(await ask(mine, player));
    allEmpty(await ask("team", team, { staff: true }));
  });

  it("has nothing counted of a side that was corrected since", async () => {
    await setup();
    await db((sql) =>
      sql.exec("UPDATE hone_studies SET home_color=6,away_color=1"),
    );
    allEmpty(await ask("team", team, { staff: true }));
    for (const number of [10, 22])
      for (const color of [1, 6])
        allEmpty(
          await ask({ player: number, color }, ["ice"], { staff: true }),
        );
  });

  it("has nothing counted of a side that is corrected while it is read", async () => {
    await setup();
    const got = await runInDurableObject(workshop(), (_, { storage }) => {
      const { sql } = storage;
      const get = async (key: string) => {
        const file = await bucket().get(key);
        if (key.includes("/tally"))
          sql.exec("UPDATE hone_studies SET home_color=6,away_color=1");
        return file;
      };
      return figures(
        sql,
        { get } as unknown as R2Bucket,
        {
          ...{ teamId: "t", guildId, now: Math.floor(Date.now() / 1000) },
          ...{ admin: false, review: false, staff: true, personId: "p" },
        },
        { games: [gameOf(1)], about: "team", ids: team },
      );
    });
    allEmpty(got);
  });
});

describe("What a figure is made of", () => {
  it("says null, never 0, with no game and with nothing counted", async () => {
    await setup({ sums: null });
    for (const games of [[], [gameOf(1)], ["game-nothing"]]) {
      allEmpty(await ask(mine, ["ice"], { games }));
      allEmpty(await ask("team", team, { games }));
    }
    // Times of two are read from the shifts alone.
    expect((await one(mine, ["rest"]))?.games).toBeLessThan(2);
  });

  it("reads what the film job counted, as it is stored for our side", async () => {
    await setup({ sums: null });
    const prefix = archivePrefix(guildId, "t", jobOf(1), true);
    const { file, part } = madeUp.tally;
    await storeTally(bucket(), prefix, raw(file), 1, part as never);
    expect(await one(mine, ["shifts"])).toMatchObject({ value: 1, games: 1 });
    expect((await one(mine, ["ice"]))?.value).toBeGreaterThan(0);
    // Too few moments in the drawn film for a distance, but the team's row was read.
    expect((await one("team", ["spread"]))?.chances).toBeGreaterThan(0);
    allEmpty(await ask({ player: 22, color: 6 }, ["ice"], { staff: true }));
  });

  it("leaves out what was counted by another list", async () => {
    await setup({ sums: { ...tally(), list: list.version + 1 } });
    allEmpty(await ask(mine, ["ice"]));
  });

  it("offers only what the list names, each to whom it is about", async () => {
    await setup();
    expect(await ask(mine, ["nothing"])).toEqual([]);
    expect(await ask("team", ["shifts"])).toEqual([]);
    expect(await ask(mine, ["faceoffs", "together"])).toEqual([]);
    // One for each dot.
    expect(await ask("team", ["faceoffs"])).toHaveLength(9);
  });

  it("adds games up, shows the usual path only once a player's own games weigh half", async () => {
    const games = [];
    // Another number on every other path in each game: enough sweaters for there to be a usual.
    for (let i = 1; i <= 20; i++) {
      const rows = read.map((r) =>
        r[1] === 10 && r[2] === 1 ? [r[0], 40 + i, ...r.slice(2)] : r,
      ) as unknown as Rows;
      games.push(
        await (i === 1
          ? setup({ rows, sums: tally(1) })
          : addGame(i, { rows, sums: tally(i % 3) })),
      );
    }
    const gets = vi.spyOn(bucket(), "get");
    const [shifts] = await ask(mine, ["shifts"], { games });
    // A game's six files, each once: no request per row.
    expect(gets.mock.calls.length).toBeLessThanOrEqual(20 * 6);
    gets.mockRestore();
    expect(shifts).toMatchObject({ games: 20, level: false, low: null });
    const [shift] = await ask(mine, ["shift"], { games });
    expect(shift).toMatchObject({ games: 20, level: true });
    expect(shift?.low).toBeLessThan(shift?.value as number);
    expect(shift?.high).toBeGreaterThan(shift?.value as number);
    const [ready] = await ask("team", ["ready"], { games });
    expect(ready).toMatchObject({ games: 20, level: true });
    expect(ready?.low).toBeLessThan(ready?.value as number);
    expect(ready?.high).toBeGreaterThan(ready?.value as number);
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

  it("says the exact middle rest of one film, and the steps over a season", async () => {
    const games = [await setup()];
    await resting(1);
    expect((await one(mine, ["rest"], { games }))?.value).toBeCloseTo(0.2);
    games.push(await addGame(2));
    await resting(2);
    expect(await one(mine, ["rest"], { games })).toMatchObject({
      value: 10,
      games: 2,
    });
  });

  it("calls too few chances few, with no number", async () => {
    await setup({
      sums: { ...tally(), rows: [[0, 1, keys.indexOf("ready"), 3, 10]] },
    });
    expect(await one("team", ["ready"])).toMatchObject({
      ...{ value: null, low: null, chances: 10, seen: 3, why: "few" },
    });
  });
});

// Group B: may be taken out of stats.json for the first release, with these.
describe("Figures that wait for the next privacy text", () => {
  const ids = ["crowd", "still", "late", "distance", "top", "pace", "third"];
  it("are told of oneself, not of a teammate, and not without their sums", async () => {
    await setup();
    const got = await ask(mine, ids);
    expect(got.filter((f) => f.value !== null).length).toBeGreaterThan(3);
    for (const f of got.filter((f) => f.id === "crowd"))
      expect(f).toMatchObject({ value: 0.4, seen: 1600, chances: 4000 });
    allEmpty(await ask(teammate, ids));
  });
});
