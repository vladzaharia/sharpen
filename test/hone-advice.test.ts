import { runInDurableObject } from "cloudflare:test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type AdviceMoment, saveAdvice } from "../src/team/coaching/advice";
import { clipLocation, reviewEvidence } from "../src/team/coaching/evidence";
import { forgetFilm } from "../src/team/coaching/forget";
import type { NumberRow } from "../src/team/coaching/record/carry";
import {
  type PathRow,
  type Shift,
  unpackPart,
} from "../src/team/coaching/record/form";
import {
  colorDisputed,
  ownColor,
  ownColorNamed,
} from "../src/team/coaching/record/grant";
import {
  checkLate,
  putFix,
  writeNumbers,
} from "../src/team/coaching/record/numbers";
import { teamModule } from "../src/team/module";
import example from "./fixtures/advice/example.json" with { type: "json" };
import madeUp from "./fixtures/record/made-up.json";
import { userId, workshop } from "./helpers";
import { expectLogs, loggedLines } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());

const now = Date.UTC(2030, 0, 15, 20) / 1000;
const start = now - 2 * 86400;
const read = madeUp.numbers as unknown as NumberRow[];
// Path 1, shift 1, is 9 first and 17 later.
const [nine, seventeen] = read.filter((r) => r[0] === 1) as [
  NumberRow,
  NumberRow,
];
const middle = (row: NumberRow) => Math.round((row[5] + row[6]) / 2);

async function drawn() {
  const loaded = async (name: "paths" | "shifts") =>
    (await unpackPart(
      name,
      Uint8Array.from(atob(madeUp.files[name][0]), (c) => c.charCodeAt(0))
        .buffer,
      madeUp.head as never,
    )) as never;
  return {
    paths: (await loaded("paths")) as PathRow[],
    shifts: (await loaded("shifts")) as Shift[],
  };
}

function job(sql: SqlStorage, id: string, at = start) {
  sql.exec(
    `INSERT INTO games(id,team_id,kind,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at)
      VALUES (?1,'t','game',?2,?2+3600,'America/Los_Angeles','2030-01-13','12:00','Wolves','manual','final',0,0)`,
    id,
    at,
  );
  sql.exec(
    `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
      home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
      VALUES (?1,'t',?1,?1,'own','game',?2,'complete',?3,?3,?3,?3+3600,'t',json_array('name','wolves'),'Ours','Wolves',
        'home','{}','{}',1,'{"complete":false,"replay":{"parts":1,"mapped":true}}')`,
    id,
    userId,
    at,
  );
  for (const [person, number] of [
    ["t-a", 9],
    ["t-b", 17],
  ] as const)
    sql.exec(
      "INSERT INTO hone_numbers(job,number,person_id,goalie) VALUES (?,?,?,0)",
      id,
      number,
      person,
    );
  // Staff said what both teams wear.
  sql.exec(
    "UPDATE hone_studies SET home_color=1,away_color=6 WHERE team_id='t' AND source='game-'||?",
    id,
  );
}

const moment = (
  kind: AdviceMoment["kind"],
  at: number,
  says: 0 | 1,
  more: Partial<AdviceMoment> = {},
): AdviceMoment => ({
  kind,
  at,
  path: 1,
  shift: 1,
  says,
  question: true,
  readers: [
    { answer: says ? "yes" : "no", confidence: 90 },
    { answer: says ? "yes" : "no", confidence: 85 },
  ],
  published: true,
  clip: { from: at / 10 - 1, to: at / 10 + 1 },
  ...more,
});

const moments = [
  moment("onTime", middle(nine), 1),
  moment("recovery", middle(seventeen), 0),
  moment("change", middle(nine) + 1, 1, { question: false, readers: null }),
  moment("pass", middle(nine) + 2, 1, { published: false }),
];

async function reviewed(
  check: (sql: SqlStorage) => void,
  given: AdviceMoment[] = moments,
  alter?: (record: Awaited<ReturnType<typeof drawn>>) => void,
) {
  const record = await drawn();
  alter?.(record);
  const { paths, shifts } = record;
  await runInDurableObject(workshop(), (_, { storage }) => {
    const { sql } = storage;
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1)",
    );
    job(sql, "first");
    expect(writeNumbers(sql, "t", "game-first", read, { paths, shifts })).toBe(
      true,
    );
    saveAdvice(
      sql,
      "first",
      given,
      { sides: madeUp.head.sides, paths, shifts },
      3600,
      now,
    );
    check(sql);
  });
}

const found = (sql: SqlStorage, person: string | undefined, staff = false) =>
  reviewEvidence(sql, "t", now, person, staff).report;
/** What one player has: the habit, how often it was done and out of how many. */
const own = (sql: SqlStorage, person: string) =>
  found(sql, person)
    .personal.map((f) => [f.key, f.hits, f.seen])
    .sort();
const nothing = (sql: SqlStorage) => {
  expect(found(sql, "t-a").personal).toEqual([]);
  expect(
    found(sql, undefined, true).players.find((p) => p.id === "t-a")?.findings ??
      [],
  ).toEqual([]);
};

describe("advice from the tracking", () => {
  it("gives each player their own moments, what went well and what did not", async () => {
    await reviewed((sql) => {
      expect(own(sql, "t-a")).toEqual([
        ["change", 1, 1],
        ["onTime", 1, 1],
      ]);
      expect(own(sql, "t-b")).toEqual([["returning", 0, 1]]);
      const [clip] = found(sql, "t-a").personal.find((f) => f.key === "onTime")!
        .games[0]!.clips;
      const at = middle(nine) / 10;
      expect(clip).toMatchObject({
        replay: { start: at - 1, end: at + 1 },
        reel: "game-first",
        matched: true,
        at,
      });
      expect(
        clipLocation(sql, "t", now, "t-a", false, undefined, clip!.id, true),
      ).toMatchObject({ job: "first" });
      // A teammate's clip is not theirs to play.
      expect(
        clipLocation(sql, "t", now, "t-b", false, undefined, clip!.id, true),
      ).toBeNull();
      expect(
        found(sql, undefined, true)
          .players.map((p) => p.id)
          .sort(),
      ).toEqual(["t-a", "t-b"]);
    });
  });

  it.each(["left out", "forgotten"])(
    "says nothing of somebody %s after the review",
    async (how) => {
      await reviewed((sql) => {
        if (how === "forgotten") forgetFilm(sql, "t-a", now);
        else
          sql.exec(
            "INSERT INTO lineup_excluded(person_id,at) VALUES ('t-a',1)",
          );
        nothing(sql);
      });
    },
  );

  it("says nothing of a sweater that nobody wears as their own", async () => {
    await reviewed((sql) => {
      sql.exec("UPDATE hone_numbers SET disputed=1 WHERE person_id='t-a'");
      nothing(sql);
      expect(own(sql, "t-b")).toEqual([["returning", 0, 1]]);
    });
  });

  it("moves a moment with a number put right by hand", async () => {
    await reviewed((sql) => {
      putFix(sql, "t", "game-first", {
        path: 1,
        first: nine[5],
        moment: nine[5],
        number: 17,
        by: userId,
        at: now,
      });
      nothing(sql);
      expect(own(sql, "t-b")).toEqual(
        expect.arrayContaining([
          ["change", 1, 1],
          ["onTime", 1, 1],
        ]),
      );
    });
  });

  it("is nothing for a record without moments", async () => {
    await reviewed((sql) => {
      expect(found(sql, "t-a").personal).toEqual([]);
      expect(sql.exec("SELECT * FROM hone_advice").toArray()).toEqual([]);
    }, []);
  });

  it("stands beside an old review, which reads as before", async () => {
    await reviewed((sql) => {
      job(sql, "old", start - 86400);
      sql.exec(
        "INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires) VALUES ('c','old','c','rink',1,5,2,80,?)",
        now + 100,
      );
      sql.exec(
        "INSERT INTO hone_reads(clip,side,metric,observed,confidence,jersey,at,kind) VALUES ('c','home','onTime',0,0.9,9,2,'game')",
      );
      const onTime = found(sql, "t-a").personal.find((f) => f.key === "onTime");
      expect(onTime).toMatchObject({ hits: 1, seen: 2 });
      expect(onTime?.games.map((g) => g.id)).toEqual(["first", "old"]);
    });
  });

  // Ours on the sheet read in color 1, theirs in color 6.
  const ours = [9, 17, 22, 30, 61];
  const theirs = [4, 41, 42, 43, 44];
  const sheet = (sql: SqlStorage, mine: number[], other: number[]) => {
    sql.exec("DELETE FROM game_player_stats");
    for (const [team, numbers] of [
      ["t", mine],
      ["opponent", other],
    ] as const)
      for (const n of numbers)
        sql.exec(
          `INSERT INTO game_player_stats(provider,league_ref,game_ref,player_ref,league_team_ref,sheet_name,sheet_number,source,sheet_hash,fetched_at)
            VALUES ('team','t','first',?1||'-'||?2,?1,'x',?2,'upload','h',0)`,
          team,
          String(n),
        );
  };
  const unset = (sql: SqlStorage) =>
    sql.exec(
      "UPDATE hone_studies SET home_color=NULL,away_color=NULL WHERE source='game-first'",
    );
  const mine = [
    ["change", 1, 1],
    ["onTime", 1, 1],
  ];

  it("tells our color by the sheets when staff set none, also one that came later", async () => {
    await reviewed((sql) => {
      unset(sql);
      nothing(sql);
      sheet(sql, ours, theirs);
      expect(own(sql, "t-a")).toEqual(mine);
      // Corrected: it was the other way round.
      sheet(sql, theirs, ours);
      nothing(sql);
    });
  });

  it("guesses nothing where both teams have nearly the same numbers", async () => {
    await reviewed((sql) => {
      unset(sql);
      sheet(sql, [9, 17, 22, 30, 4], [9, 17, 22, 30, 10]);
      nothing(sql);
      expect(found(sql, "t-b").personal).toEqual([]);
    });
  });

  it("keeps staff's color over the film's, and logs that they differ", async () => {
    await reviewed((sql) => {
      sheet(sql, ours, theirs);
      expect(own(sql, "t-a")).toEqual(mine);
      const differs = () =>
        loggedLines().filter((l) => l.includes("film_color_differs")).length;
      const again = () => {
        sql.exec("UPDATE hone_path_films SET checked=0");
        checkLate(sql, "t", "first");
      };
      expectLogs("film_color_differs");
      again();
      expect(differs()).toBe(0);
      sql.exec(
        "UPDATE hone_studies SET home_color=6,away_color=1 WHERE source='game-first'",
      );
      again();
      expect(differs()).toBe(1);
      nothing(sql);
    });
  });

  it("knows our side without a color's name by the sheets alone, never by a color", async () => {
    await reviewed((sql) => {
      // Ours was the darker side, theirs is white.
      sql.exec(
        "UPDATE hone_paths SET color=CASE color WHEN 1 THEN 17 ELSE 1 END",
      );
      const told = () => [
        ownColor(sql, "first"),
        ownColorNamed(sql, "first"),
        colorDisputed(sql, "first"),
      ];
      const wore = (home: number | null, away: number | null) =>
        sql.exec(
          "UPDATE hone_studies SET home_color=?,away_color=?",
          home,
          away,
        );
      // Not known which side is ours, also when staff say black: no side has that name.
      wore(null, null);
      expect(told()).toEqual([undefined, undefined, false]);
      wore(2, 1);
      expect(told()).toEqual([2, 2, false]);
      sheet(sql, ours, theirs);
      expect(told()).toEqual([17, 2, false]);
      wore(null, null);
      expect(told()).toEqual([17, undefined, false]);
      // Read as white in a clip: that is what the others wear.
      sql.exec(
        `INSERT INTO hone_clips(id,job,source,angle,start,end,at,score,expires)
          VALUES ('read','first','cut','rink',1,5,3,95,9999999999)`,
      );
      sql.exec(
        `INSERT INTO hone_reads(clip,side,metric,observed,confidence,at,jersey_points)
          SELECT 'read',our_side,'touch',1,.9,0,json_object('color',1) FROM hone_jobs WHERE id='first'`,
      );
      expect(told()).toEqual([17, undefined, false]);
      sheet(sql, [], []);
      expect(told()).toEqual([1, 1, false]);
      sheet(sql, ours, theirs);
      // Staff's word stays where it is the color of the others.
      wore(1, 2);
      expect(told()).toEqual([1, 1, true]);
      // The other way round: white is ours.
      sheet(sql, theirs, ours);
      expect(told()).toEqual([1, 1, false]);
    });
  });

  /** The film as a scrimmage, every sweater of ours in color 1. */
  const scrimmage = (sql: SqlStorage, opponent: string) => {
    sql.exec("UPDATE games SET kind='scrimmage',opponent=?", opponent);
    sql.exec(
      "UPDATE hone_jobs SET kind='scrimmage',request=? WHERE id='first'",
      JSON.stringify({
        assignment: {
          numbers: [9, 17].map((number) => ({
            number,
            color: 1,
            goalie: false,
          })),
        },
      }),
    );
    sql.exec("UPDATE hone_numbers SET color=1");
  };
  const wearing = (sql: SqlStorage, home: number, away: number) =>
    sql.exec("UPDATE hone_studies SET home_color=?,away_color=?", home, away);
  const spoken = (sql: SqlStorage) => [own(sql, "t-a"), own(sql, "t-b")];
  const both = [mine, [["returning", 0, 1]]];

  it("speaks in our own scrimmage, where both sides are ours", async () => {
    await reviewed((sql) => {
      unset(sql);
      scrimmage(sql, "");
      sheet(sql, ours, theirs);
      expect(spoken(sql)).toEqual(both);
    });
  });

  it("says nothing of a scrimmage against another team while our color is open, nor of the others in it", async () => {
    await reviewed((sql) => {
      scrimmage(sql, "Wolves");
      // We wear 1.
      wearing(sql, 1, 6);
      expect(spoken(sql)).toEqual(both);
      unset(sql);
      expect(ownColor(sql, "first")).toBeUndefined();
      expect(spoken(sql)).toEqual([[], []]);
      // We wear 6: whoever wore 1 skated for the others.
      wearing(sql, 6, 1);
      expect(spoken(sql)).toEqual([[], []]);
      // Staff's answer that both sides are ours.
      wearing(sql, 0, 0);
      expect(spoken(sql)).toEqual(both);
    });
  });

  it("reads the record once for a film, and again only when who it may be moved", async () => {
    await reviewed((sql) => {
      let reads = 0;
      const counted = {
        exec: (query: string, ...values: unknown[]) => {
          if (/SELECT record\b/.test(query)) reads += 1;
          return sql.exec(query, ...values);
        },
      } as SqlStorage;
      const read = () => [own(counted, "t-a"), own(counted, "t-b")];
      expect(read()).toEqual(both);
      expect(read()).toEqual(both);
      expect(reads).toBe(1);
      putFix(sql, "t", "game-first", {
        path: 1,
        first: nine[5],
        moment: nine[5],
        number: 17,
        by: userId,
        at: now,
      });
      expect(read()[0]).toEqual([]);
      read();
      expect(reads).toBe(2);
    });
  });

  it("keeps no forgotten player's sweater with the answers", async () => {
    await reviewed((sql) => {
      expect(own(sql, "t-a")).not.toEqual([]);
      const told = () => sql.exec("SELECT told FROM hone_advice").one().told;
      expect(told()).toContain("9/1");
      forgetFilm(sql, "t-a", now);
      expect(told()).toBeNull();
    });
  });

  // A moment of a path at a time, shown to whoever the old decision took it for.
  const seen = (path: number, shift: number, at: number) =>
    moment("onTime", at, 1, { path, shift });
  const wears = (sql: SqlStorage, person: string, number: number) =>
    sql.exec(
      "UPDATE hone_numbers SET number=? WHERE person_id=?",
      number,
      person,
    );
  const row = (sql: SqlStorage, ...cells: NumberRow) =>
    sql.exec(
      "INSERT INTO hone_paths(team_id,film,path,number,color,reads,sure,first,last) VALUES ('t','game-first',?,?,?,?,?,?,?)",
      ...cells,
    );

  it("says nothing of a sweater that two wear at once, as the figures do", async () => {
    await reviewed(
      (sql) => {
        wears(sql, "t-b", 10);
        nothing(sql);
        expect(found(sql, "t-b").personal).toEqual([]);
      },
      [seen(2, 2, 140)],
    );
  });

  // A number that nobody else wears, surely read, on a shift sure throughout.
  it.each([
    { path: "an opponent's", side: "b" as const, said: false },
    { path: "our", side: "a" as const, said: true },
  ])("reads our player on $path path: $said", async ({ side, said }) => {
    await reviewed(
      (sql) => {
        wears(sql, "t-b", 61);
        sql.exec("DELETE FROM hone_paths WHERE path=3");
        row(sql, 3, 61, 1, 30, 97, 100, 400);
        expect(found(sql, "t-b").personal.length > 0).toBe(said);
      },
      [seen(3, 3, 200)],
      ({ paths, shifts }) => {
        (paths.find((p) => p[0] === 3) as PathRow)[3] = side;
        const shift = shifts.find((s) => s.id === 3) as Shift;
        shift.side = side;
        shift.sure = [[97, 501]];
      },
    );
  });

  it("leaves our color open when the color left over has none of our own numbers", async () => {
    await reviewed((sql) => {
      unset(sql);
      sql.exec("DELETE FROM hone_paths");
      const read = (color: number, numbers: number[]) => {
        for (const n of numbers)
          row(sql, color * 100 + n, n, color, 3, 94, 0, 9);
      };
      // Theirs read as two colors, and two of ours in the third.
      read(6, [4, 41, 42, 43, 44, 45, 46, 47, 48, 49]);
      read(7, [50, 51, 52, 53]);
      read(1, [17, 22]);
      sheet(sql, ours, [...theirs, 9, 45, 46, 47, 48, 49, 50, 51, 52, 53]);
      expect(ownColor(sql, "first")).toBeUndefined();
    });
  });

  it("keeps of a record only what says who it was", async () => {
    const { paths, shifts } = await drawn();
    // A game's worth of shifts, sure in a new way at every other moment.
    const many = Array.from({ length: 600 }, (_, i) => ({
      ...(shifts[0] as Shift),
      id: i + 100,
      parts: [] as Shift["parts"],
      sure: Array.from({ length: 300 }, (_, k) => [
        90 + (k % 2),
        2,
      ]) as Shift["sure"],
    }));
    await reviewed((sql) => {
      saveAdvice(
        sql,
        "first",
        moments,
        { sides: madeUp.head.sides, paths, shifts: [...shifts, ...many] },
        3600,
        now,
      );
      const cursor = sql.exec<{ bytes: number }>(
        "SELECT length(record)+length(moments) bytes FROM hone_advice",
      );
      const rows = cursor.toArray();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.bytes).toBeLessThan(60_000);
      expect(JSON.stringify(many).length).toBeGreaterThan(600_000);
      expect(own(sql, "t-a")).toEqual(mine);
    });
  });

  it("goes with a film that is withdrawn", async () => {
    await reviewed((sql) => {
      sql.exec("UPDATE hone_jobs SET state='withdrawn' WHERE id='first'");
      expect(sql.exec("SELECT job FROM hone_advice").toArray()).toEqual([]);
    });
  });

  it("takes the moments the film side sends, as agreed", async () => {
    const sent = example.status.advice as AdviceMoment[];
    await reviewed((sql) => {
      expect(
        sql.exec("SELECT COUNT(*) n FROM hone_clips WHERE job='first'").one().n,
      ).toBe(sent.filter((m) => m.published).length);
    }, sent);
  });
});
