import { env, runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Env } from "../src/env";
import { forgetFilm } from "../src/team/coaching/forget";
import {
  type Carried,
  carry,
  him,
  type NumberRow,
} from "../src/team/coaching/record/carry";
import {
  type Head,
  type Loaded,
  type PartName,
  type PathRow,
  type Shift,
  unpackPart,
} from "../src/team/coaching/record/form";
import {
  figureAt,
  type RecordGrant,
  recordGrant,
} from "../src/team/coaching/record/grant";
import { openRecord } from "../src/team/coaching/record/judge";
import {
  correctNumber,
  filmOf,
  filmRevision,
  numbersForMaking,
  numbersOf,
  samePlayer,
  writeNumbers,
} from "../src/team/coaching/record/numbers";
import { drainReplayCleanup } from "../src/team/coaching/replay-cleanup";
import { historyPrefix } from "../src/team/coaching/replays";
import type { ScrimmageReport } from "../src/team/coaching/scrimmage-types";
import { runGameMerged } from "../src/team/league/game-merged";
import { teamModule } from "../src/team/module";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import madeUp from "./fixtures/record/made-up.json";
import { guildId, namespace, userId, workshop } from "./helpers";
import { scrimmageFixture } from "./scrimmage-fixture";
import { outbound } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
afterEach(() => expect(outbound).not.toHaveBeenCalled());

const now = Date.UTC(2030, 0, 15, 20) / 1000;
const start = now - 2 * 86400;
const db = <T>(fn: (sql: SqlStorage, ctx: DurableObjectState) => T) =>
  runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql, ctx));

// Path 1 is 9 until 20.0 and 17 from 50.0: somebody else took it over at 33.0. Colors: ours 1, theirs 6.
const head = madeUp.head as unknown as Head;
const read = madeUp.numbers as unknown as NumberRow[];
const [nine, seventeen] = read.filter((r) => r[0] === 1) as [
  NumberRow,
  NumberRow,
];
async function opened() {
  const loaded: Loaded = {};
  for (const [name, files] of Object.entries(madeUp.files)) {
    const minutes: Record<number, unknown> = {};
    for (const [n, gz] of Object.entries(files))
      minutes[Number(n)] = await unpackPart(
        name as PartName,
        Uint8Array.from(atob(gz), (c) => c.charCodeAt(0)).buffer,
        head,
      );
    loaded[name as PartName] = minutes;
  }
  return {
    record: openRecord(head, loaded),
    paths: loaded.paths?.[0] as PathRow[],
    shifts: loaded.shifts?.[0] as Shift[],
  };
}
type Drawn = Awaited<ReturnType<typeof opened>>;

function job(
  sql: SqlStorage,
  id: string,
  game: string,
  { kind = "game", level = "own", state = "complete" } = {},
) {
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
      home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
      VALUES (?1,'t',?2,?1,?3,?4,?5,?6,?7,?7,?7,?7+3600,'t',json_array('name','wolves'),'Ours','Wolves','home','{}','{}',
        ?6='complete',CASE ?6 WHEN 'complete' THEN '{"complete":false,"replay":{"parts":1,"mapped":true}}' END)`,
    ...[id, game, level, kind, userId, state, start],
  );
}
/** t-a wears 9, t-b 17, t-c 22 and t-d 10, like somebody on the other team. */
const wears = [
  ["t-a", 9],
  ["t-b", 17],
  ["t-c", 22],
  ["t-d", 10],
] as const;
function assign(sql: SqlStorage, id: string) {
  for (const [person, number] of wears)
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES (?,?,?,0)",
      ...[id, number, person],
    );
}
const colors = (sql: SqlStorage, id: string, home: number, away: number) =>
  sql.exec(
    "UPDATE hone_studies SET home_color=?,away_color=? WHERE team_id='t' AND source='game-'||?",
    ...[home, away, id],
  );
function game(sql: SqlStorage, id: string, kind = "game") {
  sql.exec(
    `INSERT INTO games(id,team_id,kind,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
      VALUES (?1,'t',?2,?3,?3+3600,'America/Los_Angeles','2030-01-13','12:00','Wolves','manual','final',0,0)`,
    ...[id, kind, start],
  );
}
/** A reviewed game with the drawn film's record. */
async function seed(kind = "game") {
  const drawn = await opened();
  await db((sql) => {
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1)",
    );
    game(sql, "first", kind);
    job(sql, "first", "first", { kind });
    assign(sql, "first");
    colors(sql, "first", 1, 6);
    expect(writeNumbers(sql, "t", "game-first", read, drawn)).toBe(true);
  });
  return drawn;
}
const viewer = (personId: string | null, staff = false) => ({
  ...{ teamId: "t", guildId, now, admin: false, review: false },
  ...{ staff, personId: personId ?? undefined },
});
const granted = (sql: SqlStorage, who: string | null, staff = false) =>
  recordGrant(sql, viewer(who, staff), "game-first") as RecordGrant;
/** The moments of each shift that count for a viewer: the first, the last and how many. */
function counted(
  grant: Pick<RecordGrant, "figures" | "numbers">,
  { record, shifts }: Drawn,
  carried: Carried = carry(record, shifts, grant.numbers ?? []),
) {
  const out: Record<number, [first: number, last: number, many: number]> = {};
  for (const { id } of shifts)
    for (let m = 0; m < head.seconds * 10; m++)
      if (figureAt(grant, carried, id, m / 10)) {
        const some = out[id];
        out[id] = some ? [some[0], m, some[2] + 1] : [m, m, 1];
      }
  return out;
}
const table = (sql: SqlStorage) => [
  ...sql
    .exec("SELECT path,number FROM hone_paths ORDER BY film,path,first")
    .raw<[number, number | null]>(),
];
const wornOn = (rows: NumberRow[] | undefined, path: number) =>
  rows?.filter((r) => r[0] === path).map((r) => r[1]);
/** Neither the number that was forgotten nor the other one of their shift, whoever asks. */
function hidden(sql: SqlStorage, drawn: Drawn, id = "game-first") {
  expect(wornOn(numbersOf(sql, "t", id), 1)).toEqual([]);
  expect(numbersOf(sql, "t", id)?.some((r) => r[1] === null)).toBe(false);
  for (const [who, staff] of [
    ["t-a", false],
    ["t-b", false],
    ["t-b", true],
  ] as const) {
    const grant = recordGrant(sql, viewer(who, staff), id);
    if (!grant) continue;
    const seen = counted(grant, drawn);
    expect(seen).not.toHaveProperty("1");
    // The rest of the team is still there.
    if (staff) expect(seen).toHaveProperty("8");
  }
}

describe("9 leaves a path to 17", () => {
  it("shows each number on its own stretch, and nobody between", async () => {
    await seed();
    await db((sql) => {
      const { numbers } = granted(sql, "t-c");
      expect(numbers?.filter((r) => r[0] === 1)).toEqual([nine, seventeen]);
      expect(nine[6]).toBeLessThan(madeUp.change);
      expect(seventeen[5]).toBeGreaterThan(madeUp.change);
    });
  });

  it("counts for each of them only while the number is theirs", async () => {
    const drawn = await seed();
    await db((sql) => {
      const [a, b] = ["t-a", "t-b"].map((who) =>
        counted(granted(sql, who), drawn),
      );
      expect(Object.keys(a ?? {})).toEqual(["1"]);
      expect(Object.keys(b ?? {})).toEqual(["1"]);
      expect(a?.[1]?.[0]).toBeGreaterThanOrEqual(nine[5]);
      expect(a?.[1]?.[1]).toBeLessThanOrEqual(nine[6]);
      expect(b?.[1]?.[0]).toBeGreaterThanOrEqual(seventeen[5]);
      expect(b?.[1]?.[1]).toBeLessThanOrEqual(seventeen[6]);
      // Staff get the two and nothing of the time between.
      const staff = counted(granted(sql, null, true), drawn);
      expect(staff[1]?.[2]).toBe((a?.[1]?.[2] ?? 0) + (b?.[1]?.[2] ?? 0));
    });
  });

  it("follows a number that is given to somebody else by hand", async () => {
    const drawn = await seed();
    await db((sql) => {
      const before = counted(granted(sql, "t-a"), drawn)[1];
      sql.exec("DELETE FROM hone_numbers WHERE number=9");
      expect(granted(sql, "t-a").figures).toEqual([]);
      sql.exec("UPDATE hone_numbers SET number=9 WHERE person_id='t-b'");
      expect(counted(granted(sql, "t-b"), drawn)[1]).toEqual(before);
    });
  });

  it("corrects the stretch of one moment, and refuses the time between", async () => {
    await seed();
    await db((sql) => {
      const say = (at: number, number = 19) =>
        correctNumber(sql, "t", "game-first", {
          path: 1,
          at,
          number,
          color: 1,
        });
      say(10);
      const rows = numbersOf(sql, "t", "game-first");
      expect(wornOn(rows, 1)).toEqual([19, 17]);
      expect(rows?.filter((r) => r[0] !== 1)).toHaveLength(
        read.filter((r) => ![0, 1].includes(r[0]) && r[1] !== null).length,
      );
      const refusal = "That number can't be changed here.";
      expect(() => say(33)).toThrow(refusal);
      expect(() => say(10, 100)).toThrow(refusal);
      // Neither onto a forgotten sweater nor on its path, in the same words.
      forgetFilm(sql, "t-c", now);
      expect(() => say(10, 22)).toThrow(refusal);
      expect(() =>
        correctNumber(sql, "t", "game-first", {
          ...{ path: 9, at: 31, number: 19, color: 1 },
        }),
      ).toThrow(refusal);
    });
  });

  it("closes the whole shift for somebody left out, whoever asks", async () => {
    const drawn = await seed();
    await db((sql) => {
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('t-a',1)");
      hidden(sql, drawn);
      expect(wornOn(numbersOf(sql, "t", "game-first"), 9)).toEqual([22]);
      // For the making alone it is said, without a number.
      expect(wornOn(numbersForMaking(sql, "t", "game-first"), 1)).toEqual([
        null,
      ]);
      sql.exec("DELETE FROM lineup_excluded");
      expect(wornOn(numbersOf(sql, "t", "game-first"), 1)).toEqual([9, 17]);
    });
  });

  it("takes both numbers out of the table when 17 is forgotten", async () => {
    const drawn = await seed();
    await db((sql) => {
      forgetFilm(sql, "t-b", now);
      hidden(sql, drawn);
      expect(table(sql).filter(([path]) => path === 1)).toEqual([[1, null]]);
      expect(table(sql).filter(([, n]) => n === 22)).toHaveLength(2);
    });
  });
});

describe("whose figures", () => {
  it("are their own for a player, and our team's for staff, also from a Captain's seat", async () => {
    const drawn = await seed();
    await db((sql) => {
      expect(Object.keys(counted(granted(sql, "t-c"), drawn))).toEqual(["8"]);
      const all = Object.keys(counted(granted(sql, null, true), drawn));
      expect(all).toEqual(expect.arrayContaining(["1", "2", "8"]));
      expect(Object.keys(counted(granted(sql, "t-c", true), drawn))).toEqual(
        all,
      );
      expect(granted(sql, null).figures).toEqual([]);
    });
  });

  it("are never one opponent's, not for staff and not for a teammate in the same number", async () => {
    const drawn = await seed();
    await db((sql) => {
      const { numbers } = granted(sql, null, true);
      const carried = carry(drawn.record, drawn.shifts, numbers ?? []);
      expect(carried.of(9, 54)).toMatchObject({ number: 10, color: 6 });
      expect(carried.himself(9, 54)).not.toBeNull();
      for (const grant of [
        granted(sql, null, true),
        granted(sql, "t-d"),
        granted(sql, "t-d", true),
      ])
        for (const { id } of drawn.shifts.filter((s) => s.side === "b"))
          expect(counted(grant, drawn)).not.toHaveProperty(String(id));
      expect(counted(granted(sql, "t-d"), drawn)).toHaveProperty("2");
    });
  });

  it("are nobody's while our color is not known", async () => {
    await seed();
    await db((sql) => {
      for (const same of [0, 1]) {
        colors(sql, "first", same || 0, same || 0);
        expect(granted(sql, null, true).figures).toEqual([]);
        expect(granted(sql, "t-a").figures).toEqual([]);
      }
    });
  });

  it("are not for a viewer without the replay", async () => {
    await seed();
    await db((sql) => {
      const ask = (patch: object, id = "game-first") =>
        recordGrant(sql, { ...viewer("t-a"), ...patch }, id);
      expect(ask({})?.seconds).toBe(3600);
      expect(ask({ teamId: "u" })).toBeUndefined();
      expect(ask({ admin: true })).toBeUndefined();
      expect(ask({}, "first")).toBeUndefined();
      expect(ask({}, "game-other")).toBeUndefined();
    });
  });

  it("do not change when every moment below the bar is nonsense", async () => {
    const drawn = await seed();
    await db((sql) => {
      for (const grant of [granted(sql, null, true), granted(sql, "t-a")]) {
        const all = carry(drawn.record, drawn.shifts, grant.numbers ?? []);
        let changed = 0;
        const nonsense: Carried = {
          ...all,
          of(shift, at) {
            const said = all.of(shift, at);
            if (said.sure !== null && said.sure >= him) return said;
            changed++;
            return { ...said, number: 9, color: 1 };
          },
        };
        expect(counted(grant, drawn, nonsense)).toEqual(
          counted(grant, drawn, all),
        );
        expect(changed).toBeGreaterThan(100);
      }
    });
  });
});

describe("no way back in", () => {
  it("closes the first record of somebody who was forgotten before", async () => {
    const drawn = await seed();
    await db((sql) => {
      sql.exec("DELETE FROM hone_path_films");
      forgetFilm(sql, "t-a", now);
      expect(numbersOf(sql, "t", "game-first")).toBeUndefined();
      expect(writeNumbers(sql, "t", "game-first", read, drawn)).toBe(true);
      hidden(sql, drawn);
    });
  });

  it("keeps a path closed when the record is made again", async () => {
    const drawn = await seed();
    await db((sql) => {
      forgetFilm(sql, "t-a", now);
      // The same numbers from before, and a set in which nobody read the 9.
      for (const rows of [read, read.filter((r) => r !== nine)]) {
        writeNumbers(sql, "t", "game-first", rows, drawn);
        hidden(sql, drawn);
      }
      // Their number on another path.
      writeNumbers(sql, "t", "game-first", [[2, 9, 1, 40, 94, 20, 300]], drawn);
      expect(numbersOf(sql, "t", "game-first")).toEqual([]);
    });
  });

  it("closes a path of their shift that nobody read a number on", async () => {
    const drawn = await seed();
    await db((sql) => {
      const rows = read.filter((r) => r[0] !== 8);
      writeNumbers(sql, "t", "game-first", rows, drawn);
      forgetFilm(sql, "t-c", now);
      expect(table(sql).filter(([p]) => p === 8 || p === 9)).toEqual([
        [8, null],
        [9, null],
      ]);
    });
  });

  it.each(["by hand", "through a merge"])(
    "knows them under a disputed link and under a record joined %s",
    async (how) => {
      const drawn = await seed();
      await db((sql) => {
        sql.exec("UPDATE hone_numbers SET disputed=1");
        sql.exec(
          "INSERT INTO people(id,name,number) VALUES ('old','Goon','9')",
        );
        sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('old',1)");
        expect(wornOn(numbersOf(sql, "t", "game-first"), 1)).toEqual([9, 17]);
        if (how === "by hand")
          sql.exec("UPDATE hone_numbers SET person_id='old' WHERE number=9");
        else sql.exec("UPDATE people SET merged_into='t-a' WHERE id='old'");
        hidden(sql, drawn);
      });
    },
  );

  it.each(["complete", "running"])(
    "closes them in another review of the same game that is %s, and not in another game",
    async (state) => {
      const drawn = await seed();
      await db((sql) => {
        game(sql, "other");
        job(sql, "elsewhere", "other");
        sql.exec(
          "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES ('elsewhere',9,'t-d',0)",
        );
        sql.exec("UPDATE hone_jobs SET active=0 WHERE id='first'");
        job(sql, "again", "first", { state });
        writeNumbers(sql, "t", "game-elsewhere", read, drawn);
        colors(sql, "again", 1, 6);
        if (state === "complete")
          writeNumbers(sql, "t", "game-again", read, drawn);
        forgetFilm(sql, "t-a", now);
        if (state === "running")
          writeNumbers(sql, "t", "game-again", read, drawn);
        hidden(sql, drawn, "game-again");
        expect(wornOn(numbersOf(sql, "t", "game-elsewhere"), 1)).toEqual([
          9, 17,
        ]);
      });
    },
  );

  it("keeps the mark when the film goes and the same game is reviewed again", async () => {
    const drawn = await seed();
    const { HONE_FILM } = env as Env;
    await db((sql) => {
      forgetFilm(sql, "t-a", now);
      sql.exec("UPDATE hone_jobs SET state='withdrawn' WHERE id='first'");
      expect(table(sql)).toEqual([]);
      expect(writeNumbers(sql, "t", "game-first", read, drawn)).toBe(false);
      expect(filmRevision(sql, "t", "game-first")).toBeUndefined();
    });
    for (let i = 0; i < 6; i++)
      await db((_, ctx) => drainReplayCleanup(ctx.storage, HONE_FILM, guildId));
    await db((sql) => {
      job(sql, "again", "first");
      colors(sql, "again", 1, 6);
      expect(writeNumbers(sql, "t", "game-again", read, drawn)).toBe(true);
      hidden(sql, drawn, "game-again");
    });
  });

  it("takes the mark along when the game is joined to another", async () => {
    const drawn = await seed();
    await db((sql) => {
      forgetFilm(sql, "t-a", now);
      game(sql, "kept");
      runGameMerged(sql, "first", "kept", now);
      sql.exec("DELETE FROM games WHERE id='first'");
      expect(sql.exec("SELECT film,number FROM hone_forgotten").one()).toEqual({
        ...{ film: "game-kept", number: 9 },
      });
      writeNumbers(sql, "t", "game-first", read, drawn);
      expect(wornOn(numbersOf(sql, "t", "game-first"), 1)).toEqual([]);
      sql.exec("DELETE FROM games WHERE id='kept'");
      expect(sql.exec("SELECT * FROM hone_forgotten").toArray()).toEqual([]);
    });
  });

  it("tells a running piece of work that its film changed", async () => {
    await seed();
    await db((sql) => {
      const state = () => filmRevision(sql, "t", "game-first");
      const before = state();
      expect(state()).toBe(before);
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('t-c',1)");
      const out = state();
      expect(out).not.toBe(before);
      sql.exec("DELETE FROM lineup_excluded");
      forgetFilm(sql, "t-a", now);
      const forgotten = state();
      expect([before, out]).not.toContain(forgotten);
      sql.exec("UPDATE hone_jobs SET revision=revision+1 WHERE id='first'");
      expect([before, out, forgotten]).not.toContain(state());
    });
  });
});

describe("recordings of a day", () => {
  const day = "2030-01-08";
  const recorded = (id: string): ScrimmageReport => {
    const { video, skaters, ...report } = scrimmageFixture(day);
    return {
      ...report,
      video: { ...video, follow: { id, start: 12 } },
      skaters: skaters.map((s, i) => ({ ...s, number: i ? 17 : 9 })),
    };
  };
  const [blue, again, white] = ["blue01", "blue02", "white1"].map(recorded) as [
    ScrimmageReport,
    ScrimmageReport,
    ScrimmageReport,
  ];
  const folder = (report: ScrimmageReport, team = "t") =>
    filmOf(historyPrefix(guildId, team, report));
  const importDay = (sql: SqlStorage, report: ScrimmageReport, team = "t") =>
    sql.exec(
      "INSERT OR REPLACE INTO hone_scrimmages(team_id,local_date,report) VALUES (?,?,?)",
      ...[team, day, JSON.stringify(report)],
    );
  /** Two teams on one day, each with somebody in 9. */
  async function twoTeams() {
    const drawn = await seed();
    await db((sql) => {
      seedTeam(sql, "u", "q");
      for (const [team, report] of [
        ["t", blue],
        ["u", white],
      ] as const) {
        importDay(sql, report, team);
        for (const [number, n] of [
          [9, "a"],
          [17, "b"],
        ]) {
          sql.exec(
            "INSERT INTO hone_scrimmage_links(team_id,local_date,number,person_id) VALUES (?,?,?,?)",
            ...[team, day, number as number, `${team}-${n}`],
          );
          sql.exec(
            "INSERT OR REPLACE INTO hone_scrimmage_colors(team_id,local_date,number,color) VALUES (?,?,?,1)",
            ...[team, day, number as number],
          );
        }
        expect(writeNumbers(sql, team, folder(report, team), read, drawn)).toBe(
          true,
        );
      }
    });
    return drawn;
  }

  it("gives a player their own figures there, and staff everybody's", async () => {
    const drawn = await twoTeams();
    await db((sql) => {
      const ask = (who: string | null, staff = false) =>
        counted(
          recordGrant(
            sql,
            viewer(who, staff),
            `scrimmage-${day}`,
          ) as RecordGrant,
          drawn,
        );
      expect(Object.keys(ask("t-a"))).toEqual(["1"]);
      expect(ask("t-a")[1]?.[1]).toBeLessThanOrEqual(nine[6]);
      expect(Object.keys(ask("t-c"))).toEqual([]);
      expect(Object.keys(ask(null, true))).toEqual(
        expect.arrayContaining(["1", "2", "9"]),
      );
    });
  });

  it("closes the film they were in, and not the other team's of that day", async () => {
    await twoTeams();
    await db((sql) => {
      forgetFilm(sql, "t-a", now);
      expect(wornOn(numbersOf(sql, "t", folder(blue)), 1)).toEqual([]);
      expect(wornOn(numbersOf(sql, "u", folder(white, "u")), 1)).toEqual([
        9, 17,
      ]);
    });
  });

  it("never gives one recording's numbers to another of the same day", async () => {
    const drawn = await twoTeams();
    await db((sql) => {
      importDay(sql, again);
      expect(numbersOf(sql, "t", folder(blue))).toBeUndefined();
      expect(numbersOf(sql, "t", folder(again))).toBeUndefined();
      expect(writeNumbers(sql, "t", folder(blue), read, drawn)).toBe(false);
      expect(writeNumbers(sql, "t", folder(again), read, drawn)).toBe(true);
      expect(numbersOf(sql, "u", folder(white, "u"))).toBeDefined();
      sql.exec("DELETE FROM hone_scrimmages WHERE team_id='t'");
      expect(numbersOf(sql, "t", folder(again))).toBeUndefined();
    });
  });

  it.each(["before", "after"])(
    "closes somebody who is tied to it by the league's roster alone, forgotten %s the record",
    async (when) => {
      const drawn = await twoTeams();
      await db((sql) => {
        sql.exec("DELETE FROM hone_scrimmage_links WHERE person_id='t-a'");
        sql.exec(
          "INSERT INTO hone_scrimmage_roster(team_id,local_date,number,slot) VALUES ('t',?,9,json_array('p','l','s','mine-t','ref-t-a'))",
          day,
        );
        if (when === "before") sql.exec("DELETE FROM hone_path_films");
        forgetFilm(sql, "t-a", now);
        if (when === "before")
          writeNumbers(sql, "t", folder(blue), read, drawn);
        expect(wornOn(numbersOf(sql, "t", folder(blue)), 1)).toEqual([]);
      });
    },
  );
});

describe("the table", () => {
  it("takes no rows out of form, and keeps those it has", async () => {
    const drawn = await seed();
    await db((sql) => {
      const before = table(sql);
      for (const bad of [
        [99, 9, 1, 5, 90, 60, 70],
        [1, 100, 1, 5, 90, 60, 70],
        [1, 9, 17, 5, 90, 60, 70],
        [1, 9, 1, 5, 101, 60, 70],
        [1, 9, 1, 5, 90, 40, 70],
        [1, 9, 1, 5, 90, 70, 60],
      ] as NumberRow[])
        expect(() =>
          writeNumbers(sql, "t", "game-first", [bad], drawn),
        ).toThrow("Not the numbers of a record");
      expect(table(sql)).toEqual(before);
    });
  });

  it("has no row of an opponent's scouting film", async () => {
    const drawn = await seed();
    await db((sql) => {
      sql.exec("UPDATE hone_jobs SET level='deep' WHERE id='first'");
      expect(writeNumbers(sql, "t", "game-first", read, drawn)).toBe(false);
    });
  });

  // 0096 of the core list reached servers first.
  it.each([
    ["new", undefined, true],
    ["at 0094", "team-0094-forgotten-film", false],
    ["that already has 0096", "team-0094-forgotten-film", true],
  ])("comes to a server %s", async (name, last, later) => {
    await runInDurableObject(
      namespace().getByName(`numbers-step ${name}`),
      async (_, { storage }) => {
        const { sql } = storage;
        await storage.deleteAll();
        const until = (n?: string) =>
          TEAM_SCHEMA_MIGRATIONS.slice(
            0,
            n ? TEAM_SCHEMA_MIGRATIONS.findIndex((s) => s.name === n) + 1 : 0,
          );
        const core = CORE_MIGRATIONS.filter(
          (s) => later || !s.name.startsWith("core-0096"),
        );
        expect(core.some((s) => s.name.startsWith("core-0096"))).toBe(later);
        runMigrations(storage, core);
        runMigrations(storage, until(last), "team");
        if (last) {
          sql.exec("INSERT INTO teams(id,name) VALUES ('t','Ours')");
          game(sql, "first");
          job(sql, "one", "first");
          job(sql, "two", "first");
          for (const film of ["game-one", "game-two", "scrimmage-x"])
            sql.exec(
              "INSERT INTO hone_forgotten(team_id,film,number,color,at) VALUES ('t',?,9,1,1)",
              film,
            );
        }
        runMigrations(storage, CORE_MIGRATIONS);
        runMigrations(storage, TEAM_SCHEMA_MIGRATIONS, "team");
        expect(
          sql
            .exec(
              "SELECT 1 FROM _migrations WHERE name IN ('core-0096-server-deletion','team-0095-film-numbers')",
            )
            .toArray(),
        ).toHaveLength(2);
        expect(table(sql)).toEqual([]);
        expect(
          sql.exec("SELECT film FROM hone_forgotten ORDER BY film").toArray(),
        ).toEqual(
          last ? [{ film: "game-first" }, { film: "scrimmage-x" }] : [],
        );
      },
    );
  });
});

describe("the same player over shifts", () => {
  it("joins a number in one color, and nobody who is on the ice twice", async () => {
    const { record, shifts } = await opened();
    const groups = (rows: NumberRow[], all = shifts) =>
      samePlayer(carry(record, all, rows), all).map((ids) => [...ids].sort());
    // 10 on one side is not 10 on the other.
    expect(groups(read)).toEqual(expect.arrayContaining([[2], [8], [9]]));
    const blue = read.map((r) =>
      r[0] === 11 ? (r.with(2, 1) as NumberRow) : r,
    );
    expect(groups(blue)).toContainEqual([2, 9]);
    // Somebody else in 10 at the same time: the one it was read on most keeps it, and none when that is not clear.
    const twice: NumberRow[] = [
      ...blue.filter((r) => r[0] !== 4),
      [4, 10, 1, 50, 94, 110, 400],
    ];
    expect(groups(twice).flat()).not.toContain(2);
    expect(groups(twice).flat()).not.toContain(4);
    const side = shifts.map((s) => (s.id === 4 ? { ...s, side: "a" } : s));
    const ours = groups(twice, side as Shift[]).flat();
    expect(ours).toContain(4);
    expect(ours).not.toContain(2);
  });
});
