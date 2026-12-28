import { env, runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import { admitGame } from "../src/team/coaching/admission";
import type { BudgetQuote } from "../src/team/coaching/budget";
import { lifecycle } from "../src/team/coaching/jobs";
import { nameScrimmage } from "../src/team/coaching/name-scrimmage";
import type { NumberRow } from "../src/team/coaching/record/carry";
import {
  type Head,
  headKey,
  type PathRow,
  recordKey,
  type Shift,
  unpackPart,
} from "../src/team/coaching/record/form";
import { ownSweaters, recordGrant } from "../src/team/coaching/record/grant";
import { filmTaps } from "../src/team/coaching/record/taps";
import {
  disputeScrimmage,
  linkScrimmage,
  scrimmageHistory,
} from "../src/team/coaching/scrimmages";
import { replayOverlaps } from "../src/team/coaching/study-pairs";
import { saySweater } from "../src/team/coaching/sweater-asks";
import type { Sweater } from "../src/team/coaching/sweater-types";
import { teamModule } from "../src/team/module";
import madeUp from "./fixtures/record/made-up.json";
import { guildId, userId, workshop } from "./helpers";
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

const HOUR = 3600;
const now = Date.UTC(2030, 0, 20, 12) / 1000;
const starts = now - 30 * HOUR;
const runtime = {
  HONE_PROCESSING: "on",
  HONE_LIVEBARN_EMAIL: "test-only@example.invalid",
  HONE_LIVEBARN_PASSWORD: "test-only-password",
  HONE_OPENAI_API_KEY: "test-only",
};
const [WHITE, YELLOW] = [1, 6];
const head = madeUp.head as unknown as Head;
const run = <T>(fn: (storage: DurableObjectStorage) => T) =>
  runInDurableObject(workshop(), (_, { storage }) => fn(storage));
const kit = (primary: string) => ({ primary, secondary: "#112233" });

function scrimmage(sql: SqlStorage, id: string) {
  sql.exec(
    `INSERT INTO games(id,team_id,kind,starts_at,ends_at,time_zone,local_date,local_time,opponent,rink,source,status,created_at,updated_at)
      VALUES (?1,'t','scrimmage',?2,?2+3600,'America/Los_Angeles','2030-01-19','06:00','Scrimmage','Sno-King Renton Large Ice','manual','scheduled',0,0)`,
    id,
    starts,
  );
}
/** t-a to t-d are In. t-a is known by 9, t-b by 17 and t-c by 22 on the league roster. */
function seed(sql: SqlStorage) {
  seedTeam(sql, "t");
  sql.exec(
    "UPDATE teams SET jerseys=? WHERE id='t'",
    JSON.stringify({
      jerseyColors: { home: kit("#ffffff"), away: kit("#ffe000") },
      loginJersey: "next",
    }),
  );
  scrimmage(sql, "game");
  sql.exec(
    "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted,film_from) VALUES('t',1,1,1,1)",
  );
  for (const [who, number] of [
    ["a", "9"],
    ["b", "17"],
    ["c", "22"],
  ])
    sql.exec(
      `INSERT INTO league_roster(provider,league_ref,season_ref,league_team_ref,player_ref,roster_number,first_seen,last_seen)
        VALUES('p','l','s','mine-t',?,?,1,1)`,
      `ref-t-${who}`,
      number,
    );
  sql.exec(
    "INSERT INTO profiles(discord_id,person_id) SELECT 'account-'||id,id FROM people WHERE id IN ('t-a','t-b','t-c','t-d')",
  );
  for (const who of ["a", "b", "c", "d"])
    sql.exec(
      "INSERT INTO availability(game_id,person_id,status,source,set_by,set_at,first_set_at) VALUES('game',?,'in','web','test',0,0)",
      `t-${who}`,
    );
}
const say = (sql: SqlStorage, who: string, said: Sweater) =>
  saySweater(sql, "game", `t-${who}`, said, starts - HOUR);
const worn = (number: number, color = WHITE): Sweater => ({
  answer: "worn",
  number,
  color,
});

/** A number on a path from one second to another. */
const look = (
  number: number,
  color = WHITE,
  [from, to] = [6, 40],
  path = number,
): NumberRow => [path, number, color, 20, 94, from * 10, to * 10];
/** A number seen twice, far apart. */
const row = (number: number, color = WHITE, path = number) => [
  look(number, color, [6, 16], path),
  look(number, color, [40, 50], path),
];

type Film = {
  rows?: NumberRow[];
  paths?: PathRow[];
  shifts?: Shift[];
  /** What happens while the film is being read. */
  during?: (sql: SqlStorage) => void;
};

function order(storage: DurableObjectStorage) {
  const ordered = admitGame(
    storage,
    runtime,
    { guildId, teamId: "t", gameId: "game" },
    now,
  );
  const dispatch = ordered?.dispatch;
  if (!dispatch) throw new Error(`Not ordered: ${JSON.stringify(ordered)}`);
  const [job] = storage.sql
    .exec<{ quote: string }>(
      "SELECT quote FROM hone_jobs WHERE id=?",
      dispatch.id,
    )
    .toArray();
  return { dispatch, quote: JSON.parse(job?.quote ?? "") as BudgetQuote };
}
const step = (
  storage: DurableObjectStorage,
  id: string,
  update: Parameters<typeof lifecycle>[5],
) =>
  storage.transactionSync(() =>
    lifecycle(
      storage.sql,
      { guildId, teamId: "t", id },
      runtime,
      now,
      true,
      update,
    ),
  );

/** Orders the scrimmage's review as the scheduler does, and hands back what was read. */
function film(storage: DurableObjectStorage, read: Film) {
  const { dispatch, quote } = order(storage);
  const { id } = dispatch;
  expect(dispatch.request.assignment.numbers).toEqual([]);
  step(storage, id, { action: "begin" });
  const { revision } = step(storage, id, { action: "check", delivery: true });
  read.during?.(storage.sql);
  const reviewed = 1;
  const reply = step(storage, id, {
    action: "complete",
    cache: false,
    replay: { parts: 1, mapped: true },
    ...(read.rows && {
      numbers: {
        revision,
        rows: read.rows,
        paths: read.paths ?? [],
        shifts: read.shifts ?? [],
      },
    }),
    result: {
      coverage: {
        complete: false,
        mode: "full",
        seconds: 1200,
        sampledFrames: 6000,
        intervals: [{ start: 0, end: 1200 }],
      },
      reviewed,
      verificationMicros: 1_200,
      ...(quote.screenWindows !== undefined && {
        screening: {
          windows: 150,
          frames: 1200,
          reviewedFrames: 5,
          reviewedSeconds: 11,
          audited: 0,
          openaiMicros: 38_000,
          wideMicros: 22_800,
        },
      }),
      usage: {
        processingMicros: quote.processingMicros,
        recordingMicros: quote.recordingMicros,
        attemptMicros: quote.attemptMicros,
        downloads: quote.downloads,
        downloadMinutes: quote.downloadMinutes,
        footageMinutes: quote.footageMinutes,
        openaiMicros: 51_200,
        anthropicMicros: 0,
      },
      clips: [
        {
          id: "c1",
          angle: "rink",
          start: 94,
          end: 105,
          at: 100.25,
          score: 92,
          reads: [
            {
              side: "home",
              metric: "touch",
              at: 100,
              observed: true,
              confidence: 0.98,
              sideConfidence: 0.99,
            },
          ],
        },
      ],
    },
  });
  expect(reply.state).toBe("complete");
  return id;
}
const named = (sql: SqlStorage) =>
  sql
    .exec<{ person_id: string; number: number; color: number }>(
      "SELECT person_id,number,color FROM hone_numbers ORDER BY person_id",
    )
    .toArray()
    .map((r) => `${r.person_id} ${r.number}/${r.color}`);
/** What a read of these rows names, after these words. */
const names = (
  rows: NumberRow[],
  before: (sql: SqlStorage) => void = () => {},
) =>
  run((storage) => {
    seed(storage.sql);
    before(storage.sql);
    film(storage, { rows });
    return named(storage.sql);
  });

const viewer = {
  ...{ teamId: "t", guildId, userId, now, admin: false, review: false },
  ...{ staff: false, personId: "t-a" },
};
const drawnPart = async <T>(name: "paths" | "shifts") =>
  (await unpackPart(
    name,
    Uint8Array.from(atob(madeUp.files[name]["0"]), (c) => c.charCodeAt(0))
      .buffer,
    madeUp.head as never,
  )) as T;

describe("An automatically read scrimmage", () => {
  it("gives a player who is In their own sweater, and asks Is this you?", async () => {
    const drawn = {
      rows: madeUp.numbers as unknown as NumberRow[],
      paths: await drawnPart<PathRow[]>("paths"),
      shifts: await drawnPart<Shift[]>("shifts"),
    };
    // 9 is read for 14 seconds in the drawn film: a second look far from it.
    const rows = [...drawn.rows, look(9, WHITE, [45, 48], 1)].sort(
      (a, b) => a[0] - b[0] || a[5] - b[5],
    );
    const { id, prefix } = await run((storage) => {
      seed(storage.sql);
      const id = film(storage, { ...drawn, rows });
      const grant = recordGrant(storage.sql, viewer, `game-${id}`);
      if (!grant) throw new Error("No record");
      expect(named(storage.sql)).toContain("t-a 9/1");
      expect(
        ownSweaters(storage.sql, viewer, `game-${id}`, grant),
      ).toMatchObject([{ number: 9, color: WHITE }]);
      return { id, prefix: grant.prefix };
    });
    const bucket = (env as Env).HONE_FILM;
    await bucket.put(headKey(prefix), JSON.stringify(head));
    for (const name of ["paths", "shifts", "clock"] as const) {
      const part = head.parts[name];
      if (!part) continue;
      const files = (madeUp.files as Record<string, Record<string, string>>)[
        name
      ];
      for (const [n, gz] of Object.entries(files ?? {}))
        await bucket.put(
          recordKey(prefix, name, part.make, Number(n), part.files),
          Uint8Array.from(atob(gz), (c) => c.charCodeAt(0)),
        );
    }
    const taps = await run(({ sql }) =>
      filmTaps(sql, bucket, () => viewer, `game-${id}`),
    );
    expect(taps).toBeDefined();
  });

  it("needs no clip reads: the numbers of the record are enough", async () => {
    expect(await names([...row(9), ...row(17), ...row(10)])).toEqual([
      "t-a 9/1",
      "t-b 17/1",
    ]);
  });

  it("1, 2: gives a sweater to the one who named it, and them no roster number", async () => {
    // t-b wears the sweater of t-a: neither gets their own roster number's shifts.
    expect(
      await names([...row(9), ...row(17), ...row(22)], (sql) =>
        say(sql, "b", worn(9)),
      ),
    ).toEqual(["t-b 9/1", "t-c 22/1"]);
  });

  it("2: keeps a named number from the roster also in the other color", async () => {
    expect(
      await names([...row(9, YELLOW)], (sql) => say(sql, "d", worn(9))),
    ).toEqual([]);
  });

  it("3: gives a sweater two people named to nobody", async () => {
    expect(
      await names([...row(9), ...row(17)], (sql) => {
        say(sql, "b", worn(9));
        say(sql, "d", worn(9));
      }),
    ).toEqual([]);
  });

  it("4: matches nobody in goal by their word to a skater", async () => {
    expect(
      await names([...row(9), ...row(17)], (sql) =>
        say(sql, "a", { answer: "goal" }),
      ),
    ).toEqual(["t-b 17/1"]);
  });

  it("4: leaves out who the published lineup has in goal", async () => {
    expect(
      await names([...row(9), ...row(17)], (sql) =>
        sql.exec(
          "INSERT INTO rosters(game_id,state,published_slots,updated_at) VALUES('game','published',?,1)",
          JSON.stringify([{ slot: "G1", personId: "t-a" }]),
        ),
      ),
    ).toEqual(["t-b 17/1"]);
  });

  it("5: names nobody by the roster for a number read in both colors", async () => {
    const rows = [...row(9), ...row(9, YELLOW, 30)];
    expect(await names(rows)).toEqual([]);
  });

  it("5: settles by the word a number that is read in both colors", async () => {
    expect(
      await names([...row(9), ...row(9, YELLOW, 30)], (sql) =>
        say(sql, "a", worn(9, YELLOW)),
      ),
    ).toEqual(["t-a 9/6"]);
  });

  it("6: names nobody by a sweater the film never read", async () => {
    expect(await names([...row(17)], (sql) => say(sql, "a", worn(44)))).toEqual(
      ["t-b 17/1"],
    );
  });

  it("7: names nobody by one short look, whatever they said", async () => {
    expect(
      await names([look(9, WHITE, [6, 20]), look(44, WHITE, [6, 20])], (sql) =>
        say(sql, "d", worn(44)),
      ),
    ).toEqual([]);
  });

  it("matches who skipped by the roster, and nobody who is not there", async () => {
    expect(
      await names([...row(9), ...row(17)], (sql) => {
        say(sql, "a", { answer: "skip" });
        sql.exec("UPDATE availability SET status='out' WHERE person_id='t-b'");
      }),
    ).toEqual(["t-a 9/1"]);
  });

  it("matches who is marked here without having said In", async () => {
    expect(
      await names([...row(9)], (sql) => {
        sql.exec("DELETE FROM availability WHERE person_id='t-a'");
        sql.exec(
          "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES('game','t-a','here','roll-call','test',0)",
        );
      }),
    ).toEqual(["t-a 9/1"]);
  });

  it("keeps nothing of somebody on the forgotten list", async () => {
    expect(
      await names([...row(9), ...row(17), ...row(44)], (sql) => {
        say(sql, "a", worn(44));
        sql.exec(
          "INSERT INTO lineup_excluded(person_id,at) VALUES('t-a',0),('t-b',0)",
        );
      }),
    ).toEqual([]);
  });

  it("uses no word on a date with two scrimmages", async () => {
    expect(
      await names([...row(9), ...row(44)], (sql) => {
        say(sql, "a", worn(44));
        scrimmage(sql, "second");
      }),
    ).toEqual([]);
  });

  it("keeps who spoke, and every number named, from the roster on such a date", async () => {
    expect(
      await names([...row(9), ...row(17), ...row(22)], (sql) => {
        say(sql, "a", worn(44));
        say(sql, "b", { answer: "goal" });
        say(sql, "d", worn(22));
        scrimmage(sql, "second");
      }),
    ).toEqual([]);
  });

  it("names nobody by a sweater read at two places at once", async () => {
    const rows = [...row(9), ...row(9, WHITE, 2), ...row(17)];
    expect(await names(rows)).toEqual(["t-b 17/1"]);
  });

  it("nor by a word about such a sweater", async () => {
    const rows = [...row(9), ...row(9, WHITE, 2), ...row(17)];
    expect(await names(rows, (sql) => say(sql, "d", worn(9)))).toEqual([
      "t-b 17/1",
    ]);
  });

  const MARK =
    "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) SELECT game_id,person_id,'no_show','roll-call','test',0 FROM availability";
  it.each([
    ["waitlisted", "UPDATE availability SET wait_seq=1", []],
    ["not confirmed", "UPDATE availability SET reconfirm=1", []],
    ["on Maybe", "UPDATE availability SET status='maybe'", []],
    ["Out", "UPDATE availability SET status='out'", ["t-a 9/1"]],
    ["a no-show", MARK, ["t-a 9/1"]],
  ])(
    "takes no sweater by the word of somebody %s",
    async (_, change, expected) => {
      expect(
        await names([...row(9)], (sql) => {
          say(sql, "d", worn(9));
          sql.exec(`${change} WHERE person_id='t-d'`);
        }),
      ).toEqual(expected);
    },
  );

  it("takes the word of who said Out and was marked here", async () => {
    expect(
      await names([...row(9), ...row(44)], (sql) => {
        say(sql, "a", worn(44));
        sql.exec("UPDATE availability SET status='out' WHERE person_id='t-a'");
        sql.exec(
          "INSERT INTO attendance(game_id,person_id,status,source,recorded_by,recorded_at) VALUES('game','t-a','here','roll-call','test',0)",
        );
      }),
    ).toEqual(["t-a 44/1"]);
  });

  it("asks three measurements of each of two looks", async () => {
    expect(
      await names([
        [9, 9, WHITE, 1, 94, 60, 60],
        [9, 9, WHITE, 1, 94, 300, 300],
      ]),
    ).toEqual([]);
  });

  it.each([
    ["one unbroken stay", [look(9, WHITE, [6, 27])]],
    ["a path that breaks", [look(9, WHITE, [6, 18]), look(9, WHITE, [19, 40])]],
  ])("takes %s for one look", async (_, rows) => {
    expect(await names(rows)).toEqual([]);
  });

  /** The evening's chart: the league roster gives t-a 9 and t-b 17. */
  const date = "2030-01-19";
  function chart(sql: SqlStorage) {
    const report = scrimmageFixture(date);
    Object.assign(report, { startsAt: starts, endsAt: starts + HOUR });
    report.skaters = report.skaters.map((skater, i) => ({
      ...skater,
      number: [9, 17][i] as number,
    }));
    sql.exec(
      "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
      date,
      JSON.stringify(report),
    );
  }
  const removals: [string, (sql: SqlStorage) => void][] = [
    [
      "a Captain removed",
      (sql) => {
        const who = { ...viewer, personId: "t-c", userId: "c", staff: true };
        linkScrimmage(sql, who, {
          version: scrimmageHistory(sql, who)?.version,
          dates: [date],
          number: 9,
          person: null,
        });
      },
    ],
    [
      "its player disputed",
      (sql) => disputeScrimmage(sql, viewer, `scrimmage-${date}`),
    ],
  ];

  it.each(removals)(
    "gives no sweater that %s before the film",
    async (_, remove) => {
      expect(
        await names([...row(9), ...row(17)], (sql) => {
          chart(sql);
          remove(sql);
        }),
      ).toEqual(["t-b 17/1"]);
    },
  );

  it.each(removals)("nor one that %s during it", (_, remove) =>
    run((storage) => {
      seed(storage.sql);
      film(storage, {
        rows: [...row(9), ...row(17)],
        during: (sql) => {
          chart(sql);
          remove(sql);
        },
      });
      expect(named(storage.sql)).toEqual(["t-b 17/1"]);
    }),
  );

  it("keeps only the removed link away, not the number or the player", async () => {
    expect(
      await names([...row(9), ...row(17), ...row(44)], (sql) => {
        chart(sql);
        removals[0]?.[1](sql);
        say(sql, "d", worn(9));
        say(sql, "a", worn(44));
      }),
    ).toEqual(["t-a 44/1", "t-b 17/1", "t-d 9/1"]);
  });

  it("names nobody again who said That's not me about this game", async () => {
    expect(
      await names([...row(9), ...row(17)], (sql) => {
        sql.exec(
          "INSERT INTO team_audit(team_id,person_id,subject,actor_id,at,after) VALUES('t','t-a','film-correction','a',0,'game')",
        );
      }),
    ).toEqual(["t-b 17/1"]);
  });

  it("names by two looks of three measurements", async () => {
    expect(
      await names([
        [9, 9, WHITE, 3, 94, 60, 70],
        [9, 9, WHITE, 3, 94, 300, 310],
      ]),
    ).toEqual(["t-a 9/1"]);
  });

  it("counts a second color too unsure to name anybody against the roster", async () => {
    expect(
      await names([...row(9), [30, 9, YELLOW, 3, 85, 600, 610], ...row(17)]),
    ).toEqual(["t-b 17/1"]);
  });

  it("gives way to a Captain who says otherwise afterwards", () =>
    run((storage) => {
      const { sql } = storage;
      seed(sql);
      say(sql, "d", worn(44));
      film(storage, { rows: [...row(44), ...row(17)] });
      expect(named(sql)).toEqual(["t-b 17/1", "t-d 44/1"]);
      const date = "2030-01-19";
      const report = scrimmageFixture(date);
      Object.assign(report, { startsAt: starts, endsAt: starts + HOUR });
      report.skaters = report.skaters.map((skater, i) => ({
        ...skater,
        number: [44, 17][i] as number,
      }));
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t',?,?)",
        date,
        JSON.stringify(report),
      );
      const captain = { ...viewer, personId: "t-c", userId: "c", staff: true };
      linkScrimmage(sql, captain, {
        version: scrimmageHistory(sql, captain)?.version,
        dates: [date],
        number: 44,
        person: "t-c",
      });
      expect(named(sql)).toEqual(["t-b 17/1"]);
      // Confirming another color than the film's takes ours away too.
      sql.exec(
        "INSERT OR REPLACE INTO hone_studies(team_id,source,status,due,motion) VALUES('t',?,'ready',0,?)",
        `scrimmage-${date}`,
        JSON.stringify({
          jerseys: [{ number: 17, color: YELLOW, seconds: 120, at: 17 }],
        }),
      );
      linkScrimmage(sql, captain, {
        version: scrimmageHistory(sql, captain)?.version,
        dates: [date],
        number: 17,
        person: "t-b",
        sweater: YELLOW,
        confirmed: true,
      });
      expect(named(sql)).toEqual([]);
    }));

  it("8: leaves the numbers staff gave as they are", () =>
    run((storage) => {
      const { sql } = storage;
      seed(sql);
      say(sql, "a", worn(9));
      const { id } = order(storage).dispatch;
      sql.exec(
        "INSERT INTO hone_numbers(job,person_id,number,goalie,color) VALUES(?,'t-d',9,0,1)",
        id,
      );
      nameScrimmage(sql, "t", id, "game", { clips: [], rows: [...row(17)] });
      expect(named(sql)).toEqual(["t-d 9/1"]);
    }));

  it("never sends its links to the film program, also on another dispatch", () =>
    run((storage) => {
      const { sql } = storage;
      seed(sql);
      const id = film(storage, { rows: [...row(9), ...row(17)] });
      expect(named(sql)).toHaveLength(2);
      sql.exec("UPDATE hone_jobs SET state='running' WHERE id=?", id);
      expect(step(storage, id, { action: "check" })).toMatchObject({
        allowed: true,
        numbers: [],
      });
      sql.exec("UPDATE hone_jobs SET state='reserved' WHERE id=?", id);
      expect(
        step(storage, id, { action: "begin" }).dispatch?.request.assignment
          .numbers,
      ).toEqual([]);
    }));

  it("changes no lineup by what it linked itself", () =>
    run((storage) => {
      const { sql } = storage;
      seed(sql);
      const id = film(storage, { rows: [...row(9), ...row(17)] });
      sql.exec(
        "INSERT INTO team_lineup_method(team_id,method,match_positions,set_by,set_at) VALUES('t','smartmatch',1,'test',0)",
      );
      sql.exec(
        "UPDATE hone_studies SET status='ready',motion=? WHERE source=?",
        JSON.stringify({
          jerseys: [9, 17].map((number) => ({
            number,
            color: WHITE,
            seconds: 120,
            at: 17,
          })),
          pairs: [{ a: 9, b: 17, color: WHITE, seconds: 100, at: 17 }],
        }),
        `game-${id}`,
      );
      // The lineup being drafted, a week on.
      sql.exec(
        `INSERT INTO games(id,team_id,kind,starts_at,ends_at,time_zone,local_date,local_time,opponent,rink,source,status,created_at,updated_at)
          VALUES ('next','t','game',?1,?1+3600,'America/Los_Angeles','2030-01-27','06:00','Wolves','Sno-King Renton Large Ice','manual','scheduled',0,0)`,
        now + 7 * 24 * HOUR,
      );
      expect(replayOverlaps(sql, "t", "next")).toEqual([]);
      // The same links, had staff made them, count.
      sql.exec("UPDATE hone_numbers SET sheet=0");
      expect(replayOverlaps(sql, "t", "next")).toHaveLength(1);
    }));
});
