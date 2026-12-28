import { env, runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import { InputError } from "../src/errors";
import { forgetFilm } from "../src/team/coaching/forget";
import type { NumberRow } from "../src/team/coaching/record/carry";
import { filmFigures } from "../src/team/coaching/record/figures";
import {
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
} from "../src/team/coaching/record/grant";
import { openRecord } from "../src/team/coaching/record/judge";
import {
  filmOf,
  numbersOf,
  putFix,
  putTap,
  type Tap,
  waitingOf,
  writeNumbers,
} from "../src/team/coaching/record/numbers";
import { Places } from "../src/team/coaching/record/places";
import { storeOurs } from "../src/team/coaching/record/store";
import { filmTaps, pressTap } from "../src/team/coaching/record/taps";
import {
  DEFAULT_CHOICES,
  joinPlayers,
  linkAccount,
  unlinkAccount,
} from "../src/team/merge";
import { teamModule } from "../src/team/module";
import madeUp from "./fixtures/record/made-up.json";
import { guildId, userId, workshop } from "./helpers";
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
const [_nine, _seventeen] = read.filter((r) => r[0] === 1) as [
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
  { kind = "game", level = "own", state = "complete", mapped = true } = {},
) {
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
      home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
      VALUES (?1,'t',?2,?1,?3,?4,?5,?6,?7,?7,?7,?7+3600,'t',json_array('name','wolves'),'Ours','Wolves','home','{}','{}',
        ?6='complete',CASE ?6 WHEN 'complete' THEN '{"complete":false,"replay":{"parts":1,"mapped":${mapped}}}' END)`,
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
async function seed(kind = "game", mapped = true) {
  const drawn = await opened();
  await db((sql) => {
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1)",
    );
    game(sql, "first", kind);
    job(sql, "first", "first", { kind, mapped });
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
const _whose = (grant: RecordGrant, drawn: Drawn) =>
  Object.keys(counted(grant, drawn));
const _table = (sql: SqlStorage) => [
  ...sql
    .exec("SELECT path,number FROM hone_paths ORDER BY film,path,first")
    .raw<[number, number | null]>(),
];
const wornOn = (rows: NumberRow[] | undefined, path: number) =>
  rows?.filter((r) => r[0] === path).map((r) => r[1]);
/** Neither the number that was forgotten nor the other one of their shift, whoever asks. */
function _hidden(sql: SqlStorage, drawn: Drawn, id = "game-first") {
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

const film = () => (env as Env).HONE_FILM;
async function filmed(mapped = true) {
  const drawn = await seed("game", mapped);
  const prefix = await db((sql) => granted(sql, null, true).prefix);
  await film().put(headKey(prefix), JSON.stringify(head));
  for (const name of ["paths", "shifts", "clock"] as const) {
    const part = head.parts[name];
    if (!part) continue;
    const files = (madeUp.files as Record<string, Record<string, string>>)[
      name
    ];
    for (const [n, gz] of Object.entries(files ?? {}))
      await film().put(
        recordKey(prefix, name, part.make, Number(n), part.files),
        Uint8Array.from(atob(gz), (c) => c.charCodeAt(0)),
      );
  }
  return drawn;
}
const access = (who: string) => () => ({
  ...viewer(who),
  readOnly: false,
});
const read_ = (who: string) =>
  runInDurableObject(workshop(), (_, ctx) =>
    filmTaps(ctx.storage.sql, film(), access(who), "game-first"),
  );
const press = (who: string, shift: string, answer: "me" | "not" | null) =>
  runInDurableObject(workshop(), (_, ctx) =>
    pressTap(ctx.storage, film(), access(who), "game-first", { shift, answer }),
  );
/** The shifts that count as a player's own now. */
const own = async (who: string, drawn: Drawn) => [
  ...(await db((sql) => readers(granted(sql, who), drawn))).mine,
];

// Nothing read on shifts 1 and 2: either could be 9's or 17's. 8 is 22's.
const unread = read.filter((r) => r[0] > 2);
/** A sure reading of a number on the whole of shift 2. */
const on2 = (number: number): NumberRow => [2, number, 1, 10, 94, 20, 300];
async function asked(mapped = true) {
  const drawn = await filmed(mapped);
  await db((sql) => writeNumbers(sql, "t", "game-first", unread, drawn));
  return drawn;
}

describe("Is this you?", () => {
  it("asks the longest open shift first and counts a Me at once, for that player alone", async () => {
    const drawn = await asked();
    const before = await read_("t-a");
    expect(before?.questions).toBe(2);
    expect(before?.ask.map((q) => q.shift)).toEqual(["1.50", "2.0"]);
    const after = await press("t-a", "1.50", "me");
    expect(after?.answered).toMatchObject([{ shift: "1.50", answer: "me" }]);
    // Shift 2 is at the same time as the one that is theirs now.
    expect(after?.ask).toEqual([]);
    expect(await own("t-a", drawn)).toEqual([1]);
    expect(after?.mine).toEqual([5]);
    expect((await read_("t-b"))?.answered).toEqual([]);
    expect(await own("t-b", drawn)).toEqual([]);
    await db((sql) => {
      // The rows and what staff count are as they were.
      expect(wornOn(numbersOf(sql, "t", "game-first"), 1)).toEqual([]);
      expect(granted(sql, null, true).taps).toBeUndefined();
    });
    // Twice is once, and taking it back leaves nothing.
    await press("t-a", "1.50", "me");
    const back = await press("t-a", "1.50", null);
    expect(back?.answered).toEqual([]);
    expect(await own("t-a", drawn)).toEqual([]);
  });

  it("takes a Not me out of their shifts", async () => {
    const drawn = await filmed();
    const film_ = await db((sql) => filmOf(granted(sql, "t-c").prefix));
    await db((sql) =>
      putTap(sql, "t", film_, {
        ...{ person_id: "t-c", path: 8, first: 0, answer: "not", at: 1 },
      }),
    );
    expect(await own("t-c", drawn)).toEqual([]);
  });

  it("counts for neither when two say Me to one shift", async () => {
    const drawn = await asked();
    await press("t-a", "2.0", "me");
    await press("t-b", "2.0", "me");
    expect(await own("t-a", drawn)).toEqual([]);
    expect(await own("t-b", drawn)).toEqual([]);
    expect((await read_("t-a"))?.answered).toMatchObject([{ answer: "me" }]);
    await press("t-b", "2.0", null);
    expect(await own("t-a", drawn)).toEqual([2]);
  });

  it("has nothing for a goalie, somebody left out or forgotten, or a film gone", async () => {
    const drawn = await asked();
    await press("t-a", "2.0", "me");
    await db((sql) => {
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('t-a',1)");
    });
    expect(await read_("t-a")).toBeUndefined();
    await db((sql) => {
      sql.exec("DELETE FROM lineup_excluded");
      forgetFilm(sql, "t-a", now);
      expect(sql.exec("SELECT 1 FROM hone_taps").toArray()).toEqual([]);
    });
    expect(await read_("t-a")).toBeUndefined();
    const goalie = read.map((r) => r.with(0, 5) as NumberRow).slice(0, 1);
    await db((sql) => writeNumbers(sql, "t", "game-first", goalie, drawn));
    expect(await read_("t-a")).toBeUndefined();
    await press("t-b", "2.0", "me");
    await db((sql) => {
      sql.exec("UPDATE hone_jobs SET state='withdrawn',active=0");
      expect(sql.exec("SELECT 1 FROM hone_taps").toArray()).toEqual([]);
    });
    expect(await read_("t-b")).toBeUndefined();
  });

  it("asks nothing of a film without a lens, where no skater could be marked", async () => {
    await asked(false);
    expect(await read_("t-a")).toBeUndefined();
    expect(await press("t-a", "2.0", "me")).toBeUndefined();
  });

  it("keeps an answer through a new reading only where the shift is the same", async () => {
    const drawn = await asked();
    await press("t-a", "2.0", "not");
    await press("t-a", "1.50", "me");
    const [one, two, ...rest] = drawn.shifts as [Shift, Shift, ...Shift[]];
    const shifts = [one, { ...two, parts: [[2, 0, 340]] }, ...rest] as Shift[];
    await db((sql) => {
      writeNumbers(sql, "t", "game-first", unread, { ...drawn, shifts });
      expect(sql.exec("SELECT path FROM hone_taps").toArray()).toEqual([
        { path: 1 },
      ]);
    });
  });

  it("lets a new answer go before the player's own that waits from that time", async () => {
    await asked();
    const wait = (person_id: string, path: number, from: number): Tap => ({
      ...{ person_id, path, first: 0, answer: "not", at: 1 },
      stood: {
        color: 1,
        kind: "skater",
        at: [from, from + 100].map((m) => [m, 9, 9, 1]),
      },
    });
    await db((sql) => {
      putTap(sql, "t", "game-first", wait("t-a", -1, 60));
      putTap(sql, "t", "game-first", wait("t-a", -2, 9000));
      putTap(sql, "t", "game-first", wait("t-b", -3, 60));
    });
    // It shows nowhere: the shift is asked about once more.
    const before = await read_("t-a");
    expect(before?.answered).toEqual([]);
    expect(before?.ask.map((q) => q.shift)).toContain("1.50");
    await press("t-a", "1.50", "me");
    await db((sql) =>
      expect(waitingOf(sql, "t", "game-first").taps.map((t) => t.path)).toEqual(
        [-2, -3],
      ),
    );
  });

  describe("a Not me that waits, and stands on the shifts that may be the one", () => {
    const row = (path: number, first: number, over: Partial<Tap>): Tap => ({
      ...{ person_id: "t-a", path, first, answer: "not", at: 1, ...over },
    });
    const stood: Tap["stood"] = {
      color: 1,
      kind: "skater",
      at: [60, 160].map((m) => [m, 9, 9, 1]),
    };
    /** One of this player's that waits, with what stands for it. */
    const deny = (person_id: string, waits: number, ...on: string[]) =>
      db((sql) => {
        putTap(sql, "t", "game-first", row(waits, 0, { person_id, stood }));
        for (const shift of on) {
          const [path, first] = shift.split(".").map(Number) as [
            number,
            number,
          ];
          const mark = row(path, first, { person_id, of: waits });
          putTap(sql, "t", "game-first", mark);
        }
      });
    const left = () =>
      db((sql) =>
        sql
          .exec<{ who: string; path: number; answer: string; waits: string }>(
            "SELECT person_id who,path,answer,iif(path<0,'itself',waits) waits FROM hone_taps ORDER BY who,path",
          )
          .toArray()
          .map((r) => [r.who, r.path, r.answer, r.waits]),
      );

    it("counts none of them for that player, and nobody else sees it", async () => {
      const drawn = await filmed();
      const numbers = () => db((sql) => numbersOf(sql, "t", "game-first"));
      const before = await numbers();
      expect(await own("t-c", drawn)).toEqual([8]);
      await deny("t-c", -1, "8.0");
      expect(await own("t-c", drawn)).toEqual([]);
      expect(await numbers()).toEqual(before);
      await db((sql) => expect(granted(sql, null, true).taps).toBeUndefined());
      expect((await read_("t-a"))?.answered ?? []).toEqual([]);
    });

    it("is taken back as one, and another player's stays", async () => {
      const drawn = await filmed();
      await deny("t-c", -1, "2.0", "8.0");
      await deny("t-b", -2, "8.0");
      expect((await read_("t-c"))?.answered).toMatchObject([{ shift: "2.0" }]);
      expect((await press("t-c", "8.0", null))?.answered).toEqual([]);
      expect(await left()).toEqual([
        ["t-b", -2, "not", "itself"],
        ["t-b", 8, "not", "-2"],
      ]);
      expect(await own("t-c", drawn)).toEqual([8]);
    });

    it("is one of three answers, on however many shifts it stands", async () => {
      await asked();
      await deny("t-a", -1, "3.0", "4.100", "8.0");
      const before = await read_("t-a");
      expect(before).toMatchObject({ questions: 3, answered: [{}] });
      expect(before?.ask.map((q) => q.shift)).toEqual(["1.50", "2.0"]);
      await press("t-a", "1.50", "not");
      const after = await press("t-a", "2.0", "not");
      expect(after).toMatchObject({ questions: 3, ask: [] });
      expect(after?.answered).toHaveLength(3);
    });

    it.each(["me", "not"] as const)(
      "still waits after a %s on another shift of that time, and after taking it back",
      async (answer) => {
        await asked();
        await deny("t-a", -1, "2.0");
        const waiting = [
          ["t-a", -1, "not", "itself"],
          ["t-a", 2, "not", "-1"],
        ];
        await press("t-a", "1.50", answer);
        expect(await left()).toEqual([
          waiting[0],
          ["t-a", 1, answer, null],
          waiting[1],
        ]);
        await press("t-a", "1.50", null);
        expect(await left()).toEqual(waiting);
      },
    );

    it("ends with a Me on one of them, and was said of the others", async () => {
      const drawn = await asked();
      await deny("t-a", -1, "1.50", "2.0");
      await deny("t-b", -2, "1.50");
      await press("t-a", "2.0", "me");
      expect(await left()).toEqual([
        ["t-a", 1, "not", null],
        ["t-a", 2, "me", null],
        ["t-b", -2, "not", "itself"],
        ["t-b", 1, "not", "-2"],
      ]);
      expect(await own("t-a", drawn)).toEqual([2]);
    });

    it("counts beside what stands for a change that waits, and gives way to one made there", async () => {
      const drawn = await filmed();
      // Shift 1 reads 9 first and 17 later. The 17 is held back.
      const change = (of?: number) =>
        db((sql) =>
          putFix(sql, "t", "game-first", {
            ...{ path: 1, first: 500, moment: 600, number: null },
            ...{ by: "t-d", at: 1, of },
          }),
        );
      /** From when to when some of shift 1 counts for them. */
      const some = () =>
        db((sql) => counted(granted(sql, "t-a"), drawn)[1]?.slice(0, 2));
      await change(-1);
      expect(await some()).toEqual([60, 200]);
      await deny("t-a", -1, "1.50");
      expect(await some()).toBeUndefined();
      // Whoever puts numbers right has said whose shift it is.
      await change();
      expect(await some()).toEqual([60, 200]);
    });

    it("goes with a merged player whole", async () => {
      await asked();
      await deny("t-a", -1, "2.0");
      await runInDurableObject(workshop(), (_, ctx) =>
        ctx.storage.transactionSync(() => {
          const { sql } = ctx.storage;
          sql.exec("DELETE FROM hone_numbers WHERE person_id='t-a'");
          joinPlayers(sql, "t-b", "t-a", "x", now);
        }),
      );
      expect(await left()).toEqual([
        ["t-b", -1, "not", "itself"],
        ["t-b", 2, "not", "-1"],
      ]);
      await press("t-b", "2.0", null);
      expect(await left()).toEqual([]);
    });
  });

  it("refuses a shift that is not asked, and a fourth answer", async () => {
    await asked();
    await expect(press("t-a", "3.0", "me")).rejects.toThrow("Film changed");
    await db((sql) => {
      const film_ = filmOf(granted(sql, "t-a").prefix);
      for (const [path, first] of [
        [3, 0],
        [4, 100],
        [7, 0],
      ] as const)
        putTap(sql, "t", film_, {
          ...{ person_id: "t-a", path, first, answer: "not", at: 1 },
        });
    });
    expect((await read_("t-a"))?.ask).toEqual([]);
    await expect(press("t-a", "1.50", "me")).rejects.toThrow("Film changed");
  });

  it("never counts two shifts of one player at once", async () => {
    const drawn = await asked();
    await press("t-a", "2.0", "not");
    await press("t-a", "1.50", "me");
    await expect(press("t-a", "2.0", "me")).rejects.toThrow(
      "Overlaps another of your shifts",
    );
    expect(await own("t-a", drawn)).toEqual([1]);
    await press("t-a", "2.0", null);
    // A new reading puts 9 on shift 2: what was read stays, the Me on shift 1 does not count.
    await db((sql) =>
      writeNumbers(sql, "t", "game-first", [...unread, on2(9)], drawn),
    );
    expect(await own("t-a", drawn)).toEqual([2]);
  });

  it("refuses a Me that would overlap one that another takes back", async () => {
    const drawn = await asked();
    await press("t-a", "2.0", "me");
    await press("t-b", "2.0", "me");
    // Counted for nobody now, and still theirs to take back.
    await expect(press("t-a", "1.50", "me")).rejects.toThrow("Overlaps");
    await press("t-b", "2.0", null);
    expect(await own("t-a", drawn)).toEqual([2]);
  });

  it("leaves a shift to whoever it is surely read as", async () => {
    const drawn = await asked();
    await press("t-a", "2.0", "me");
    await db((sql) =>
      writeNumbers(sql, "t", "game-first", [...unread, on2(17)], drawn),
    );
    expect(await own("t-a", drawn)).toEqual([]);
    expect(await own("t-b", drawn)).toEqual([2]);
  });

  it("lets only who wears a number now stand in another's way", async () => {
    const drawn = await asked();
    await press("t-a", "2.0", "me");
    await press("t-b", "2.0", "me");
    await db((sql) => {
      sql.exec("INSERT INTO lineup_excluded(person_id,at) VALUES ('t-a',1)");
    });
    expect(await own("t-b", drawn)).toEqual([2]);
    await db((sql) => {
      sql.exec("DELETE FROM lineup_excluded");
      sql.exec("DELETE FROM hone_numbers WHERE person_id='t-a'");
    });
    expect(await own("t-b", drawn)).toEqual([2]);
  });

  it("asks no goalie by assignment", async () => {
    await asked();
    await db((sql) => {
      sql.exec("UPDATE hone_numbers SET goalie=1 WHERE person_id='t-a'");
    });
    expect(await read_("t-a")).toBeUndefined();
    expect(await press("t-a", "2.0", "me")).toBeUndefined();
  });

  it("changes nothing of the team's figures with a Captain's own answer", async () => {
    const drawn = await asked();
    // 9 is read on shift 2, 22 nowhere: shift 8 overlaps it.
    const rows = [...unread.filter((r) => r[0] < 8 || r[0] > 9), on2(9)];
    await db((sql) => writeNumbers(sql, "t", "game-first", rows, drawn));
    const prefix = await db((sql) => granted(sql, null, true).prefix);
    await storeOurs(
      film(),
      prefix,
      "tally",
      Uint8Array.from(atob(madeUp.tally.file), (c) => c.charCodeAt(0)).buffer,
      1,
      madeUp.tally.part,
    );
    const figures = () =>
      runInDurableObject(workshop(), (_, ctx) =>
        filmFigures(
          ctx.storage.sql,
          film(),
          new Places(),
          () => viewer("t-c", true),
          "game-first",
          { number: 9, color: 1 },
        ),
      );
    const before = await figures();
    expect(before?.about).toBe("player");
    await press("t-c", "8.0", "me");
    expect((await read_("t-c"))?.mine).toEqual([0]);
    expect(await figures()).toEqual(before);
  });

  it("names in a question nobody whose number two wear at once", async () => {
    const drawn = await asked();
    const mates = async (rows: NumberRow[]) => {
      await db((sql) => writeNumbers(sql, "t", "game-first", rows, drawn));
      const all = (await read_("t-a"))?.ask ?? [];
      return all.find((q) => q.shift === "2.0")?.with;
    };
    expect(await mates(unread)).toContain("Player t-c");
    // Later two more wear 22 at once: a skater on path 1 and the goalie.
    expect(
      await mates([
        ...unread,
        [1, 4, 1, 31, 94, 60, 200],
        [1, 22, 1, 28, 94, 500, 680],
        [5, 22, 1, 20, 94, 550, 650],
      ]),
    ).toEqual([]);
  });

  it("has nothing to ask while the stored record is another than the one read", async () => {
    const drawn = await asked();
    const [one, two, ...rest] = drawn.shifts as [Shift, Shift, ...Shift[]];
    const shifts = [one, { ...two, parts: [[2, 0, 340]] }, ...rest] as Shift[];
    await db((sql) =>
      writeNumbers(sql, "t", "game-first", unread, { ...drawn, shifts }),
    );
    expect(await read_("t-a")).toBeUndefined();
    await expect(press("t-a", "2.0", "me")).rejects.toThrow("Film changed");
  });

  it("refuses a press where the numbers do not fit", async () => {
    await asked();
    await db((sql) => {
      sql.exec(
        "INSERT INTO hone_paths(team_id,film,path,number,color,reads,sure,first,last) SELECT team_id,film,path,number,color,reads,sure,first+1,last FROM hone_paths WHERE path=5",
      );
    });
    expect(await read_("t-a")).toBeUndefined();
    await expect(press("t-a", "2.0", "me")).rejects.toThrow("Film changed");
  });

  it("says so where a shift was changed by hand after an answer", async () => {
    const drawn = await asked();
    await press("t-a", "2.0", "me");
    await db((sql) => {
      const film_ = filmOf(granted(sql, "t-a").prefix);
      putFix(sql, "t", film_, {
        ...{ path: 2, first: 0, moment: 100, number: null, by: "t-d", at: 1 },
      });
    });
    expect(await own("t-a", drawn)).toEqual([]);
    await expect(press("t-a", "2.0", "not")).rejects.toThrow(
      "Shift can no longer change",
    );
    expect((await read_("t-a"))?.answered).toMatchObject([{ answer: "me" }]);
    expect((await press("t-a", "2.0", null))?.answered).toEqual([]);
  });

  it("moves an answer with a merged player, and back on unlink", async () => {
    await asked();
    await press("t-a", "2.0", "me");
    // Players with a jersey of their own each cannot be joined.
    await db((sql) => {
      sql.exec("DELETE FROM hone_numbers WHERE person_id IN ('t-b','t-d')");
    });
    const whose = () =>
      db((sql) =>
        sql
          .exec<{ person_id: string }>("SELECT person_id FROM hone_taps")
          .toArray()
          .map((r) => r.person_id),
      );
    await runInDurableObject(workshop(), (_, ctx) =>
      ctx.storage.transactionSync(() => {
        const { sql } = ctx.storage;
        sql.exec(
          "INSERT INTO profiles(discord_id,person_id,roles) VALUES (?,'t-a','[]')",
          userId,
        );
        linkAccount(sql, userId, "t-d", DEFAULT_CHOICES, "x", now);
      }),
    );
    expect(await whose()).toEqual(["t-d"]);
    await runInDurableObject(workshop(), (_, ctx) =>
      ctx.storage.transactionSync(() =>
        unlinkAccount(ctx.storage.sql, userId, "x", now),
      ),
    );
    expect(await whose()).toEqual(["t-a"]);
    await runInDurableObject(workshop(), (_, ctx) =>
      ctx.storage.transactionSync(() => {
        ctx.storage.sql.exec("DELETE FROM profiles");
        joinPlayers(ctx.storage.sql, "t-b", "t-a", "x", now);
      }),
    );
    expect(await whose()).toEqual(["t-b"]);
  });

  // Whatever is answered, taken back, put right by hand or read again, and in whatever order.
  it.each([7, 11, 23, 42, 91])(
    "keeps each player in one shift at a time, and each shift with one player, order %i",
    async (order) => {
      const drawn = await asked();
      const readings = [
        unread,
        read,
        [...unread, on2(9)],
        [...unread, on2(17)],
        [...unread.filter((r) => r[0] !== 8), [8, 9, 1, 20, 94, 40, 200]],
      ] as NumberRow[][];
      const keys = drawn.shifts.map(
        (s) => `${s.parts[0]?.[0]}.${s.parts[0]?.[1]}`,
      );
      const people = ["t-a", "t-b", "t-c"];
      let seed_ = order;
      const pick = <T>(all: readonly T[]) => {
        seed_ = (seed_ * 48271) % 2147483647;
        return all[seed_ % all.length] as T;
      };
      const check = async (after: string) => {
        const all = await db((sql) =>
          people.map((who) => {
            const grant = granted(sql, who);
            return {
              now: readers(grant, drawn),
              read: readers({ ...grant, taps: undefined }, drawn).mine,
              not: new Set(grant.taps?.not),
            };
          }),
        );
        for (const [i, { now: some, read: was, not }] of all.entries()) {
          for (const id of was)
            if (!not.has(id)) expect(some.mine, after).toContain(id);
          const mine = drawn.shifts.filter((s) => some.mine.has(s.id));
          for (const a of mine)
            for (const b of mine)
              if (a.id !== b.id)
                expect(a.on > b.off || b.on > a.off, `${after} ${i}`).toBe(
                  true,
                );
          for (const other of all.slice(i + 1))
            for (const id of some.mine)
              expect(other.now.mine, after).not.toContain(id);
        }
        for (let m = 0; m < head.seconds * 10; m += 10) {
          const whose = new Set<number>();
          for (const { now: some } of all) {
            const at = drawn.shifts.filter((s) => some.figure(s.id, m / 10));
            expect(at.length, `${after} at ${m}`).toBeLessThan(2);
            for (const { id } of at) {
              expect(whose, `${after} at ${m}`).not.toContain(id);
              whose.add(id);
            }
          }
        }
      };
      const film_ = await db((sql) => filmOf(granted(sql, "t-a").prefix));
      const done: string[] = [];
      for (let step = 0; step < 50; step++) {
        const what = pick([0, 1, 2, 3, 4, 5, 6, 7]);
        const who = pick(people);
        const shift = pick(keys.slice(0, 2).concat(keys.slice(7, 8)));
        const answer = pick(["me", "me", "not", null] as const);
        done.push(`${what} ${who} ${shift} ${answer}`);
        if (what < 4)
          await press(who, shift, answer).catch((error) => {
            if (!(error instanceof InputError)) throw error;
          });
        // As stored from any order, also one no press would leave behind.
        else if (what === 4)
          await db((sql) => {
            const [path, first] = shift.split(".").map(Number) as [
              number,
              number,
            ];
            putTap(sql, "t", film_, {
              ...{ person_id: who, path, first },
              ...{ answer: answer ?? "me", at: step },
            });
          });
        else if (what === 5)
          await db((sql) => {
            sql.exec("DELETE FROM hone_taps WHERE person_id=?", who);
          });
        else if (what === 6)
          await db((sql) => {
            sql.exec("DELETE FROM hone_number_fixes");
            if (answer === "not")
              putFix(sql, "t", film_, {
                ...{ path: 2, first: 0, moment: 100, number: null },
                ...{ by: "t-d", at: step },
              });
          });
        else
          await db((sql) =>
            writeNumbers(sql, "t", "game-first", pick(readings), drawn),
          );
        await check(done.slice(-4).join("; "));
      }
    },
  );
});
