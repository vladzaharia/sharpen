import { env, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { CORE_MIGRATIONS, runMigrations } from "../src/core/migrations";
import type { Env } from "../src/env";
import { forgetFilm } from "../src/team/coaching/forget";
import {
  assignIceJersey,
  claimIceJersey,
  releaseIceJersey,
} from "../src/team/coaching/people";
import { carry, him, type NumberRow } from "../src/team/coaching/record/carry";
import { changeNumber, numberFixes } from "../src/team/coaching/record/fixes";
import {
  type Answer,
  type Head,
  headKey,
  type Loaded,
  type PartName,
  type PathRow,
  recordKey,
  type Shift,
  unpackPart,
} from "../src/team/coaching/record/form";
import {
  figuresOf,
  type RecordGrant,
  recordGrant,
  toldBy,
} from "../src/team/coaching/record/grant";
import { openRecord } from "../src/team/coaching/record/judge";
import {
  checkLate,
  type Fix,
  filmOf,
  filmRevision,
  fixesOf,
  initNumberFixes,
  numbersForMaking,
  numbersOf,
  putFix,
  readChanged,
  readOf,
  waitingOf,
  writeNumbers,
} from "../src/team/coaching/record/numbers";
import { Busy } from "../src/team/coaching/record/places";
import { drainReplayCleanup } from "../src/team/coaching/replay-cleanup";
import { historyPrefix, replayLocation } from "../src/team/coaching/replays";
import type { ScrimmageReport } from "../src/team/coaching/scrimmage-types";
import { runGameMerged } from "../src/team/league/game-merged";
import { DEFAULT_CHOICES, linkAccount, unlinkAccount } from "../src/team/merge";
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
    answers: loaded.answers?.[0] as Answer[],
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
  ...{ teamId: "t", guildId, userId, now, admin: false, review: false },
  ...{ staff, personId: personId ?? undefined },
});
const granted = (
  sql: SqlStorage,
  who: string | null,
  staff = false,
  id = "game-first",
) => recordGrant(sql, viewer(who, staff), id) as RecordGrant;
const readers = (grant: RecordGrant, { record, shifts, paths }: Drawn) =>
  figuresOf(grant, record, shifts, head.sides, paths);
/** The moments of each shift that count for a viewer: the first, the last and how many. */
function counted(grant: RecordGrant, drawn: Drawn) {
  const { shifts } = drawn;
  const { figure } = readers(grant, drawn);
  const out: Record<number, [first: number, last: number, many: number]> = {};
  for (const { id } of shifts)
    for (let m = 0; m < head.seconds * 10; m++)
      if (figure(id, m / 10)) {
        const some = out[id];
        out[id] = some ? [some[0], m, some[2] + 1] : [m, m, 1];
      }
  return out;
}
const whose = (grant: RecordGrant, drawn: Drawn) =>
  Object.keys(counted(grant, drawn));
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

  it("writes no number of somebody left out, and has it again once they are back and it is read anew", async () => {
    const drawn = await seed();
    await db((sql) => {
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('t-a',1)");
      writeNumbers(sql, "t", "game-first", read, drawn);
      expect(table(sql).filter(([path]) => path === 1)).toEqual([[1, null]]);
      sql.exec("DELETE FROM lineup_excluded");
      expect(wornOn(numbersOf(sql, "t", "game-first"), 1)).toEqual([]);
      writeNumbers(sql, "t", "game-first", read, drawn);
      expect(wornOn(numbersOf(sql, "t", "game-first"), 1)).toEqual([9, 17]);
    });
  });

  // 9 goes off and somebody comes on who is then followed on the same path.
  it("has nobody for a stored answer whose path was closed since", async () => {
    const drawn = await seed();
    const [answer] = drawn.answers as [Answer];
    await db((sql) => {
      writeNumbers(sql, "t", "game-first", read, drawn);
      // The answer names a path and a moment. Who that is is read now.
      const who = () =>
        carry(
          drawn.record,
          drawn.shifts,
          numbersOf(sql, "t", "game-first") ?? [],
        ).at(answer.path, answer.at / 10).number;
      expect(who()).toBe(9);
      forgetFilm(sql, "t-a", now);
      expect(who()).toBeNull();
    });
  });

  it("tells no number of a shift that touches a closed path", async () => {
    const drawn = await seed();
    const [first, , ...rest] = drawn.shifts as [Shift, Shift, ...Shift[]];
    const shifts: Shift[] = [
      { ...first, off: 450, parts: [[1, 50, 450]] },
      {
        ...{ ...first, id: 20, on: 0 },
        parts: [
          [2, 0, 350],
          [1, 490, 690],
        ],
      },
      ...rest,
    ];
    await db((sql) => {
      const rows = read.filter((r) => r !== seventeen);
      writeNumbers(sql, "t", "game-first", rows, { ...drawn, shifts });
      expect(wornOn(numbersOf(sql, "t", "game-first"), 2)).toEqual([10]);
      forgetFilm(sql, "t-a", now);
      // The table goes no further than their own shift. A reader does: 10 would be carried onto the closed path.
      expect(table(sql).filter(([path]) => path < 3)).toEqual([
        [1, null],
        [2, 10],
      ]);
      expect(wornOn(numbersOf(sql, "t", "game-first"), 2)).toEqual([]);
      expect(wornOn(numbersOf(sql, "t", "game-first"), 9)).toEqual([22]);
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
      expect(all).toEqual(["1", "5", "8"]);
      expect(Object.keys(counted(granted(sql, "t-c", true), drawn))).toEqual(
        all,
      );
      expect(granted(sql, null).figures).toEqual([]);
    });
  });

  it("are never one opponent's, not for staff and not for a teammate in the same number", async () => {
    const drawn = await seed();
    await db((sql) => {
      // Without the second 10 of ours, on path 10.
      const rows = read.filter((r) => r[0] !== 10);
      writeNumbers(sql, "t", "game-first", rows, drawn);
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

  it("are not for a clip, nor for a film of which only the master is kept, is not out or is switched off", async () => {
    await seed();
    await db((sql) => {
      const ask = (id = "game-first") =>
        recordGrant(sql, viewer("t-a"), id)?.seconds;
      sql.exec(
        `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
          VALUES ('cut','first','cut','rink',1,5,3,95,?)`,
        now + 86_400,
      );
      sql.exec(
        `INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at)
          VALUES ('cut','home','touch',1,0.98,9,3)`,
      );
      // They may see the clip, and still nothing of the record.
      expect(
        replayLocation(sql, viewer("t-a"), "cut", () => undefined),
      ).toBeDefined();
      expect(ask("cut")).toBeUndefined();
      const [kept] = sql
        .exec<{ coverage: string }>("SELECT coverage FROM hone_jobs")
        .toArray();
      for (const change of [
        "coverage=json_set(coverage,'$.replay.master',json('true'))",
        "coverage=json_remove(coverage,'$.replay')",
        "active=0",
        "state='running'",
        "ends_at=NULL",
      ]) {
        expect(ask()).toBe(3600);
        sql.exec(`UPDATE hone_jobs SET ${change} WHERE id='first'`);
        expect(ask()).toBeUndefined();
        sql.exec(
          "UPDATE hone_jobs SET coverage=?,active=1,state='complete',ends_at=starts_at+3600 WHERE id='first'",
          kept?.coverage ?? "",
        );
      }
      expect(ask()).toBe(3600);
      for (const off of ["enabled", "plus_granted", "plus_enabled"]) {
        sql.exec(`UPDATE team_hone SET ${off}=0`);
        expect(ask()).toBeUndefined();
        sql.exec(`UPDATE team_hone SET ${off}=1`);
      }
    });
  });

  it("have no moment below the bar", async () => {
    const drawn = await seed();
    await db((sql) => {
      const at = (sure: number) => {
        writeNumbers(
          sql,
          "t",
          "game-first",
          read.map((r) => (r === nine ? (r.with(4, sure) as NumberRow) : r)),
          drawn,
        );
        return whose(granted(sql, "t-a"), drawn);
      };
      expect(at(him)).toEqual(["1"]);
      expect(at(him - 1)).toEqual([]);
    });
  });

  // Whoever puts a teammate's number in their profile does not become them.
  it("follow the number of that game's sheet, never the one in the profile", async () => {
    const drawn = await seed();
    await db((sql) => {
      const before = counted(granted(sql, "t-a"), drawn);
      sql.exec("UPDATE people SET number='9' WHERE id IN ('t-c','t-b')");
      sql.exec("UPDATE people SET number='22' WHERE id='t-a'");
      expect(counted(granted(sql, "t-a"), drawn)).toEqual(before);
      expect(whose(granted(sql, "t-c"), drawn)).toEqual(["8"]);
      expect(counted(granted(sql, "t-b"), drawn)[1]?.[0]).toBeGreaterThan(
        nine[6],
      );
    });
  });

  // Ours is 1, theirs 6. Set by staff as ours and theirs, then what was read on each side.
  it.each<[string, number, number, ["home" | "away", number][], boolean]>([
    ["staff set ours alone", 1, 0, [], true],
    ["staff set ours, whatever was read", 1, 6, [["home", 6]], true],
    ["staff set theirs alone", 0, 6, [], false],
    ["both are set the same, whatever was read", 1, 1, [["home", 1]], false],
    ["one color was read on us", 0, 0, [["home", 1]], true],
    [
      "one was read on each side",
      0,
      0,
      [
        ["home", 1],
        ["away", 6],
      ],
      true,
    ],
    ["it was read on them alone", 0, 0, [["away", 1]], false],
    [
      "it was read on both",
      0,
      0,
      [
        ["home", 1],
        ["away", 1],
      ],
      false,
    ],
    [
      "two were read on us",
      0,
      0,
      [
        ["home", 1],
        ["home", 6],
      ],
      false,
    ],
    ["it was read on us, but set for them", 0, 1, [["home", 1]], false],
    ["it was read on us, and another set for them", 0, 6, [["home", 1]], true],
  ])("ask for our color: %s", async (_, ours, theirs, seen, known) => {
    const drawn = await seed();
    await db((sql) => {
      colors(sql, "first", ours, theirs);
      for (const [i, [side, color]] of seen.entries()) {
        sql.exec(
          `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
            VALUES (?1,'first',?1,'rink',1,5,3,95,?2)`,
          `cut-${i}`,
          now + 86_400,
        );
        sql.exec(
          `INSERT INTO hone_reads(clip,side,metric,observed,confidence,at,jersey_points)
            VALUES (?,?,'touch',1,0.95,3,json_object('color',?))`,
          ...[`cut-${i}`, side, color],
        );
      }
      expect(whose(granted(sql, "t-a"), drawn)).toEqual(known ? ["1"] : []);
      expect(whose(granted(sql, null, true), drawn).includes("1")).toBe(known);
      // The other way round when we were the visitors, and never without a side.
      sql.exec(
        "UPDATE hone_reads SET side=CASE side WHEN 'home' THEN 'away' ELSE 'home' END",
      );
      sql.exec(
        "UPDATE hone_jobs SET our_side='away',home_ref=away_ref,away_ref=home_ref,home_name=away_name,away_name=home_name",
      );
      colors(sql, "first", theirs, ours);
      expect(whose(granted(sql, "t-a"), drawn)).toEqual(known ? ["1"] : []);
      sql.exec("UPDATE hone_jobs SET our_side=NULL");
      expect(granted(sql, null, true)).toBeUndefined();
    });
  });

  // 10 is on shift 2, and at 12.5 somebody else in 10 is on path 10.
  it("are nobody's while two wear the same, however often either was read", async () => {
    const drawn = await seed();
    await db((sql) => {
      const { theirs, players } = readers(granted(sql, "t-d"), drawn);
      expect([theirs(2, 13), theirs(10, 13), players]).toEqual([
        ...[false, false],
        [],
      ]);
      // 9 on path 1, and all along on another shift of ours.
      const rows = read.map(
        (r): NumberRow => (r[0] === 2 ? [2, 9, 1, 40, 94, 20, 300] : r),
      );
      writeNumbers(sql, "t", "game-first", rows, drawn);
      expect(whose(granted(sql, "t-a"), drawn)).toEqual([]);
      const staff = counted(granted(sql, null, true), drawn);
      expect(Object.keys(staff)).toEqual(["1", "5", "8"]);
      expect(staff[1]?.[0]).toBeGreaterThanOrEqual(seventeen[5]);
    });
  });

  // Shift 2 is one in 9 up to 35.0. The 9 of shift 1 is on the ice with them, unless they only came on after that.
  it.each<[string, number, number, [number: number, color: number]?]>([
    ["in the middle of it", 100, 140],
    ["after it, in the shift that began during it", 360, 440],
    ["after it, and another number before in that shift", 360, 440, [17, 1]],
    ["after it, and the other side's 9 before in that shift", 360, 440, [9, 6]],
  ])(
    "are nobody's while two are on the ice in one sweater: read %s",
    async (_, first, last, before) => {
      const drawn = await seed();
      await db((sql) => {
        const rows: NumberRow[] = [
          [1, 9, 1, 3, 94, first, last],
          [2, 9, 1, 40, 94, 20, 300],
          seventeen,
        ];
        if (before) rows.push([1, ...before, 9, 94, 60, 200]);
        writeNumbers(sql, "t", "game-first", rows, drawn);
        expect(whose(granted(sql, "t-a"), drawn)).toEqual(
          before ? ["1", "2"] : [],
        );
      });
    },
  );

  it("are not carried from one color to the other on a path", async () => {
    const drawn = await seed();
    await db((sql) => {
      const rows = read.map((r) =>
        r === seventeen ? (r.with(1, 9).with(2, 6) as NumberRow) : r,
      );
      writeNumbers(sql, "t", "game-first", rows, drawn);
      for (const seen of [
        counted(granted(sql, "t-a"), drawn),
        counted(granted(sql, null, true), drawn),
      ])
        expect(seen[1]?.[1]).toBeLessThanOrEqual(nine[6]);
    });
  });
});

describe("a session where the team plays itself", () => {
  type Print = [person: string, number: number, color: number];
  /** Who confirmed which sweater. */
  function dress(sql: SqlStorage, id: string, prints: Print[]) {
    sql.exec("DELETE FROM hone_numbers WHERE job=?", id);
    for (const [person, number, color] of prints)
      sql.exec(
        "INSERT INTO hone_numbers(job,number,color,person_id,goalie) VALUES (?,?,?,?,0)",
        ...[id, number, color, person],
      );
    sql.exec(
      "UPDATE hone_jobs SET request=json_patch(request,?) WHERE id=?",
      JSON.stringify({
        assignment: {
          numbers: prints.map(([, number, color]) => ({
            ...{ number, color, goalie: false },
          })),
        },
      }),
      id,
    );
  }
  /** Stick & Puck has a session and no game. */
  const openIce = (sql: SqlStorage) => {
    const session = "a".repeat(32);
    const away = JSON.stringify(["ice", session]);
    sql.exec(
      `UPDATE hone_jobs SET game_id=NULL,home_ref=json_array('local','t'),away_ref=?1,fixture=json_array(?1),
        request=json_patch(request,?2)`,
      away,
      JSON.stringify({
        ...{ sessionId: session, sessionKind: "stick-puck", feeds: [] },
        ...{ sessionStart: start, sessionEnd: start + 3600 },
        recording: { view: "pano", venue: "Rink", surface: "One" },
        assignment: { expectedSide: "home" },
      }),
    );
  };
  const prints: Print[] = [
    ["t-a", 9, 1],
    ["t-b", 17, 1],
    ["t-c", 22, 1],
    ["t-d", 10, 6],
  ];
  async function skate(kind: string) {
    const drawn = await seed(kind);
    await db((sql) => {
      dress(sql, "first", prints);
      if (kind === "practice") openIce(sql);
    });
    return drawn;
  }

  it.each(["scrimmage", "practice"])(
    "gives a player themself, by number and color, and staff the team's own people in both, at a %s",
    async (kind) => {
      const drawn = await skate(kind);
      await db((sql) => {
        expect(whose(granted(sql, "t-a"), drawn)).toEqual(["1"]);
        // 10 in the other color is somebody else, whom nobody on the team said they are.
        expect(whose(granted(sql, "t-d"), drawn)).toEqual(["9"]);
        expect(whose(granted(sql, null, true), drawn)).toEqual(["1", "8", "9"]);
        expect(whose(granted(sql, "t-e"), drawn)).toEqual([]);
        // A guest is on their own for staff.
        sql.exec("DELETE FROM team_players WHERE person_id='t-d'");
        expect(whose(granted(sql, null, true), drawn)).toEqual(["1", "8"]);
        expect(whose(granted(sql, "t-d"), drawn)).toEqual(["9"]);
      });
    },
  );

  // The other one is a guest, or nobody who told us: only the film says that there are two.
  it.each(["scrimmage", "practice"])(
    "gives a player nothing of somebody else in their sweater, at a %s",
    async (kind) => {
      const drawn = await skate(kind);
      await db((sql) => {
        for (const reads of [10, 90]) {
          writeNumbers(
            ...[sql, "t", "game-first"],
            [nine, [2, 9, 1, reads, 94, 20, 350], seventeen],
            drawn,
          );
          for (const grant of [
            granted(sql, "t-a"),
            granted(sql, "t-a", true),
          ]) {
            const seen = counted(grant, drawn);
            expect(seen).not.toHaveProperty("2");
            expect(seen[1]?.[0] ?? seventeen[5]).toBeGreaterThan(nine[6]);
          }
          expect(whose(granted(sql, "t-a"), drawn)).toEqual([]);
        }
        // In the other color they are not in one sweater.
        const rows: NumberRow[] = [nine, [2, 9, 6, 10, 94, 20, 350]];
        writeNumbers(sql, "t", "game-first", rows, drawn);
        expect(whose(granted(sql, "t-a"), drawn)).toEqual(["1"]);
      });
    },
  );

  it("gives nobody the figures of a sweater that two confirmed", async () => {
    const drawn = await skate("scrimmage");
    await db((sql) => {
      const both = () => [
        whose(granted(sql, "t-a"), drawn),
        counted(granted(sql, null, true), drawn)[1]?.[0],
      ];
      const alone = both();
      expect(alone).toEqual([["1"], expect.any(Number)]);
      expect(alone[1]).toBeLessThan(nine[6]);
      // The other one said so in another review of the same session.
      job(sql, "again", "first", { kind: "scrimmage", state: "running" });
      dress(sql, "again", [["t-d", 9, 1]]);
      const [mine, first] = both();
      expect(mine).toEqual([]);
      expect(first).toBeGreaterThan(nine[6]);
      // Another color is another sweater, and what was withdrawn or is disputed counts no more.
      dress(sql, "again", [["t-d", 9, 6]]);
      expect(both()).toEqual(alone);
      dress(sql, "again", [["t-d", 9, 1]]);
      expect(both()).not.toEqual(alone);
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE job='again'");
      expect(both()).toEqual(alone);
      sql.exec("UPDATE hone_numbers SET disputed=0 WHERE job='again'");
      sql.exec("UPDATE hone_jobs SET state='failed' WHERE id='again'");
      expect(both()).toEqual(alone);
      // In the same review: once in a known color, once from before colors were noted.
      sql.exec(
        "UPDATE hone_numbers SET number=9,color=0 WHERE job='first' AND person_id='t-d'",
      );
      expect(both()[0]).toEqual([]);
    });
  });

  // The color that was confirmed can be another than the one that was read.
  it.each([
    ["left out", "scrimmage"],
    ["left out", "practice"],
    ["forgotten", "scrimmage"],
    ["forgotten", "practice"],
  ])(
    "closes the number of somebody %s in every color, at a %s",
    async (how, kind) => {
      const drawn = await skate(kind);
      await db((sql) => {
        dress(sql, "first", [["t-a", 9, 6], ...prints.slice(1)]);
        expect(wornOn(numbersOf(sql, "t", "game-first"), 1)).toEqual([9, 17]);
        if (how === "forgotten") forgetFilm(sql, "t-a", now);
        else
          sql.exec(
            "INSERT INTO lineup_excluded(person_id,at) VALUES ('t-a',1)",
          );
        expect(wornOn(numbersOf(sql, "t", "game-first"), 1)).toEqual([]);
        expect(whose(granted(sql, null, true), drawn)).toEqual(["8", "9"]);
      });
    },
  );

  const review = (sql: SqlStorage) =>
    sql
      .exec<{ id: string; request: string }>("SELECT id,request FROM hone_jobs")
      .one();
  const gives = (sql: SqlStorage, person: string) =>
    releaseIceJersey(sql, person, review(sql), 9, 1);
  const takes = (sql: SqlStorage, person: string) => {
    sql.exec("DELETE FROM hone_numbers WHERE person_id=?", person);
    claimIceJersey(sql, person, review(sql), 9, 1);
  };
  const gaveUp = (sql: SqlStorage) =>
    sql
      .exec(
        "SELECT value->>'$.released' who FROM hone_jobs,json_each(request,'$.assignment.numbers') WHERE value->>'$.number'=9",
      )
      .one().who;
  // At open ice a player says themself which sweater is theirs.
  it("gives a player the figures back when they take the same sweater again", async () => {
    const drawn = await skate("practice");
    await db((sql) => {
      const before = counted(granted(sql, "t-a"), drawn);
      expect(Object.keys(before)).toEqual(["1"]);
      for (const _ of [1, 2]) {
        gives(sql, "t-a");
        expect(gaveUp(sql)).toBe("t-a");
        expect(whose(granted(sql, "t-a"), drawn)).toEqual([]);
        takes(sql, "t-a");
        expect(gaveUp(sql)).toBeNull();
        expect(counted(granted(sql, "t-a"), drawn)).toEqual(before);
      }
    });
  });

  it("gives nobody the figures of a sweater that two people took, also not the first of them", async () => {
    const drawn = await skate("practice");
    await db((sql) => {
      gives(sql, "t-a");
      takes(sql, "t-d");
      expect(gaveUp(sql)).toBe(1);
      gives(sql, "t-d");
      expect(gaveUp(sql)).toBe(1);
      for (const person of ["t-a", "t-d"]) {
        takes(sql, person);
        expect(whose(granted(sql, person), drawn)).toEqual([]);
        gives(sql, person);
      }
    });
  });

  const puts = (sql: SqlStorage, person: string | null) =>
    assignIceJersey(sql, person, review(sql), 9, 1, { id: userId, at: now });
  it("gives the figures to whom a Captain names after two people took a sweater, and to nobody else", async () => {
    const drawn = await skate("practice");
    await db((sql) => {
      // Their own 17 is on this path too.
      sql.exec("DELETE FROM hone_numbers WHERE person_id='t-b'");
      const before = counted(granted(sql, "t-a"), drawn);
      gives(sql, "t-a");
      takes(sql, "t-d");
      expect(whose(granted(sql, "t-d"), drawn)).toEqual([]);
      // The one who has it now, somebody else, and the first of them again.
      for (const person of ["t-d", "t-b", "t-a"]) {
        sql.exec("DELETE FROM hone_numbers WHERE person_id=?", person);
        puts(sql, person);
        expect(gaveUp(sql)).toBeNull();
        expect(counted(granted(sql, person), drawn)).toEqual(before);
        for (const none of ["t-a", "t-b", "t-d"].filter((p) => p !== person))
          expect(whose(granted(sql, none), drawn)).toEqual([]);
      }
      // Nobody: whoever takes it now gets nothing until a Captain names them.
      puts(sql, null);
      expect(whose(granted(sql, "t-a"), drawn)).toEqual([]);
      takes(sql, "t-a");
      expect(whose(granted(sql, "t-a"), drawn)).toEqual([]);
    });
  });

  it.each(["left out", "forgotten"])(
    "gives somebody %s nothing, whoever puts them on a sweater",
    async (how) => {
      const drawn = await skate("practice");
      await db((sql) => {
        if (how === "forgotten") forgetFilm(sql, "t-a", now);
        else
          sql.exec(
            "INSERT INTO lineup_excluded(person_id,at) VALUES ('t-a',1)",
          );
        puts(sql, "t-a");
        const grant = recordGrant(sql, viewer("t-a"), "game-first");
        expect(grant ? whose(grant, drawn) : []).toEqual([]);
      });
    },
  );

  it.each(["left out", "forgotten"])(
    "gives somebody %s nothing when they take their sweater again",
    async (how) => {
      const drawn = await skate("practice");
      await db((sql) => {
        gives(sql, "t-a");
        if (how === "forgotten") forgetFilm(sql, "t-a", now);
        else
          sql.exec(
            "INSERT INTO lineup_excluded(person_id,at) VALUES ('t-a',1)",
          );
        expect(gaveUp(sql)).toBe(how === "forgotten" ? 1 : "t-a");
        takes(sql, "t-a");
        const grant = recordGrant(sql, viewer("t-a"), "game-first");
        expect(grant ? whose(grant, drawn) : []).toEqual([]);
        // Path 1 goes on as somebody else's 17.
        const team = counted(granted(sql, null, true), drawn);
        expect(team[1]?.[0] ?? seventeen[5]).toBeGreaterThan(nine[6]);
      });
    },
  );

  it.each([
    ["withdrawn", "state='withdrawn'"],
    ["not published", "state='failed',active=0,coverage=NULL"],
  ])(
    "no longer says who gave up a sweater or gave it to somebody once the film is %s",
    async (_, set) => {
      await skate("practice");
      await db((sql) => {
        puts(sql, "t-a");
        gives(sql, "t-a");
        sql.exec("UPDATE hone_jobs SET revision=revision+1");
        expect(gaveUp(sql)).toBe("t-a");
        expect(review(sql).request).toContain(userId);
        sql.exec(`UPDATE hone_jobs SET ${set}`);
        expect(gaveUp(sql)).toBe(1);
        expect(review(sql).request).not.toMatch(/t-a|"by"/);
        expect(review(sql).request).not.toContain(userId);
      });
    },
  );

  it("opens nothing to whoever takes a sweater that somebody gave up", async () => {
    const drawn = await skate("practice");
    await db((sql) => {
      expect(whose(granted(sql, "t-a"), drawn)).toEqual(["1"]);
      gives(sql, "t-a");
      takes(sql, "t-d");
      expect(whose(granted(sql, "t-d"), drawn)).toEqual([]);
      expect(whose(granted(sql, "t-c"), drawn)).toEqual(["8"]);
      expect(counted(granted(sql, null, true), drawn)[1]?.[0]).toBeGreaterThan(
        nine[6],
      );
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

  it("closes them in numbers that were read before they asked and are written after", async () => {
    const drawn = await seed();
    await db((sql) => {
      const before = filmRevision(sql, "t", "game-first");
      const rows = numbersForMaking(sql, "t", "game-first") ?? [];
      expect(wornOn(rows, 1)).toEqual([9, 17]);
      forgetFilm(sql, "t-a", now);
      expect(filmRevision(sql, "t", "game-first")).not.toBe(before);
      // Whoever does not ask in between writes nothing about them either.
      expect(writeNumbers(sql, "t", "game-first", rows, drawn)).toBe(true);
      expect(table(sql).filter(([path]) => path === 1)).toEqual([[1, null]]);
      hidden(sql, drawn);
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
      // 10 and 22 are nobody's who was linked to that day.
      expect(Object.keys(ask(null, true))).toEqual(["1"]);
      expect(ask(null, true)[1]?.[1]).toBeGreaterThan(nine[6]);
      // Somebody who left the team is still themself, and no longer staff's.
      sql.exec("DELETE FROM team_players WHERE person_id='t-b'");
      expect(ask(null, true)[1]?.[1]).toBeLessThanOrEqual(nine[6]);
      expect(Object.keys(ask("t-b"))).toEqual(["1"]);
    });
  });

  // Theirs was never noted, and somebody else in 9 was read on the other side.
  it("gives nobody figures in a sweater whose color was not noted", async () => {
    const drawn = await twoTeams();
    await db((sql) => {
      const ask = (staff = false) =>
        whose(granted(sql, "t-a", staff, `scrimmage-${day}`), drawn);
      const rows = read.flatMap((r) =>
        r[0] === 11 ? [r.with(1, 9) as NumberRow] : [],
      );
      writeNumbers(sql, "t", folder(blue), rows, drawn);
      expect(ask()).toEqual([]);
      sql.exec("DELETE FROM hone_scrimmage_colors WHERE team_id='t'");
      expect(ask()).toEqual([]);
      expect(ask(true)).toEqual([]);
      writeNumbers(sql, "t", folder(blue), read, drawn);
      expect(ask()).toEqual([]);
    });
  });

  it("follows the number of that day's link, never the one in the profile", async () => {
    const drawn = await twoTeams();
    await db((sql) => {
      const ask = (who: string) =>
        counted(granted(sql, who, false, `scrimmage-${day}`), drawn);
      const before = [ask("t-a"), ask("t-b"), ask("t-c")];
      sql.exec("UPDATE people SET number='9' WHERE id IN ('t-b','t-c')");
      sql.exec("UPDATE people SET number='17' WHERE id='t-a'");
      expect([ask("t-a"), ask("t-b"), ask("t-c")]).toEqual(before);
      expect(before[2]).toEqual({});
    });
  });

  it("withholds one without a known time", async () => {
    const drawn = await twoTeams();
    await db((sql) => {
      const id = `scrimmage-${day}`;
      expect(granted(sql, "t-a", false, id)).toBeDefined();
      for (const change of [{ startsAt: null }, { endsAt: null }]) {
        const report = { ...blue, ...change } as unknown as ScrimmageReport;
        importDay(sql, report);
        expect(granted(sql, "t-a", false, id)).toBeUndefined();
        expect(writeNumbers(sql, "t", folder(report), read, drawn)).toBe(false);
      }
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

  // Forgotten once, on the number and the day, whatever recording comes later and whatever color was noted or read.
  it("closes them in the next recording of that day, in every color", async () => {
    const drawn = await twoTeams();
    await db((sql) => {
      sql.exec("UPDATE hone_scrimmage_colors SET color=3 WHERE number=9");
      forgetFilm(sql, "t-a", now);
      expect(wornOn(numbersOf(sql, "t", folder(blue)), 1)).toEqual([]);
      importDay(sql, again);
      writeNumbers(sql, "t", folder(again), read, drawn);
      expect(wornOn(numbersOf(sql, "t", folder(again)), 1)).toEqual([]);
      const theirs = read.map((r) =>
        r === nine ? (r.with(2, 6) as NumberRow) : r,
      );
      writeNumbers(sql, "t", folder(again), theirs, drawn);
      expect(wornOn(numbersOf(sql, "t", folder(again)), 1)).toEqual([]);
      expect(wornOn(numbersOf(sql, "t", folder(again)), 9)).toEqual([22]);
    });
  });

  it.each([
    ["the day it began", day],
    ["the day it ended", "2030-01-09"],
  ])(
    "closes one that runs past midnight for somebody forgotten on %s",
    async (_, on) => {
      const drawn = await twoTeams();
      await db((sql) => {
        const late = {
          ...blue,
          startsAt: Date.parse(`${day}T23:30:00-08:00`) / 1000,
          endsAt: Date.parse("2030-01-09T00:40:00-08:00") / 1000,
        };
        importDay(sql, late);
        writeNumbers(sql, "t", folder(late), read, drawn);
        sql.exec("DELETE FROM hone_scrimmage_links WHERE person_id='t-a'");
        expect(wornOn(numbersOf(sql, "t", folder(late)), 1)).toEqual([9, 17]);
        // The day after has its own recording, in the evening.
        const next = {
          ...blue,
          date: "2030-01-09",
          startsAt: late.endsAt + 72_000,
          endsAt: late.endsAt + 73_000,
        };
        sql.exec(
          "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES ('t','2030-01-09',?)",
          JSON.stringify(next),
        );
        writeNumbers(sql, "t", folder(next), read, drawn);
        sql.exec(
          "INSERT INTO hone_scrimmage_links(team_id,local_date,number,person_id) VALUES ('t',?,9,'t-a')",
          on,
        );
        forgetFilm(sql, "t-a", now);
        for (const film of [late, next])
          expect(wornOn(numbersOf(sql, "t", folder(film)), 1)).toEqual([]);
      });
    },
  );

  // The same people in the same hour, once as a game of the schedule and once as a day's recording.
  it.each(["game", "recording"])(
    "closes both films of a session for somebody known from its %s",
    async (known) => {
      const drawn = await seed("scrimmage");
      await db((sql) => {
        const report = { ...blue, startsAt: start + 60, endsAt: start + 3000 };
        importDay(sql, { ...report, date: day });
        writeNumbers(sql, "t", folder(report), read, drawn);
        sql.exec("DELETE FROM hone_numbers WHERE number=9");
        if (known === "game")
          sql.exec(
            "INSERT INTO hone_numbers(job,number,color,person_id,goalie) VALUES ('first',9,1,'t-a',0)",
          );
        else
          sql.exec(
            "INSERT INTO hone_scrimmage_links(team_id,local_date,number,person_id) VALUES ('t',?,9,'t-a')",
            day,
          );
        expect(wornOn(numbersOf(sql, "t", folder(report)), 1)).toEqual([9, 17]);
        forgetFilm(sql, "t-a", now);
        for (const film of [folder(report), "game-first"])
          expect(wornOn(numbersOf(sql, "t", film), 1)).toEqual([]);
      });
    },
  );

  it.each(["replaced", "changed", "moved to another day", "deleted"])(
    "has no numbers of a recording that is %s",
    async (how) => {
      await twoTeams();
      await db((sql) => {
        if (how === "replaced") importDay(sql, again);
        else if (how === "deleted")
          sql.exec("DELETE FROM hone_scrimmages WHERE team_id='t'");
        else {
          const date = how === "changed" ? day : "2030-01-07";
          sql.exec(
            "UPDATE hone_scrimmages SET local_date=?,report=? WHERE team_id='t'",
            date,
            JSON.stringify({ ...(how === "changed" ? again : blue), date }),
          );
        }
        expect(
          sql
            .exec("SELECT film FROM hone_path_films WHERE recording NOT NULL")
            .toArray(),
        ).toEqual([{ film: folder(white, "u") }]);
      });
    },
  );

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
        [1, 9, 19, 5, 90, 60, 70],
        [1, 9, 1, 5, 101, 60, 70],
        [1, 9, 1, 5, 90, 40, 70],
        [1, 9, 1, 5, 90, 70, 60],
      ] as NumberRow[])
        expect(() =>
          writeNumbers(sql, "t", "game-first", [bad], drawn),
        ).toThrow("Not the numbers of a record");
      expect(table(sql)).toEqual(before);
      // Of a side whose cloth has no color's name.
      const unnamed: NumberRow = [1, 9, 18, 5, 90, 60, 70];
      expect(writeNumbers(sql, "t", "game-first", [unnamed], drawn)).toBe(true);
      expect(numbersOf(sql, "t", "game-first")).toContainEqual(unnamed);
    });
  });

  it("takes no shifts that are not the record's, no numbers without one, and no more than fit", async () => {
    const drawn = await seed();
    const { paths, shifts } = drawn;
    const [first, ...rest] = shifts as [Shift, ...Shift[]];
    const parts = (...some: Shift["parts"]) => ({
      ...{ paths, shifts: [{ ...first, parts: some }, ...rest] },
    });
    const every = (many: number, path = 5) =>
      Array.from(
        { length: many },
        (_, m): NumberRow => [path, 9, 1, 1, 90, m, m],
      );
    const way = (id: number, last = 698) =>
      [id, "skater", 97, "a", 95, 0, last] as PathRow;
    // As many paths as one stretch too many needs.
    const many = Array.from({ length: 51 }, (_, i) => way(i + 1));
    const long = 240 * 600;
    await db((sql) => {
      const before = table(sql);
      const put = (
        rows: NumberRow[],
        record?: Pick<Drawn, "paths" | "shifts">,
      ) => writeNumbers(sql, "t", "game-first", rows, record);
      for (const [rows, record] of [
        [read, undefined],
        [read, { paths: [], shifts: [] }],
        [read, parts([99, 50, 450])],
        [read, parts([1, 40, 450])],
        [read, parts([1, 50, 700])],
        [read, parts([1, 450, 50])],
        // One moment of path 2 in shift 1 and in its own.
        [read, parts([1, 50, 450], [2, 350, 350])],
        [every(401), drawn],
        [
          [[1, 9, 1, 1, 90, 0, long + 1]],
          { paths: [way(1, long + 1)], shifts: [] },
        ],
        [
          many
            .slice(0, 50)
            .flatMap(([id]) => every(400, id))
            .concat(every(1, 51)),
          { paths: many, shifts: [] },
        ],
        [
          [],
          {
            paths: many,
            shifts: many.map(([id]) => ({
              ...{ ...first, id },
              parts: every(393, id).map((r) => [id, r[5], r[6]]),
            })),
          },
        ],
      ] as [NumberRow[], Drawn | undefined][])
        expect(() => put(rows, record)).toThrow("Not the numbers of a record");
      expect(table(sql)).toEqual(before);
      expect(put(every(400), drawn)).toBe(true);
      expect(
        put([[1, 9, 1, 1, 90, 0, long]], { paths: [way(1, long)], shifts: [] }),
      ).toBe(true);
      expect(put([])).toBe(true);
      expect(numbersOf(sql, "t", "game-first")).toEqual([]);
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
          sql.exec(
            "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES ('t','2030-01-08',?)",
            JSON.stringify(scrimmageFixture("2030-01-08")),
          );
          const day = filmOf(
            historyPrefix(guildId, "t", scrimmageFixture("2030-01-08")),
          );
          // Also a job that is gone and a name nothing knows.
          const films = ["game-one", "game-two", "game-gone", "scrimmage-x"];
          for (const film of [...films, day])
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
              "SELECT 1 FROM _migrations WHERE name IN ('core-0096-server-deletion','team-0103-film-numbers')",
            )
            .toArray(),
        ).toHaveLength(2);
        expect(table(sql)).toEqual([]);
        expect(
          sql
            .exec("SELECT film,color FROM hone_forgotten ORDER BY film")
            .toArray(),
        ).toEqual(
          last
            ? [
                { film: "day-2030-01-08", color: 0 },
                { film: "game-first", color: 0 },
                { film: "game-gone", color: 0 },
                { film: "scrimmage-x", color: 0 },
              ]
            : [],
        );
      },
    );
  });
});

describe("the same player over shifts", () => {
  it("joins a number in our color, and nobody who is on the ice twice", async () => {
    const drawn = await seed();
    const { shifts } = drawn;
    const on = (path: number, side: PathRow[3], paths = drawn.paths) =>
      paths.map((p) => (p[0] === path ? (p.with(3, side) as PathRow) : p));
    await db((sql) => {
      const groups = (
        rows: NumberRow[],
        film: Partial<Drawn> = {},
        grant = granted(sql, null, true),
      ) =>
        readers({ ...grant, numbers: rows }, { ...drawn, ...film })
          .players.map((ids) => [...ids].sort())
          .sort();
      // 10 is on the ice twice at 12.5. 10 on one side is not 10 on the other, whom nobody joins. 9 and 17 share shift 1.
      expect(groups(read)).toEqual([[5], [8]]);
      const once = read.filter((r) => r[0] !== 10);
      expect(groups(once)).toEqual([[2], [5], [8]]);
      const blue = once.map((r) =>
        r[0] === 11 ? (r.with(2, 1) as NumberRow) : r,
      );
      // Read in our color on a path of theirs it is still somebody else.
      expect(groups(blue)).toEqual([[2], [5], [8]]);
      const paths = on(11, "a");
      expect(groups(blue, { paths })).toContainEqual([2, 9]);
      expect(groups(blue, { paths }, granted(sql, "t-d"))).toEqual([[2, 9]]);
      expect(groups(blue, { paths }, granted(sql, "t-c"))).toEqual([[8]]);
      // Somebody else in 10 at the same time: neither keeps it, however often it was read. One of theirs takes nothing.
      const twice: NumberRow[] = [
        ...blue.filter((r) => r[0] !== 4),
        [4, 10, 1, 50, 94, 110, 400],
      ];
      for (const [side, all] of [
        ["a", [[5], [8], [9]]],
        [null, [[5], [8], [9]]],
        ["b", [[2, 9], [5], [8]]],
      ] as const)
        expect(
          groups(twice, {
            paths: on(4, side, paths),
            shifts: shifts.map((s) => (s.id === 4 ? { ...s, side } : s)),
          }),
        ).toEqual(all);
      // The same for a stretch of a shift that two numbers share.
      const nines: NumberRow[] = [
        ...read.filter((r) => r[0] !== 4),
        [4, 9, 1, 50, 94, 110, 400],
      ];
      const at = (
        rows: NumberRow[],
        path: number,
        moment: number,
        side: PathRow[3] = "a",
      ) =>
        readers(
          { ...granted(sql, "t-a"), numbers: rows },
          { ...drawn, paths: on(4, side) },
        ).theirs(path, moment / 10);
      expect(at(read, 1, 150)).toBe(true);
      expect(at(nines, 1, 150)).toBe(false);
      expect(at(nines, 4, 150)).toBe(false);
      expect(at(nines, 1, 150, "b")).toBe(true);
      expect(at(nines, 4, 150, "b")).toBe(false);
    });
  });
});

// Paths 2 and 4 are on the ice at once, 2 on our side and 4 on theirs. 11 is theirs too, and whose 10 is nobody knows.
describe("a number on a path of a side", () => {
  const ours: NumberRow = [2, 9, 1, 40, 94, 20, 300];
  const theirs: NumberRow = [4, 9, 1, 90, 94, 110, 400];
  const later: NumberRow = [11, 9, 1, 40, 94, 505, 590];
  const unknown: NumberRow = [10, 9, 1, 5, 86, 125, 150];
  const nobody = { paths: [], players: [], counted: [] };
  const two = { paths: [2], players: [[2]], counted: ["2"] };
  /** What the player in 9 gets, and what the Captain gets of the whole team. */
  const seen = (sql: SqlStorage, drawn: Drawn, numbers: NumberRow[]) =>
    [granted(sql, "t-a"), granted(sql, null, true)].map((all) => {
      const grant = { ...all, numbers };
      const { paths, players } = readers(grant, drawn);
      return { paths, players, counted: whose(grant, drawn) };
    });

  it.each([
    ["is nobody's on theirs, read in our color", [later], nobody],
    ["is a player's own beside it", [ours, later], two],
    ["is a player's own while it is on theirs too", [ours, theirs], two],
    ["is nobody's while the side is not known", [unknown], nobody],
    ["could be a second one of ours there", [ours, unknown], nobody],
  ])("in a game %s", async (_, rows, all) => {
    const drawn = await seed();
    await db((sql) => expect(seen(sql, drawn, rows)).toEqual([all, all]));
  });

  it("is not carried over a path of the other side", async () => {
    const drawn = await seed();
    const shifts = drawn.shifts
      .filter((s) => s.id !== 9)
      .map(
        (s): Shift =>
          s.id === 2
            ? {
                ...{ ...s, off: 598, sure: [[95, 599]] },
                parts: [...s.parts, [11, 500, 598]],
              }
            : s,
      );
    await db((sql) =>
      expect(seen(sql, { ...drawn, shifts }, [ours])).toEqual([nobody, nobody]),
    );
  });

  it("goes by the color alone where the team plays itself, and never against the path's", async () => {
    const drawn = await seed("scrimmage");
    await db((sql) => {
      sql.exec("UPDATE hone_numbers SET color=1");
      const nine = { number: 9, color: 1, goalie: false };
      sql.exec(
        "UPDATE hone_jobs SET request=?",
        JSON.stringify({ assignment: { numbers: [nine] } }),
      );
      const alone = { ...nobody, paths: [10] };
      expect(seen(sql, drawn, [unknown])).toEqual([alone, alone]);
      expect(seen(sql, drawn, [later])).toEqual([nobody, nobody]);
      expect(seen(sql, drawn, [ours, theirs])).toEqual([two, two]);
    });
  });

  it("ends with its shift's part, and is no second person after it", async () => {
    const drawn = await seed();
    const shifts = drawn.shifts
      .filter((s) => s.id !== 5)
      .map(
        (s): Shift =>
          s.id === 2
            ? {
                ...s,
                parts: [
                  [2, 0, 200],
                  [5, 201, 350],
                ],
              }
            : s,
      );
    await db((sql) => {
      const { players, theirs: his } = readers(
        { ...granted(sql, "t-a"), numbers: [ours] },
        { ...drawn, shifts },
      );
      expect(players).toEqual([[2]]);
      expect([his(2, 10), his(5, 25), his(2, 25)]).toEqual([true, true, false]);
    });
  });
});

describe("a wrong number, put right by hand", () => {
  const no = "That number can’t be changed here.";
  const film = () => (env as Env).HONE_FILM;
  /** The drawn game with the head and paths of its record in storage. */
  async function filmed(kind = "game") {
    const drawn = await seed(kind);
    // In a scrimmage a sweater is its color and number, and the film's request names those there are.
    if (kind === "scrimmage")
      await db((sql) => {
        sql.exec("UPDATE hone_numbers SET color=1");
        sql.exec(
          "UPDATE hone_jobs SET request=?",
          JSON.stringify({
            assignment: {
              numbers: wears.map(([, number]) => ({
                ...{ number, color: 1, goalie: false },
              })),
            },
          }),
        );
      });
    const prefix = await db((sql) => granted(sql, null, true).prefix);
    const { make, files } = head.parts.paths ?? { make: "", files: 0 };
    const gz = (madeUp.files.paths as Record<string, string>)["0"] ?? "";
    await film().put(headKey(prefix), JSON.stringify(head));
    await film().put(
      recordKey(prefix, "paths", make, 0, files),
      Uint8Array.from(atob(gz), (c) => c.charCodeAt(0)),
    );
    return drawn;
  }
  const captain = () => ({ ...viewer(null, true), userId: "captain" });
  const change = (body: object, who = captain(), id = "game-first") =>
    runInDurableObject(workshop(), (_, ctx) =>
      changeNumber(
        ctx.storage,
        film(),
        () => who,
        id,
        body as Record<string, unknown>,
      ),
    );
  const list = (who = captain()) =>
    runInDurableObject(workshop(), (_, ctx) =>
      numberFixes(ctx.storage.sql, film(), () => who, "game-first"),
    );
  const to = (number: number | null, was = 9, path = 1, at = 10) => ({
    ...{ path, at, was, number },
  });
  const fixed = (sql: SqlStorage) =>
    sql.exec("SELECT * FROM hone_number_fixes").toArray().length;
  const rows = (sql: SqlStorage) =>
    JSON.stringify(numbersOf(sql, "t", "game-first"));
  const stored = (sql: SqlStorage) =>
    sql.exec("SELECT * FROM hone_paths ORDER BY path,first").toArray();

  it("closes a change that waits when what stands for it is taken back", async () => {
    await filmed();
    await change(to(null));
    await db((sql) => {
      const [stands] = fixesOf(sql, "t", "game-first") as [Fix];
      const second = readOf(sql, "t", "game-first").find(
        (r) => r[0] === 1 && r[5] !== stands.first,
      ) as NumberRow;
      const put = (over: Partial<Fix>) =>
        putFix(sql, "t", "game-first", { ...stands, ...over });
      put({ of: -1 });
      put({ of: -1, first: second[5], moment: second[5] });
      const stood = { color: 1, kind: "skater", at: [] };
      put({ path: -1, number: 22, stood });
      put({ path: -2, number: 30, stood });
    });
    // The list has what stands on the paths, and nothing of what waits.
    expect((await list())?.map((c) => c.number)).toEqual([null, null]);
    expect(await change({ path: 1, at: 10, undo: true })).toEqual({ ok: true });
    await db((sql) => {
      expect(
        waitingOf(sql, "t", "game-first").fixes.map((f) => f.path),
      ).toEqual([-2]);
      // The other stretch would read the wrong number again: it stays, as a change by itself.
      const rest = fixesOf(sql, "t", "game-first");
      expect(rest).toMatchObject([{ path: 1, number: null }]);
      expect(rest[0]).not.toHaveProperty("of");
    });
  });

  it("leaves a change that waits when a can't tell on somebody else is taken back", async () => {
    await filmed();
    await change(to(null));
    await db((sql) => {
      const [stands] = fixesOf(sql, "t", "game-first") as [Fix];
      const second = readOf(sql, "t", "game-first").find(
        (r) => r[0] === 1 && r[5] !== stands.first,
      ) as NumberRow;
      const put = (over: Partial<Fix>) =>
        putFix(sql, "t", "game-first", { ...stands, ...over });
      put({ of: 0 });
      put({ of: 0, first: second[5], moment: second[5] });
      const stood = { color: 1, kind: "skater", at: [] };
      put({ path: -1, number: 22, stood });
    });
    expect(await change({ path: 1, at: 10, undo: true })).toEqual({ ok: true });
    await db((sql) => {
      expect(waitingOf(sql, "t", "game-first").fixes).toMatchObject([
        { path: -1, number: 22 },
      ]);
      // Nobody said the other one either: it does not become a change by itself.
      expect(fixesOf(sql, "t", "game-first")).toMatchObject([{ of: 0 }]);
    });
  });

  // 9 is what was read and 22 what it was changed to: either of them closes the whole shift.
  it.each(["t-a", "t-c"])(
    "closes the whole shift when %s is left out or forgotten",
    async (who) => {
      const drawn = await filmed();
      expect(await change(to(22))).toEqual({ ok: true });
      await db((sql) => {
        sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES (?,1)", who);
        expect(wornOn(numbersOf(sql, "t", "game-first"), 1)).toEqual([]);
        expect(
          new Set(wornOn(numbersForMaking(sql, "t", "game-first"), 1)),
        ).toEqual(new Set([null]));
        for (const staff of [false, true])
          expect(counted(granted(sql, "t-b", staff), drawn)).not.toHaveProperty(
            "1",
          );
        sql.exec("DELETE FROM lineup_excluded");
        // Open again once they are back, with the change.
        expect(wornOn(numbersOf(sql, "t", "game-first"), 1)).toEqual([22, 17]);
      });
      // A closed stretch is in no list and takes no change, in the same words as any other refusal.
      await db((sql) =>
        sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES (?,1)", who),
      );
      expect(await list()).toEqual([]);
      for (const body of [to(19), { path: 1, at: 10, undo: true }])
        await expect(change(body)).rejects.toThrow(no);
      await db((sql) => {
        forgetFilm(sql, who, now);
        sql.exec("DELETE FROM lineup_excluded");
        expect(fixed(sql)).toBe(0);
        expect(wornOn(numbersOf(sql, "t", "game-first"), 1)).toEqual([]);
        expect(stored(sql).filter((r) => r.path === 1 && r.number)).toEqual([]);
      });
      await expect(change(to(who === "t-a" ? 9 : 22, 10, 2))).rejects.toThrow(
        no,
      );
    },
  );

  it("counts the shift for the new number, and takes it back byte for byte", async () => {
    const drawn = await filmed();
    const before = await db((sql) => {
      sql.exec("UPDATE hone_studies SET status='ready'");
      return {
        rows: rows(sql),
        stored: stored(sql),
        b: counted(granted(sql, "t-b"), drawn)[1]?.[2] ?? 0,
      };
    });
    const study = (sql: SqlStorage) =>
      sql
        .exec("SELECT status FROM hone_studies WHERE source='game-first'")
        .one().status;
    expect(await change(to(17))).toEqual({ ok: true });
    expect(await list()).toEqual([{ at: 10, path: 1, was: 9, number: 17 }]);
    await db((sql) => {
      expect(study(sql)).toBe("queued");
      expect(whose(granted(sql, "t-a"), drawn)).toEqual([]);
      expect(counted(granted(sql, "t-b"), drawn)[1]?.[2]).toBeGreaterThan(
        before.b,
      );
      // One number for the whole shift now: staff see the same as the player.
      expect(counted(granted(sql, null, true), drawn)[1]).toEqual(
        counted(granted(sql, "t-b"), drawn)[1],
      );
      // What was read stays as it was.
      expect(stored(sql)).toEqual(before.stored);
      sql.exec("UPDATE hone_studies SET status='ready'");
    });
    // The page is out of date, and the second stretch of the path was left alone.
    await expect(change(to(19))).rejects.toThrow("Film changed. Try again.");
    expect(await change({ path: 1, at: 10, undo: true })).toEqual({ ok: true });
    await db((sql) => {
      expect(study(sql)).toBe("queued");
      expect(rows(sql)).toBe(before.rows);
      expect(fixed(sql)).toBe(0);
    });
  });

  // In a scrimmage the team plays itself.
  it.each(["game", "scrimmage"])(
    "tells nothing of a number nobody can tell in a %s",
    async (kind) => {
      const drawn = await filmed(kind);
      const b = await db((sql) => counted(granted(sql, "t-b"), drawn));
      expect(await change(to(null))).toEqual({ ok: true });
      expect(await list()).toEqual([{ at: 10, path: 1, was: 9, number: null }]);
      await db((sql) => {
        const grant = granted(sql, null, true);
        expect(wornOn(toldBy(grant).rows as NumberRow[], 1)).toEqual([17]);
        expect(whose(granted(sql, "t-a"), drawn)).toEqual([]);
        // The other number is not carried across it.
        expect(counted(granted(sql, "t-b"), drawn)).toEqual(b);
      });
      // What was read, chosen again, is the change taken back.
      await expect(change(to(9))).rejects.toThrow("Film changed. Try again.");
    },
  );

  it("counts for neither while two wear one number at once", async () => {
    const drawn = await filmed();
    expect(await change(to(9, 10, 2))).toEqual({ ok: true, twice: true });
    await db((sql) => expect(whose(granted(sql, "t-a"), drawn)).toEqual([]));
    expect(await change(to(19))).toEqual({ ok: true });
    await db((sql) =>
      expect(whose(granted(sql, "t-a"), drawn)).not.toEqual([]),
    );
  });

  it("answers others as for a film that is not there, and refuses what is not a stretch of ours", async () => {
    await filmed();
    const before = await db(stored);
    for (const who of [
      { ...viewer("t-a"), userId: "captain" },
      { ...captain(), admin: true },
      { ...captain(), review: true },
      { ...captain(), readOnly: true },
      { ...captain(), teamId: "u" },
    ]) {
      expect(await change(to(19), who)).toBeUndefined();
      expect(await list(who)).toBeUndefined();
    }
    expect(await change(to(19), captain(), "game-none")).toBeUndefined();
    for (const body of [
      // Before the stretch, between two, after the last, and on no path.
      ...[5, 33, 69].map((at) => to(19, 9, 1, at)),
      to(19, 9, 99),
      ...[100, -1, 1.5].map((n) => to(n)),
      to("07" as unknown as number),
      // An opponent's path.
      to(19, 10, 11, 54),
      { path: 1, at: 10, undo: true },
    ])
      await expect(change(body)).rejects.toThrow(no);
    await db((sql) => {
      expect(stored(sql)).toEqual(before);
      expect(fixed(sql)).toBe(0);
    });
  });

  it("keeps a change while the film reads as before, up to 400, and drops it with the film", async () => {
    const drawn = await filmed();
    await change(to(19));
    await db((sql) => {
      const again = (set = read, record = drawn) =>
        expect(writeNumbers(sql, "t", "game-first", set, record)).toBe(true);
      const shown = () => wornOn(numbersOf(sql, "t", "game-first"), 1);
      again();
      expect(shown()).toEqual([19, 17]);
      // It reads 19 by now.
      again(read.map((r) => (r === nine ? (r.with(1, 19) as NumberRow) : r)));
      expect(fixed(sql)).toBe(0);
      expect(writeNumbers(sql, "t", "game-first", read, drawn)).toBe(true);
    });
    await change(to(19));
    await db((sql) => {
      // The path is shorter now.
      const end = seventeen[6];
      const shifts = drawn.shifts.map((s) => ({
        ...s,
        parts: s.parts.map(([path, first, last]): [number, number, number] => [
          path,
          first,
          path === 1 ? Math.min(last, end - 40) : last,
        ]),
      }));
      writeNumbers(sql, "t", "game-first", read, { ...drawn, shifts });
      expect(fixed(sql)).toBe(0);
      writeNumbers(sql, "t", "game-first", read, drawn);
      for (let i = 0; i < 400; i++)
        sql.exec(
          "INSERT INTO hone_number_fixes(team_id,film,path,first,moment,number,by,at,waits) VALUES ('t','game-first',?,0,0,NULL,'captain',1,'-1')",
          1000 + i,
        );
    });
    // Nobody entered those: they stand for a change that waits.
    await change(to(19));
    await change({ ...to(19), undo: true });
    await db((sql) =>
      sql.exec("UPDATE hone_number_fixes SET waits=NULL WHERE path>=1000"),
    );
    await expect(change(to(19))).rejects.toThrow(no);
    // Those that wait were entered too.
    await db((sql) =>
      sql.exec(
        "UPDATE hone_number_fixes SET path=-path,waits='{}' WHERE path>=1000",
      ),
    );
    await expect(change(to(19))).rejects.toThrow(no);
    await db((sql) => {
      sql.exec("DELETE FROM hone_path_films WHERE film='game-first'");
      expect(fixed(sql)).toBe(0);
    });
  });

  const study = (sql: SqlStorage) =>
    sql
      .exec<{ status: string; motion: string | null }>(
        "SELECT status,motion FROM hone_studies WHERE source='game-first'",
      )
      .one();
  /** As if the film had been studied again, with what was counted then. */
  const studied = (sql: SqlStorage, status = "ready") =>
    sql.exec(
      "UPDATE hone_studies SET status=?,motion=?",
      status,
      JSON.stringify({ jerseys: [], pairs: [] }),
    );
  const emptied = { status: "queued", motion: null };

  // Read as 9 and changed to 22: what was counted under 22 may be either one's.
  it.each(["t-a", "t-c"])(
    "empties the study after a change once %s is forgotten",
    async (who) => {
      await filmed();
      await change(to(22));
      await db((sql) => {
        studied(sql);
        forgetFilm(sql, who, now);
        expect(study(sql)).toEqual(emptied);
      });
    },
  );

  it.each(["t-a", "t-c"])(
    "closes a record made again after a change, once %s is forgotten",
    async (who) => {
      const drawn = await filmed();
      await change(to(22));
      await db((sql) => {
        studied(sql);
        expect(writeNumbers(sql, "t", "game-first", read, drawn)).toBe(true);
        // A new set under a change is studied again, whatever it keeps.
        expect(study(sql)).toEqual(emptied);
        studied(sql, "skipped");
        forgetFilm(sql, who, now);
        expect(study(sql)).toEqual(emptied);
        expect(fixed(sql)).toBe(0);
        expect(stored(sql).filter((r) => r.path === 1 && r.number)).toEqual([]);
        expect(wornOn(numbersOf(sql, "t", "game-first"), 1)).toEqual([]);
      });
    },
  );

  it("empties the study when a new set drops a change to somebody left out", async () => {
    const drawn = await filmed();
    await change(to(22));
    await db((sql) => {
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('t-c',1)");
      studied(sql);
      const end = seventeen[6];
      const shifts = drawn.shifts.map((s) => ({
        ...s,
        parts: s.parts.map(([path, first, last]): [number, number, number] => [
          path,
          first,
          path === 1 ? Math.min(last, end - 40) : last,
        ]),
      }));
      writeNumbers(sql, "t", "game-first", read, { ...drawn, shifts });
      expect(fixed(sql)).toBe(0);
      expect(study(sql)).toEqual(emptied);
    });
  });

  it("leaves a study alone when a join leaves out somebody who wore nothing on film", async () => {
    await filmed();
    await change(to(19));
    await db((sql) => {
      const account = "100000000000000077";
      for (const id of ["out", "new"])
        sql.exec(
          "INSERT INTO people(id,name,number) VALUES (?,?,'7')",
          id,
          `Player ${id}`,
        );
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,'out','[]')",
        account,
      );
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('out',1)");
      studied(sql, "skipped");
      const before = study(sql);
      linkAccount(sql, account, "new", DEFAULT_CHOICES, "test", now);
      readChanged(sql, now);
      expect(study(sql)).toEqual(before);
      unlinkAccount(sql, account, "test", now + 1);
      readChanged(sql, now + 1);
      expect(study(sql)).toEqual(before);
    });
  });

  it("leaves a study alone when a join and its undoing leave nobody out", async () => {
    await filmed();
    await change(to(19));
    await db((sql) => {
      const account = "100000000000000078";
      for (const id of ["old", "kept"])
        sql.exec(
          "INSERT INTO people(id,name,number) VALUES (?,?,'7')",
          id,
          `Player ${id}`,
        );
      sql.exec(
        "INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,'old','[]')",
        account,
      );
      studied(sql);
      const before = study(sql);
      linkAccount(sql, account, "kept", DEFAULT_CHOICES, "test", now);
      readChanged(sql, now);
      expect(study(sql)).toEqual(before);
      unlinkAccount(sql, account, "test", now + 1);
      readChanged(sql, now + 1);
      expect(study(sql)).toEqual(before);
    });
  });

  // A sweater that becomes theirs later: a day's recording joins it to this film, or a link or a sheet names them.
  const becomes = ["day's recording", "later link", "later sheet"].flatMap(
    (way) => [true, false].map((out) => ({ way, out })),
  );
  it.each(becomes)(
    "reads again after a $way only for somebody left out ($out)",
    async ({ way, out }) => {
      await filmed("scrimmage");
      const recorded = (sql: SqlStorage) => {
        const { video, ...report } = scrimmageFixture("2030-01-13");
        sql.exec(
          "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES ('t','2030-01-13',?)",
          JSON.stringify({
            ...report,
            ...{ startsAt: start, endsAt: start + 3600 },
            video: { ...video, follow: { id: "later01", start: 12 } },
          }),
        );
      };
      const sheet = (sql: SqlStorage) =>
        sql.exec(
          `INSERT INTO hone_scrimmage_roster(team_id,local_date,number,slot)
            VALUES ('t','2030-01-13',9,json_array('p','l','s','mine','ref-new'))`,
        );
      const link = (sql: SqlStorage) =>
        sql.exec(
          `INSERT INTO player_league_links(person_id,provider,league_ref,player_ref,confirmed_by,confirmed_at)
            VALUES ('new','p','l','ref-new','test',1)`,
        );
      await db((sql) => {
        sql.exec("INSERT INTO people(id,name,number) VALUES ('new','New','7')");
        if (out)
          sql.exec(
            "INSERT INTO lineup_excluded(person_id,at) VALUES ('new',1)",
          );
        if (way === "day's recording") {
          game(sql, "second", "scrimmage");
          job(sql, "second", "second", { kind: "scrimmage" });
          sql.exec(
            "INSERT INTO hone_numbers(job,number,person_id,goalie,color) VALUES ('second',9,'new',0,1)",
          );
        } else {
          recorded(sql);
          (way === "later link" ? sheet : link)(sql);
        }
      });
      expect(await change(to(22))).toEqual({ ok: true });
      const scheduled = () =>
        runInDurableObject(workshop(), async (instance, ctx) => {
          await (
            instance as unknown as { schedule(): Promise<void> }
          ).schedule();
          await ctx.storage.deleteAlarm();
          return study(ctx.storage.sql);
        });
      await db((sql) => studied(sql));
      const before = await db(study);
      // The change has been read: nothing moves until the sweater does.
      expect(await scheduled()).toEqual(before);
      await db((sql) => {
        if (way === "day's recording") recorded(sql);
        else (way === "later link" ? link : sheet)(sql);
      });
      expect(await scheduled()).toEqual(out ? emptied : before);
      // Once, not at every wake after.
      await db((sql) => studied(sql));
      expect(await scheduled()).toEqual(before);
    },
  );

  it("forgets and reads where the table of changes was never made", async () => {
    await filmed();
    await db((sql) => {
      sql.exec("DROP TABLE hone_number_fixes");
      expect(wornOn(numbersOf(sql, "t", "game-first"), 1)).toEqual([9, 17]);
      expect(filmRevision(sql, "t", "game-first")).toBeDefined();
      forgetFilm(sql, "t-a", now);
      expect(wornOn(numbersOf(sql, "t", "game-first"), 1)).toEqual([]);
    });
  });

  it("saves nothing once the answer was given up", async () => {
    await filmed();
    await expect(
      runInDurableObject(workshop(), (_, ctx) =>
        changeNumber(
          ctx.storage,
          film(),
          captain,
          "game-first",
          to(19),
          () => true,
        ),
      ),
    ).rejects.toBeInstanceOf(Busy);
    await db((sql) => expect(fixed(sql)).toBe(0));
  });

  it("goes on scheduling when a film cannot be read again", async () => {
    await filmed();
    await change(to(19));
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    await runInDurableObject(workshop(), async (instance, ctx) => {
      ctx.storage.sql.exec(
        "UPDATE hone_path_films SET seen=NULL,parts='broken'",
      );
      await (instance as unknown as { schedule(): Promise<void> }).schedule();
      await ctx.storage.deleteAlarm();
    });
    expect(said).toHaveBeenCalledWith("hone-film-reread-failed");
    said.mockRestore();
  });

  it("takes one of two changes made at once", async () => {
    await filmed();
    const both = await runInDurableObject(workshop(), (_, ctx) =>
      Promise.allSettled(
        [19, 22].map((n) =>
          changeNumber(ctx.storage, film(), captain, "game-first", to(n)),
        ),
      ),
    );
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(both.find((r) => r.status === "rejected")).toMatchObject({
      reason: { message: "Film changed. Try again." },
    });
    await db((sql) => expect(fixed(sql)).toBe(1));
  });

  // What happens while storage is read counts: the grant and the role are asked again before writing.
  it.each(["withdrawn", "forgotten", "no longer theirs"])(
    "writes nothing when the film is %s between reading and writing",
    async (what) => {
      await filmed();
      let gone = false;
      const result = runInDurableObject(workshop(), (_, ctx) => {
        const bucket = {
          get: async (key: string) => {
            const found = await film().get(key);
            if (!gone && what === "withdrawn")
              ctx.storage.sql.exec("UPDATE hone_jobs SET state='failed'");
            if (!gone && what === "forgotten")
              forgetFilm(ctx.storage.sql, "t-a", now);
            gone = true;
            return found;
          },
        } as Pick<R2Bucket, "get">;
        const access = () => ({
          ...captain(),
          staff: !gone || what !== "no longer theirs",
        });
        return changeNumber(ctx.storage, bucket, access, "game-first", to(19));
      });
      if (what === "forgotten") await expect(result).rejects.toThrow(no);
      else expect(await result).toBeUndefined();
      expect(gone).toBe(true);
      await db((sql) => expect(fixed(sql)).toBe(0));
    },
  );

  it("takes the old columns off a filled table, also a second time", async () => {
    await filmed();
    await change(to(19));
    await db((sql) => {
      const all = () => [
        stored(sql),
        sql.exec("SELECT * FROM hone_number_fixes").toArray(),
      ];
      const before = all();
      sql.exec("ALTER TABLE hone_paths ADD COLUMN corrected_by TEXT");
      sql.exec("ALTER TABLE hone_paths ADD COLUMN corrected_at INTEGER");
      initNumberFixes(sql);
      expect(all()).toEqual(before);
      initNumberFixes(sql);
      expect(all()).toEqual(before);
      sql.exec("DELETE FROM hone_path_films WHERE film='game-first'");
      expect(stored(sql)).toEqual([]);
    });
  });
});

describe("the sure numbers against the official sheet", () => {
  /** Writes the film again with this sheet and gives the lines that were logged. */
  async function checked(
    numbers: string[],
    { kind = "game", before = (_: SqlStorage) => {}, fail = false } = {},
  ) {
    const drawn = await seed(kind);
    const log = vi.spyOn(console, "log").mockImplementation(() => {
      if (fail) throw new Error("no log");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      return await db((sql) => {
        numbers.forEach((number, i) => {
          sql.exec(
            `INSERT INTO game_player_stats(provider,league_ref,game_ref,player_ref,league_team_ref,sheet_name,sheet_number,goalie,source,sheet_hash,fetched_at)
              VALUES('team','t','first',?,'t','Somebody Listed',?,0,'league','h',1)`,
            `ref-${i}`,
            number,
          );
        });
        before(sql);
        log.mockClear();
        expect(writeNumbers(sql, "t", "game-first", read, drawn)).toBe(true);
        expect(table(sql).length).toBeGreaterThan(0);
        const lines = (spy: typeof log) =>
          spy.mock.calls
            .map(([line]) => String(line))
            .filter((line) => line.includes("film_sheet"));
        return { log: lines(log), error: lines(error) };
      });
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  }
  const line = async (...args: Parameters<typeof checked>) => {
    const { log } = await checked(...args);
    expect(log).toHaveLength(1);
    return JSON.parse(log[0] as string);
  };

  it("checks a sheet that comes after the film, once", async () => {
    const drawn = await seed("game");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      await db((sql) => {
        writeNumbers(sql, "t", "game-first", read, drawn);
        for (const number of ["9", "17", "10", "30", "22"])
          sql.exec(
            `INSERT INTO game_player_stats(provider,league_ref,game_ref,player_ref,league_team_ref,sheet_name,sheet_number,goalie,source,sheet_hash,fetched_at)
              VALUES('team','t','first',?,'t','Somebody Listed',?,0,'league','h',1)`,
            `ref-${number}`,
            number,
          );
        const { job } = sql
          .exec<{ job: string }>(
            "SELECT job FROM hone_path_films WHERE film='game-first'",
          )
          .one();
        checkLate(sql, "t", job);
        checkLate(sql, "t", job);
      });
      expect(
        log.mock.calls.filter(([l]) => String(l).includes("film_sheet")),
      ).toHaveLength(1);
    } finally {
      log.mockRestore();
    }
  });

  it("counts our sure stretches, all on the sheet, and says no number or name", async () => {
    const { log } = await checked(["9", "17", "10", "30", "22", "88"]);
    expect(log).toEqual([
      JSON.stringify({
        event: "film_sheet_checked",
        film: "game-first",
        onSeconds: 102.5,
        onStretches: 5,
        offSeconds: 0,
        offStretches: 0,
        sheetNumbers: 6,
        sheetNumbersSeen: 5,
        offNumbers: 0,
        offOneDigitOfSheet: 0,
        offOneDigitDifferent: 0,
        noside: 0,
      }),
    ]);
  });

  it("counts what is off the sheet, also a lost digit and one digit that differs", async () => {
    // 9 was lost from 19, 10 differs from 11 in one digit, 30 is nowhere near.
    expect(await line(["19", "17", "11", "22", "88"])).toMatchObject({
      onStretches: 2,
      offStretches: 3,
      offSeconds: 81.3,
      sheetNumbersSeen: 2,
      offNumbers: 3,
      offOneDigitOfSheet: 1,
      offOneDigitDifferent: 1,
    });
  });

  it("leaves out a row that was changed by hand", async () => {
    const found = await line(["9", "17", "10", "30", "22"], {
      before: (sql) =>
        sql.exec(
          "INSERT INTO hone_number_fixes(team_id,film,path,first,moment,number,by,at) VALUES('t','game-first',5,10,20,31,'t-a',1)",
        ),
    });
    expect(found).toMatchObject({ onStretches: 4, offStretches: 0 });
  });

  it.each([
    ["without a sheet", [], "game"],
    ["with a sheet of four numbers", ["9", "17", "10", "30"], "game"],
    [
      "with one on it without a number",
      ["9", "17", "10", "30", "22", ""],
      "game",
    ],
    ["for a scrimmage", ["9", "17", "10", "30", "22"], "scrimmage"],
  ])("says nothing %s", async (_, numbers, kind) => {
    expect(await checked(numbers, { kind })).toEqual({ log: [], error: [] });
  });

  it("says nothing of a game where somebody on the sheet was forgotten", async () => {
    const forget = (sql: SqlStorage) =>
      sql.exec(
        "INSERT INTO hone_forgotten(team_id,film,number,color,at) VALUES('t','game-first',9,1,1)",
      );
    expect(
      await checked(["9", "17", "10", "30", "22"], { before: forget }),
    ).toEqual({ log: [], error: [] });
  });

  it("counts only our sweaters", async () => {
    // The other sweaters hold one sure stretch, of a 10.
    expect(
      await line(["9", "17", "10", "30", "22"], {
        before: (sql) => colors(sql, "first", 6, 1),
      }),
    ).toMatchObject({
      onSeconds: 4.1,
      onStretches: 1,
      offStretches: 0,
      noside: 0,
    });
  });

  it("counts nobody's when it does not know our color", async () => {
    expect(
      await line(["9", "17", "10", "30", "22"], {
        before: (sql) => colors(sql, "first", 0, 0),
      }),
    ).toMatchObject({ onStretches: 0, offStretches: 0, noside: 6 });
  });

  it("leaves the film done when the count fails", async () => {
    const { error } = await checked(["9", "17", "10", "30", "22"], {
      fail: true,
    });
    expect(error).toEqual([
      JSON.stringify({ event: "film_sheet_check_failed" }),
    ]);
  });
});
