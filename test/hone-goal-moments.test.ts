import { env, runInDurableObject } from "cloudflare:test";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { Core } from "../src/core/module";
import type { Env } from "../src/env";
import {
  type Anchor,
  anchorsOf,
  filmSecond,
  type TiedGoal,
  tieGoals,
} from "../src/team/coaching/record/anchors";
import type { AgreedGoal } from "../src/team/coaching/record/board";
import {
  type Head,
  headKey,
  MINUTE,
  recordKey,
  type Scoreboard,
} from "../src/team/coaching/record/form";
import {
  deliverGoals,
  goalsWake,
  shownGoals,
} from "../src/team/coaching/record/goals";
import {
  type Film,
  type Moments,
  momentsOf,
  type Stop,
} from "../src/team/coaching/record/moments";
import { keyOf } from "../src/team/coaching/resources";
import { runGameMerged } from "../src/team/league/game-merged";
import { teamModule } from "../src/team/module";
import { TEAM_SCHEMA_MIGRATIONS } from "../src/team/schema";
import { part as boardPart, change } from "./fixtures/record/board";
import { head } from "./fixtures/record/readings";
import scoreboard from "./fixtures/record/scoreboard.json";
import { guildId, userId, workshop } from "./helpers";
import { admitted } from "./hone-admitted-fixture";
import { outbound } from "./setup";
import { seedTeam } from "./smartmatch-golden";
import { useTeamModule } from "./team-stub";

// ---- A made-up game --------------------------------------------------------------

/** Seconds of play, and line-ups at a dot. Everybody else stands by the boards. */
type Script = {
  play: [from: number, to: number][];
  waits: [from: number, to: number, dot: number][];
  /** The puck lies by the right net. */
  puck: [from: number, to: number][];
  end: number;
};
const center = 4;
/**
 * Openers at 1:15, 21:15 and 41:15. Goals at 8:20, 8:55, 30:00 and 50:00 of the film; a stop at center without one at
 * 13:20; another dot in period 3 at 45:00; a second line-up in the first break.
 */
const game: Script = {
  play: [
    ...([75, 500, 523, 535, 558, 800, 823, 1155] as const),
    ...([1275, 1800, 1823, 2355] as const),
    ...([2475, 2700, 2730, 3000, 3023, 3608] as const),
  ].reduce<[number, number][]>((all, at, i) => {
    const last = all.at(-1);
    if (i % 2 && last) last[1] = at;
    else all.push([at, at]);
    return all;
  }, []),
  waits: [
    ...([60, 1260, 2460] as const).map(
      (at) => [at, at + 15, center] as [number, number, number],
    ),
    ...([515, 550, 815, 1815, 3015] as const).map(
      (at) => [at, at + 8, center] as [number, number, number],
    ),
    [1240, 1246, center],
    [2720, 2730, 2],
  ],
  puck: [500, 535, 800, 1800, 3000].map((at) => [at - 5, at]),
  end: 3608,
};
const seconds = 3700;
const goals: Pick<Anchor, "period" | "left">[] = [
  { period: 1, left: 655 },
  { period: 1, left: 620 },
  { period: 2, left: 555 },
  { period: 3, left: 585 },
];
const anchors = goals.map(
  (g): Anchor => ({ ...g, side: "ours", strength: "" }),
);

const on = (list: [number, number, ...number[]][], t: number) =>
  list.find(([from, to]) => t >= from && t < to);
/** Where one of ten skaters is, in feet. */
function place(script: Script, i: number, t: number): [number, number] {
  const dot = on(script.waits, t)?.[2];
  if (dot !== undefined && (i === 4 || i === 5)) {
    const [x, y] = head.rink.dots[dot] as [number, number];
    return [x + (i === 4 ? -2 : 2), y];
  }
  const spot = 30 + 15 * i;
  if (!on(script.play, t)) return [spot, 4];
  return [spot + Math.abs(((t * 15 + i * 7) % 60) - 30) - 15, 4];
}
const net = [186, 42.5] as const;

/** From the second `from` on, as if the camera had begun there, `to` another. */
function film(script: Script, from = 0, to = seconds): Film {
  const looks = (to - from) * 5;
  const puck = {
    x: new Float32Array(looks * 2).fill(Number.NaN),
    y: new Float32Array(looks * 2).fill(Number.NaN),
  };
  puck.x.forEach((_, m) => {
    if (on(script.puck, from + m / 10)) [puck.x[m], puck.y[m]] = net;
  });
  return {
    ...{ looks, puck, rink: head.rink, end: (script.end - from) * 10 },
    ways: Array.from({ length: 10 }, (_, i) => {
      const xy = Array.from({ length: looks }, (_, l) =>
        place(script, i, from + l / 5),
      );
      return {
        side: i % 2 ? "b" : "a",
        first: 0,
        x: Float32Array.from(xy, ([x]) => x),
        y: Float32Array.from(xy, ([, y]) => y),
      };
    }),
  };
}
const found = (from = 0) => {
  const moments = momentsOf(film(game, from));
  if (!moments) throw new Error("No openers");
  return moments;
};
/** Within a second and a half. */
const near = (moment: number | null | undefined, second: number) =>
  expect(Math.abs((moment ?? Number.NaN) / 10 - second)).toBeLessThan(1.5);

describe("the stops a film shows", () => {
  it("finds the openers, the stops at center and the play before each", () => {
    const { starts, end, stops } = found();
    near(starts[0], 75);
    near(starts[1], 1275);
    near(starts[2], 2475);
    expect(end).toBe(36_080);
    expect(stops.map((s) => [s.kind, s.period])).toEqual([
      ["start", 1],
      ["center", 1],
      ["again", 1],
      ["center", 1],
      ["break", 1],
      ["start", 2],
      ["center", 2],
      ["start", 3],
      ["dot", 3],
      ["center", 3],
    ]);
    const scored = stops.filter((s) => ["center", "again"].includes(s.kind));
    for (const [i, at] of [500, 535, 800, 1800, 3000].entries()) {
      near(scored[i]?.whistle, at);
      expect(scored[i]).toMatchObject({ end: "R", by: "puck" });
    }
  });
  it("finds the same in a film that begins just before the first faceoff", () => {
    const { starts, stops } = found(12);
    near(starts[0], 63);
    near(stops[1]?.whistle, 488);
  });
  it("says nothing without three openers", () => {
    expect(momentsOf(film(game, 100))).toBeUndefined();
    expect(momentsOf({ ...film(game), looks: 0, ways: [] })).toBeUndefined();
  });
  // With an hour after it the film has room for three periods from any goal on.
  it.each([58, 100, 510, 900])(
    "takes no goal's faceoff for an opener in a film from second %i on",
    (from) => {
      expect(momentsOf(film(game, from, 4300))).toBeUndefined();
    },
  );
  it.each([
    // The faceoff after it lies as far from the real second opener as openers do.
    ["early in period 1", 160, 100, 23],
    ["in the first minute", 105, 80, 23],
    // As still before it as before an opener: only the period's end tells.
    ["after which nobody plays for a minute", 120, 80, 70],
  ])("nor that of a goal %s", (_, at, from, stop) => {
    const early: Script = {
      ...game,
      play: [[75, at], [at + stop, 500], ...game.play.slice(1)],
      waits: [...game.waits, [at + stop - 8, at + stop, center]],
    };
    expect(momentsOf(film(early))?.starts.map((m) => m / 10)).toHaveLength(3);
    expect(momentsOf(film(early, from))).toBeUndefined();
  });
  it("nor that of a goal early in the next period", () => {
    // The third opener is out of the picture.
    const missed: Script = {
      ...game,
      play: [
        ...game.play.filter(([from]) => from !== 2475),
        [2475, 2520],
        [2543, 2700],
      ],
      waits: [
        ...game.waits.filter(([from]) => from !== 2460),
        [2535, 2543, center],
      ],
      end: 4200,
    };
    expect(momentsOf(film(missed, 0, 4300))).toBeUndefined();
  });
});

// Overtime after 75 seconds of rest, and the camera runs on for 18 minutes after it.
const overtime: Script = {
  ...game,
  play: [...game.play, [3683, 3983]],
  waits: [...game.waits, [3668, 3683, center]],
  end: 3983,
};
/** Everybody on the ice for two and a half minutes, four and a half before the first faceoff. */
const warmed = (script: Script, to = seconds): Film => {
  const made = film(script, -300, to);
  const still = new Float32Array(750).fill(100);
  return {
    ...made,
    ways: [
      ...made.ways,
      ...Array.from({ length: 16 }, (): Film["ways"][number] => ({
        ...{ side: "a", first: 150, x: still, y: still },
      })),
    ],
  };
};
describe("whether the first opener is period 1's", () => {
  it("knows it by the warm-up before it", () => {
    expect(found().late).toBe(true);
    const made = momentsOf(warmed(game));
    expect(made?.late).toBe(false);
    near(made?.starts[0], 375);
  });
  it("cannot say it of a film that begins in the first break", () => {
    // Its openers are those of period 2, period 3 and overtime.
    const made = momentsOf(film(overtime, 1200, 4800));
    expect(made?.late).toBe(true);
    near(made?.starts[0], 75);
    near(made?.starts[2], 2483);
  });
  it("leaves overtime out where the warm-up says which opener is the first", () => {
    const made = momentsOf(warmed(overtime, 4800));
    expect(made?.late).toBe(false);
    [375, 1575, 2775].forEach((at, i) => {
      near(made?.starts[i], at);
    });
    // Period 3 ends with its play at 3608, and overtime's line-up is no stop of it.
    near(made?.end, 3908);
    expect(made?.stops.at(-1)).toMatchObject({ kind: "center", period: 3 });
    near(made?.stops.at(-1)?.whistle, 3300);
  });
  it("says nothing where a period before the first or a fourth opener has room", () => {
    const missed: Script = {
      ...overtime,
      waits: overtime.waits.filter(([from]) => from !== 60),
    };
    expect(momentsOf(film(missed, 0, 4800))).toBeUndefined();
    expect(momentsOf(warmed(missed, 4800))).toBeUndefined();
    expect(momentsOf(film(overtime, 0, 4800))).toBeUndefined();
  });
});

describe("the sheet's time on the film", () => {
  const stop = (
    kind: Stop["kind"],
    period: number,
    whistle: number,
    drop: number,
  ): Stop => ({
    ...{ kind, period, end: "R", by: "puck" },
    ...{ whistle: whistle * 10, drop: drop * 10 },
  });
  const made: Moments = {
    starts: [4000, 16_000, 28_000],
    late: false,
    end: 39_500,
    stops: [
      stop("center", 1, 700, 720),
      stop("center", 1, 730, 750),
      stop("dot", 1, 1455, 1475),
      stop("dot", 3, 3000, 3030),
      stop("center", 3, 3100, 3140),
    ],
  };
  const at = (period: Anchor["period"], left: number) =>
    filmSecond(made, { period, left });
  it("runs on through stops in periods 1 and 2", () => {
    expect(at(1, 1080)).toBe(400);
    expect(at(1, 600)).toBe(880);
    expect(at(2, 7 * 60 + 41)).toBe(2219);
  });
  it("stops with play in their last 30 seconds", () => {
    expect(at(1, 30)).toBe(1450);
    expect(at(1, 10)).toBe(1490);
  });
  it("stops with play in period 3", () => {
    expect(at(3, 1080 - 150)).toBe(2950);
    expect(at(3, 1080 - 210)).toBe(3040);
    expect(at(3, 1080 - 280)).toBe(3150);
  });
  it("lets the clock run through as much of the stops as the film's end says", () => {
    // 35 of 70 dead seconds are all there is room for.
    expect(
      filmSecond({ ...made, end: 39_150 }, { period: 3, left: 1080 - 230 }),
    ).toBeCloseTo(3045);
  });

  const only = (tied: TiedGoal[]) =>
    tied.map((g) => g.whistle && g.whistle / 10);
  const goal = (second: number): Anchor => ({
    ...{ period: 1, side: "ours", strength: "" },
    left: 1080 - (second - 400),
  });
  it("ties two goals half a minute apart in order", () => {
    expect(only(tieGoals(made, [goal(698), goal(733)]))).toEqual([700, 730]);
  });
  it("takes a line-up that forms again for the same stop", () => {
    const again: Moments = {
      ...made,
      stops: [
        stop("center", 1, 700, 712),
        stop("again", 1, 700, 724),
        stop("dot", 3, 3000, 3015),
        ...made.stops.slice(3),
      ],
    };
    const tied = tieGoals(again, [goal(698), goal(702)]);
    expect(only(tied).filter(Boolean)).toEqual([700]);
    expect(tied.find((g) => g.whistle)?.drop).toBe(7240);
    // Nor does the clock stand twice for it.
    expect(filmSecond(again, { period: 3, left: 1080 - 210 })).toBe(3040);
  });
  it("leaves a stop without a goal and a goal without a stop alone", () => {
    const tied = tieGoals(made, [goal(500), goal(733)]);
    expect(only(tied)).toEqual([null, 730]);
    expect(tied[0]).toMatchObject({ at: 5000, drop: null, sure: 0 });
  });
  it("is less sure farther off, and where another order fits nearly as well", () => {
    const sure = (...at: number[]) =>
      tieGoals(made, at.map(goal)).map((g) => g.sure);
    const [close] = sure(700) as [number];
    const [far] = sure(684) as [number];
    const [between] = sure(714) as [number];
    expect(close).toBeGreaterThan(90);
    expect(far).toBeLessThan(close);
    expect(between).toBeLessThan(far);
  });
  it("leaves only the goal out whose clock shows more than a period has", () => {
    const wrong = { ...goal(700), left: 1081 };
    expect(only(tieGoals(made, [wrong, goal(733)]))).toEqual([730]);
  });
  it("looks 75 seconds far where the clock stops with play, else 25", () => {
    const third = (played: number): Anchor => ({
      ...{ period: 3, side: "ours", strength: "" },
      left: 1080 - played,
    });
    // The clock stood until 3140: 305 seconds of play are at 3175.
    expect(only(tieGoals(made, [third(305)]))).toEqual([3100]);
    expect(only(tieGoals(made, [third(306)]))).toEqual([null]);
    expect(only(tieGoals(made, [goal(675)]))).toEqual([700]);
    expect(only(tieGoals(made, [goal(674)]))).toEqual([null]);
  });
});

it("ties the made-up game's goals to their stops", () => {
  const tied = tieGoals(found(), anchors);
  for (const [i, at] of [500, 535, 1800, 3000].entries()) {
    near(tied[i]?.whistle, at);
    expect(tied[i]?.sure).toBeGreaterThan(80);
  }
});

// ---- In the Workshop -------------------------------------------------------------

const real = env as Env;
const now = Date.UTC(2030, 0, 15, 20);
const policy = {
  HONE_PROCESSING: "on",
  HONE_OPENAI_API_KEY: "test-only-openai",
};
let restore = () => {};
beforeAll(() => {
  restore = useTeamModule(teamModule);
});
afterAll(() => restore());
let log: ReturnType<typeof vi.spyOn>;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now });
  log = vi.spyOn(console, "log").mockImplementation(() => {});
  await workshop().bootstrap(guildId);
  await db((sql) => {
    seedTeam(sql, "t");
    sql.exec(
      "INSERT INTO team_hone(team_id,enabled,plus_enabled,plus_granted) VALUES ('t',1,1,1)",
    );
    link(sql);
  });
});
afterEach(() => {
  expect(outbound).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
const db = <T>(fn: (sql: SqlStorage, ctx: DurableObjectState) => T) =>
  runInDurableObject(workshop(), (_, ctx) => fn(ctx.storage.sql, ctx));

const pack = (value: unknown) =>
  new Response(
    new Blob([JSON.stringify(value)])
      .stream()
      .pipeThrough(new CompressionStream("gzip")),
  ).arrayBuffer();
const steps = (values: number[]) =>
  values.map(
    (v, i) => Math.round(v * 10) - Math.round((values[i - 1] ?? 0) * 10),
  );
const folder = (made = "") =>
  `replays/${keyOf(guildId, "t")}/game-one/${made && `${made}/`}`;
/** The made-up game's board: the numbers of the goals at 8:20, 8:55 and 30:00 come 10 seconds late. */
const board = boardPart(
  [
    { at: 0, period: 1, left: 1080 },
    { at: 76, left: 1079, runs: true },
    { at: 1156, left: 0 },
    { at: 1276, period: 2, left: 1079, runs: true },
    { at: 2356, left: 0 },
    { at: 2476, period: 3, left: 1079, runs: true },
  ],
  seconds,
  [
    change("home", 0, 1, 510),
    change("guest", 0, 1, 546),
    change("home", 1, 2, 1810),
  ],
);
/** The made-up game as a record in the store. */
async function record(made?: string, scoreboard?: Scoreboard) {
  const files = Math.ceil(seconds / 60);
  const { places, movement, paths, clock, puck } = head.parts;
  const stored = {
    ...head,
    seconds,
    parts: {
      places: { ...places, files },
      movement: { ...movement, files },
      ...{ paths, clock },
      puck: { ...puck, files },
      ...(scoreboard && { scoreboard: clock }),
    },
  } as Head;
  const put = async (
    part: "places" | "paths" | "clock" | "puck" | "scoreboard",
    n: number,
    value: unknown,
  ) => {
    const { make, files } = stored.parts[part] as {
      make: string;
      files: number;
    };
    await real.HONE_FILM.put(
      recordKey(folder(made), part, make, n, files),
      await pack(value),
    );
  };
  const all = Array.from({ length: MINUTE }, (_, m) => m);
  await Promise.all(
    Array.from({ length: files }, async (_, n) => {
      const rows = Array.from({ length: 10 }, (_, i) => {
        const xy = all.map((m) => place(game, i, n * 60 + m / 10));
        return {
          ...{ id: i + 1, from: 0, how: "s".repeat(MINUTE) },
          x: steps(xy.map(([x]) => x)),
          y: steps(xy.map(([, y]) => y)),
          off: all.map(() => 5),
        };
      });
      await put("places", n, rows);
      const seen = all.filter((m) => on(game.puck, n * 60 + m / 10));
      const run = {
        ...{ from: seen[0], how: "s".repeat(seen.length) },
        x: steps(seen.map(() => net[0])),
        y: steps(seen.map(() => net[1])),
        ...{ sure: seen.map(() => 90), speed: seen.map(() => null) },
        free: seen.map(() => 0),
      };
      // In one minute of the game two goals fall.
      const gap = seen.findIndex(
        (m, i) => i && m - (seen[i - 1] as number) > 1,
      );
      const part = (a: number, b?: number) => ({
        from: seen[a],
        how: run.how.slice(a, b),
        x: steps(seen.slice(a, b).map(() => net[0])),
        y: steps(seen.slice(a, b).map(() => net[1])),
        sure: run.sure.slice(a, b),
        speed: run.speed.slice(a, b),
        free: run.free.slice(a, b),
      });
      await put("puck", n, {
        runs: !seen.length ? [] : gap > 0 ? [part(0, gap), part(gap)] : [run],
        ...{ who: [], bends: [] },
      });
    }),
  );
  const last = files * MINUTE - 1;
  await put(
    "paths",
    0,
    Array.from({ length: 10 }, (_, i) => [
      ...[i + 1, "skater", 90, i % 2 ? "b" : "a", 90, 0, last],
    ]),
  );
  await put("clock", 0, {
    periods: [{ from: 750, to: game.end * 10, left: null }],
    stops: [],
  });
  if (scoreboard) await put("scoreboard", 0, scoreboard);
  await real.HONE_FILM.put(headKey(folder(made)), JSON.stringify(stored));
}
async function played() {
  const { request } = await admitted("game");
  await db((sql) => {
    for (const id of ["one", "other"])
      sql.exec(
        `INSERT INTO games(id,team_id,kind,starts_at,ends_at,time_zone,local_date,local_time,opponent,source,status,created_at,updated_at,
          provider,league_ref,season_ref,game_ref,goals_for,goals_against)
          VALUES (?1,'t','game',1893974400,1893978000,'America/Los_Angeles','2030-01-13','12:00','Wolves','manual','final',0,0,
            'khl','L1','S1',?1,4,0)`,
        id,
      );
    sql.exec(
      `INSERT INTO hone_jobs(id,team_id,game_id,fixture,level,kind,owner,state,created,updated,starts_at,ends_at,
        home_ref,away_ref,home_name,away_name,our_side,request,quote,active,coverage)
        VALUES ('one','t','one','one','own','game',?1,'complete',0,0,1893974400,1893978000,'t',json_array('name','wolves'),
          'Ours','Wolves','home',?2,'{}',1,?3)`,
      ...[userId, request],
      JSON.stringify({
        complete: true,
        replay: { parts: 3, mapped: true, record: true },
      }),
    );
    putFilm(sql);
  });
}
const putFilm = (sql: SqlStorage) =>
  sql.exec(
    "INSERT INTO hone_path_films(team_id,film,job,parts) VALUES ('t','game-one','one','{}')",
  );
/** The league's team that is ours. */
const link = (sql: SqlStorage) =>
  sql.exec(
    `INSERT INTO team_league_links(team_id,provider,league_ref,season_ref,league_team_ref,confirmed_by,confirmed_at)
      VALUES ('t','khl','L1','S1','us','tester',0)`,
  );
const clockOf = (left: number) =>
  `${Math.floor(left / 60)}:${`${left % 60}`.padStart(2, "0")}`;
/** The sheet as it is stored: with who scored. */
const sheet = (
  sql: SqlStorage,
  list: { period: number | string; left: number; ref?: string }[] = goals,
  id = "one",
  source = "league",
) => {
  sql.exec("DELETE FROM game_goals WHERE game_ref=?", id);
  for (const [i, { period, left, ref = "us" }] of list.entries())
    sql.exec(
      `INSERT INTO game_goals(provider,league_ref,game_ref,seq,league_team_ref,period,clock,scorer_ref,strength,source)
        VALUES ('khl','L1',?,?,?,?,?,'Bobby Shoresy 69','PP',?)`,
      ...[id, i + 1, ref, `${period}`, clockOf(left), source],
    );
};
/** The table's first row again under other names. */
function copy(sql: SqlStorage, table: string, over: Record<string, string>) {
  const [first] = sql.exec(`SELECT * FROM ${table} LIMIT 1`).toArray();
  const all = { ...first, ...over } as Record<string, SqlStorageValue>;
  sql.exec(
    `INSERT INTO ${table}(${Object.keys(all)}) VALUES (${Object.keys(all).map(() => "?")})`,
    ...Object.values(all),
  );
}
const row = () =>
  db((sql) => {
    const [one] = sql
      .exec<{
        made: string | null;
        moments: string | null;
        tied: string | null;
        board: string | null;
        agreed: string | null;
        ties: string | null;
        tries: number;
        next_at: number | null;
      }>(
        "SELECT made,moments,tied,board,agreed,ties,tries,next_at FROM hone_goal_moments",
      )
      .toArray();
    return (
      one && {
        ...one,
        moments: one.moments && (JSON.parse(one.moments) as Moments),
        tied: one.tied && (JSON.parse(one.tied) as TiedGoal[]),
        agreed: one.agreed && (JSON.parse(one.agreed) as AgreedGoal[]),
      }
    );
  });
const wake = () => db((sql) => goalsWake(sql)[0]);
/** The alarm, and how many files it read. */
async function tick(over: Partial<Env> = {}) {
  let reads = 0;
  await runInDurableObject(workshop(), (_, { storage }) =>
    deliverGoals({
      storage,
      env: {
        ...real,
        ...policy,
        HONE_FILM: {
          get: (key: string) => {
            reads++;
            return real.HONE_FILM.get(key);
          },
        },
        ...over,
      },
      league: { guildId },
    } as unknown as Core),
  );
  return reads;
}
const logged = (event = "film_goals_tied") =>
  log.mock.calls
    .map(([line]: unknown[]) => JSON.parse(String(line)))
    .filter((l: { event: string }) => l.event === event);

describe("in the Workshop", () => {
  it("reads a film once, and ties its goals when the sheet comes, is corrected and goes", async () => {
    await record();
    await played();
    expect(await wake()).toBe(now);
    expect(await tick()).toBeGreaterThan(100);
    expect(await row()).toMatchObject({ tied: null, tries: 0, next_at: null });
    expect(await wake()).toBeUndefined();
    expect(logged()).toEqual([]);

    await db((sql) => sheet(sql));
    expect(await wake()).toBe(now);
    expect(await tick()).toBe(0);
    const first = (await row())?.tied as TiedGoal[];
    for (const [i, at] of [500, 535, 1800, 3000].entries())
      near(first[i]?.whistle, at);
    expect(logged()).toEqual([
      {
        event: "film_goals_tied",
        ...{ goals: 4, offClock: 0, tied: 4, stopsLeft: 1 },
        ...{ sure: expect.any(Number) },
      },
    ]);
    // Again is the same, and nothing is due.
    await db((sql) => sql.exec("UPDATE hone_goal_moments SET next_at=0"));
    await tick();
    expect((await row())?.tied).toEqual(first);
    expect(await tick()).toBe(0);
    expect(await wake()).toBeUndefined();

    await db((sql) => sheet(sql, [{ period: 1, left: 655, ref: "them" }]));
    expect((await row())?.tied).toBeNull();
    expect(await tick()).toBe(0);
    expect((await row())?.tied).toEqual([
      { ...first[0], side: "theirs", sure: expect.any(Number) },
    ]);
    await db((sql) => sql.exec("DELETE FROM game_goals"));
    await tick();
    expect(await row()).toMatchObject({ tied: null, next_at: null });
  });

  it("takes no name and no number off the sheet", async () => {
    await played();
    await db((sql) => {
      sheet(sql, [...goals, { period: "OT", left: 0 }]);
      const taken = anchorsOf(sql, "one");
      expect(taken).toEqual(
        goals.map((g) => ({ ...g, side: "ours", strength: "PP" })),
      );
      expect(JSON.stringify(taken)).not.toMatch(/Shoresy|69/);
    });
  });

  it("ties anew when the film has another record, or belongs to another game", async () => {
    await record();
    await played();
    await db((sql) => {
      sheet(sql);
      sheet(sql, [{ period: 2, left: 555 }], "other");
    });
    await tick();
    expect((await row())?.tied).toHaveLength(4);
    await db((sql) =>
      sql.exec("UPDATE hone_jobs SET game_id='other' WHERE id='one'"),
    );
    expect(await tick()).toBe(0);
    expect((await row())?.tied).toHaveLength(1);

    const made = "0123456789ab";
    await record(made);
    await db((sql) => sql.exec("UPDATE hone_path_films SET made=?", made));
    expect(await tick()).toBeGreaterThan(100);
    expect(await row()).toMatchObject({ made, next_at: null });
    // The film's row written again takes this one along.
    await db((sql) => {
      sql.exec("DELETE FROM hone_path_films");
      putFilm(sql);
    });
    expect(await row()).toBeUndefined();
    expect(await wake()).toBe(now);
  });

  it("rests after three tries at a record that cannot be read, and ties nothing", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await played();
    for (const _ of [1, 2, 3]) {
      await tick();
      vi.setSystemTime(Date.now() + 600_000);
    }
    expect(await tick()).toBe(0);
    expect(error).toHaveBeenCalledTimes(3);
    await db((sql) => sheet(sql));
    expect(await wake()).toBeUndefined();
    expect(await row()).toMatchObject({ moments: null, tied: null, tries: 3 });
  });

  it("counts a reading that never came to its end, and rests after three", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await record();
    await played();
    for (const tries of [1, 2, 3]) {
      const next = now + tries * 600_000;
      // What is stored during the reading is all there is if the object ends then.
      const during: unknown[] = [];
      await tick({
        HONE_FILM: {
          get: async () => {
            during.push(await row(), await wake());
            throw new Error("Ended");
          },
        } as unknown as R2Bucket,
      });
      const stored = {
        ...{ made: null, moments: null, tied: null, tries },
        ...{ board: null, agreed: null, ties: null },
        next_at: tries < 3 ? next / 1000 : null,
      };
      expect(during).toEqual([stored, tries < 3 ? next : undefined]);
      expect(await row()).toEqual(stored);
      expect(await tick()).toBe(0);
      vi.setSystemTime(next);
    }
    expect(await tick()).toBe(0);
    // Another record of the film counts from the start.
    await record("0123456789ab");
    await db((sql) =>
      sql.exec("UPDATE hone_path_films SET made='0123456789ab'"),
    );
    expect(await tick()).toBeGreaterThan(100);
    expect(await row()).toMatchObject({ tries: 0, next_at: null });
    expect((await row())?.moments).not.toBeNull();
  });

  it("keeps the third reading when it does come to its end", async () => {
    await record();
    await played();
    await db((sql) =>
      sql.exec(
        "INSERT INTO hone_goal_moments(team_id,film,tries,next_at) VALUES ('t','game-one',2,0)",
      ),
    );
    await tick();
    expect(await row()).toMatchObject({ tries: 0, next_at: null });
    expect((await row())?.moments).not.toBeNull();
  });

  it("reads no more than the head of a film over 90 minutes, and rests", async () => {
    await record();
    await played();
    const { places, movement, puck } = head.parts;
    const files = 91;
    const long = {
      ...{ ...head, seconds: 5401 },
      parts: {
        ...head.parts,
        places: { ...places, files },
        movement: { ...movement, files },
        puck: { ...puck, files },
      },
    };
    await real.HONE_FILM.put(headKey(folder()), JSON.stringify(long));
    expect(await tick()).toBe(1);
    expect(await row()).toMatchObject({ moments: null, next_at: null });
    expect(await wake()).toBeUndefined();
  });

  it("drops what it read when the film's parts changed meanwhile", async () => {
    await record();
    await played();
    await tick({
      HONE_FILM: {
        get: async (key: string) => {
          await db((sql) =>
            sql.exec(`UPDATE hone_path_films SET parts='{"puck":1}'`),
          );
          return real.HONE_FILM.get(key);
        },
      } as unknown as R2Bucket,
    });
    expect(await row()).toMatchObject({ moments: null, tries: 1 });
  });

  it("ties anew when the game's league keys or our team in the league change", async () => {
    await record();
    await played();
    await db((sql) => {
      sheet(sql);
      sheet(sql, [{ period: 2, left: 555 }], "elsewhere");
    });
    await tick();
    const sides = async () => {
      const tied = (await row())?.tied as TiedGoal[];
      return tied.map((g) => g.side);
    };
    expect(await sides()).toEqual(["ours", "ours", "ours", "ours"]);
    const changed = async (change: string) => {
      await db((sql) => sql.exec(change));
      const due = (await row())?.next_at === 0;
      await tick();
      return due;
    };
    expect(await changed("DELETE FROM team_league_links")).toBe(true);
    expect(await sides()).toEqual([null, null, null, null]);
    await db(link);
    await tick();
    expect(await sides()).toEqual(["ours", "ours", "ours", "ours"]);
    const set = "UPDATE team_league_links SET";
    expect(await changed(`${set} league_team_ref='them'`)).toBe(true);
    expect(await sides()).toEqual(["theirs", "theirs", "theirs", "theirs"]);
    // A weekly reading that finds the same is no change.
    expect(await changed(`${set} league_team_ref='them',confirmed_at=9`)).toBe(
      false,
    );
    expect(
      await changed("UPDATE games SET game_ref='elsewhere' WHERE id='one'"),
    ).toBe(true);
    expect(await sides()).toHaveLength(1);
  });

  it("follows a game that is merged into another", async () => {
    await record();
    await played();
    await db((sql) => {
      sheet(sql);
      sheet(sql, [{ period: 2, left: 555 }], "other");
    });
    await tick();
    await db((sql) => runGameMerged(sql, "one", "other", 0));
    expect(await tick()).toBe(0);
    expect((await row())?.tied).toHaveLength(1);
  });

  it("ties no goal of overtime, none of an uploaded sheet, and leaves a wrong clock out", async () => {
    await record();
    await played();
    await db((sql) =>
      sheet(sql, [
        { period: 1, left: 655 },
        { period: 2, left: 1140 },
      ]),
    );
    await tick();
    expect((await row())?.tied).toHaveLength(1);
    // Overtime: the film shows no warm-up, so its first opener may be period 2's.
    await db((sql) =>
      sheet(sql, [
        { period: 1, left: 655 },
        { period: 2, left: 1140 },
        { period: "OT", left: 180 },
      ]),
    );
    await tick();
    expect(await row()).toMatchObject({ tied: null, next_at: null });
    log.mockClear();
    await db((sql) =>
      sql.exec(
        "UPDATE hone_goal_moments SET moments=json_set(moments,'$.late',json('false')),next_at=0",
      ),
    );
    await tick();
    expect((await row())?.tied).toMatchObject([{ period: 1, left: 655 }]);
    expect(logged()).toMatchObject([{ goals: 1, offClock: 1, tied: 1 }]);
    await db((sql) => sheet(sql, goals, "one", "upload"));
    await tick();
    expect((await row())?.tied).toBeNull();
    // A league whose clock may be time played.
    await db((sql) => {
      sheet(sql);
      expect(anchorsOf(sql, "one")).toHaveLength(4);
      sql.exec("UPDATE games SET provider='unknown'");
      sql.exec("UPDATE game_goals SET provider='unknown'");
      expect(anchorsOf(sql, "one")).toEqual([]);
    });
  });

  it("ties nothing on a film that begins late once the game is said to have gone on", async () => {
    await record();
    await played();
    await db((sql) => sheet(sql));
    await tick();
    expect((await row())?.tied).toHaveLength(4);
    const ended = async (how: string) => {
      await db((sql) =>
        sql.exec("UPDATE games SET decided_in=? WHERE id='one'", how),
      );
      const due = (await row())?.next_at === 0;
      await tick();
      return [due, (await row())?.tied?.length];
    };
    // A shootout after overtime without a goal: no row of the sheet tells it.
    expect(await ended("SO")).toEqual([true, undefined]);
    expect(await ended("SO")).toEqual([false, undefined]);
    expect(await ended("REG")).toEqual([true, 4]);
    // One goal apart, level or not known: a shootout may be saved as regulation.
    for (const [ours, theirs] of [
      [4, 3],
      [3, 4],
      [3, 3],
      [null, null],
    ] as const) {
      await db((sql) =>
        sql.exec(
          "UPDATE games SET goals_for=?,goals_against=? WHERE id='one'",
          ...[ours, theirs],
        ),
      );
      await tick();
      expect((await row())?.tied).toBeNull();
    }
    await db((sql) =>
      sql.exec("UPDATE games SET goals_for=5,goals_against=3 WHERE id='one'"),
    );
    await tick();
    expect((await row())?.tied).toHaveLength(4);
  });

  it("finds a sheet's film without looking through the others", async () => {
    await played();
    const cost = (n: number) =>
      db((sql) => {
        for (let i = 0; i < n; i++) {
          const id = `more${i}`;
          copy(sql, "games", { id, game_ref: id });
          copy(sql, "hone_jobs", { id, game_id: id, fixture: id });
          copy(sql, "hone_path_films", { film: `game-${id}`, job: id });
        }
        sql.exec(
          "INSERT OR REPLACE INTO hone_goal_moments(team_id,film,moments) SELECT team_id,film,'{}' FROM hone_path_films",
        );
        sql.exec("DELETE FROM game_goals");
        const goal = sql.exec(
          `INSERT INTO game_goals(provider,league_ref,game_ref,seq,league_team_ref,period,source)
            VALUES ('khl','L1','one',1,'us','1','league')`,
        );
        return goal.rowsRead;
      });
    const one = await cost(0);
    expect(await cost(200)).toBe(one);
    expect(one).toBeLessThan(20);
  });

  it("does nothing for a team without Hone+ until the next day", async () => {
    await played();
    await db((sql) => sql.exec("UPDATE team_hone SET plus_enabled=0"));
    expect(await tick()).toBe(0);
    expect(await wake()).toBe(now + 86_400_000);
  });

  it("drops what it read when the film went meanwhile", async () => {
    await record();
    await played();
    let gone = false;
    await tick({
      HONE_FILM: {
        get: async (key: string) => {
          if (!gone) await db((sql) => sql.exec("DELETE FROM hone_path_films"));
          gone = true;
          return real.HONE_FILM.get(key);
        },
      } as unknown as R2Bucket,
    });
    expect(gone).toBe(true);
    expect(await row()).toBeUndefined();
  });

  it("shows the goals alone that the board has too, each 25 seconds before it, with the score of a whole sheet", async () => {
    await record("", board);
    await played();
    const shown = () => db((sql) => shownGoals(sql, "t", "game-one"));
    const list = [
      { period: 1, left: 655 },
      { period: 1, left: 620, ref: "them" },
      { period: 2, left: 900, ref: "them" },
      { period: 2, left: 555 },
    ];
    await db((sql) => sheet(sql, list));
    expect(await shown()).toEqual([]);
    await tick();
    const all = await shown();
    // The third is not on the board, and counts in the score of the last.
    expect(all).toEqual(
      [
        { forTeam: true, score: "1–0" },
        { forTeam: false, score: "1–1" },
        { forTeam: true, score: "2–2" },
      ].map((g) => ({
        ...g,
        at: expect.any(Number),
        stamp: expect.any(Number),
      })),
    );
    for (const [i, at] of [500, 535, 1800].entries()) {
      expect(Math.abs((all[i]?.stamp ?? 0) - at)).toBeLessThan(1);
      expect((all[i]?.stamp ?? 0) - (all[i]?.at ?? 0)).toBeCloseTo(25);
    }
    expect(logged("goal_ties")).toEqual([
      {
        event: "goal_ties",
        proof: "sheet",
        ...{ sheet: 4, agreed: 3, late: 3 },
        ...{ board_only: 0, sheet_only: 1, no_board: 0 },
      },
    ]);
    // A corrected sheet is held against the board again, without the film.
    await db((sql) => sheet(sql, [...list.slice(0, 1), ...list.slice(2)]));
    expect(await shown()).toEqual([]);
    expect(await tick()).toBe(0);
    expect((await shown()).map((g) => g.score)).toEqual(["1–0", "2–1"]);
    // An upload has our goals: they count as goals of the game, so the league's alone tell no score.
    await db((sql) => {
      sheet(sql, [...list, { period: 3, left: 100, ref: "them" }]);
      sql.exec("UPDATE game_goals SET source='upload' WHERE seq=1");
    });
    await tick();
    expect(await shown()).toHaveLength(2);
    expect((await shown())[0]).not.toHaveProperty("score");
    // A goal without a usable clock, or of nobody known, leaves no score to tell.
    for (const odd of [
      { period: 1, left: 1200 },
      { period: 3, left: 585, ref: "" },
    ]) {
      await db((sql) => sheet(sql, [...list, odd]));
      await tick();
      expect(await shown()).toHaveLength(3);
      expect((await shown())[0]).not.toHaveProperty("score");
    }
    // Another reading of the film stands: its own goals are not held against the sheet yet.
    await db((sql) =>
      sql.exec("UPDATE hone_path_films SET made='0123456789ab'"),
    );
    expect(await shown()).toEqual([]);
    await db((sql) => sql.exec("DROP TABLE hone_goal_moments"));
    expect(await shown()).toEqual([]);
  });

  it("shows the board's goals that the league's final proves, until a sheet comes", async () => {
    await record("", board);
    await played();
    const shown = async () => {
      expect(await tick()).toBe(0);
      return (await db((sql) => shownGoals(sql, "t", "game-one"))).map(
        (g) => `${g.forTeam} ${g.score}`,
      );
    };
    const set = (change: string) =>
      db((sql) => sql.exec(`UPDATE games SET ${change} WHERE id='one'`));
    await tick();
    expect((await row())?.agreed).toBeNull();
    // Films read before the final counted are gone through again, by the step, from their record.
    await db((sql) => {
      sql.exec("UPDATE games SET result_source='league' WHERE id='one'");
      sql.exec("UPDATE hone_goal_moments SET next_at=NULL");
      TEAM_SCHEMA_MIGRATIONS.find(
        (step) => step.name === "team-0130-goals-by-final",
      )?.run(sql);
    });
    expect((await row())?.board).toBeNull();
    expect(await tick()).toBeGreaterThan(100);
    // 4–0 is not what the board has.
    expect(await shown()).toEqual([]);
    await set("goals_for=2,goals_against=1");
    const proven = ["true 1–0", "false 1–1", "true 2–1"];
    expect(await shown()).toEqual(proven);
    expect(logged("goal_ties")).toMatchObject([
      { proof: "none", final: [4, 0], board: [[2, 1]], shown: 0 },
      { proof: "final", final: [2, 1], board: [[2, 1]], shown: 3 },
    ]);
    for (const no of ["status='forfeit'", "result_source='ca'"]) {
      await set(no);
      expect(await shown()).toEqual([]);
      await set("status='final',result_source='league'");
      expect(await shown()).toEqual(proven);
    }
    // The sheet comes, and says who scored by its own goals alone.
    await db((sql) =>
      sheet(sql, [
        { period: 1, left: 655 },
        { period: 1, left: 620, ref: "them" },
      ]),
    );
    expect(await shown()).toEqual(["true 1–0", "false 1–1"]);
    await db((sql) => sheet(sql, []));
    expect(await shown()).toEqual(proven);
    // The final is corrected.
    await set("goals_for=3");
    expect(await shown()).toEqual([]);
  });

  it("leaves a film that has a sheet alone when finals begin to count", async () => {
    await record("", board);
    await played();
    await db((sql) =>
      sheet(sql, [
        { period: 1, left: 655 },
        { period: 1, left: 620, ref: "them" },
      ]),
    );
    await tick();
    const before = await row();
    expect(before?.agreed).toHaveLength(2);
    await db((sql) =>
      TEAM_SCHEMA_MIGRATIONS.find(
        (step) => step.name === "team-0130-goals-by-final",
      )?.run(sql),
    );
    expect(await row()).toEqual(before);
    expect(await wake()).toBeUndefined();
  });

  it("keeps the goals of a film without a readable board, and shows none", async () => {
    const none = scoreboard.none as Scoreboard;
    for (const part of [undefined, none]) {
      await record("", part);
      await played();
      await db((sql) => sheet(sql));
      await tick();
      expect(await row()).toMatchObject({ board: null, agreed: null });
      expect((await row())?.tied).toHaveLength(4);
      expect(await db((sql) => shownGoals(sql, "t", "game-one"))).toEqual([]);
      expect(logged("goal_ties").at(-1)).toMatchObject({
        ...{ sheet: 4, agreed: 0, sheet_only: 0, no_board: 4 },
      });
      await db((sql) => {
        for (const table of ["hone_path_films", "hone_jobs", "games"])
          sql.exec(`DELETE FROM ${table}`);
      });
    }
  });

  it("holds sheet and board together where the film has no openers, and once a game", async () => {
    await record("", board);
    await played();
    // Without paths there are no line-ups.
    const { paths } = head.parts;
    await real.HONE_FILM.put(
      recordKey(folder(), "paths", paths.make, 0, paths.files),
      await pack([]),
    );
    await tick();
    expect(await row()).toMatchObject({ moments: null, agreed: null });
    await db((sql) => sheet(sql));
    expect(await wake()).toBe(now);
    expect(await tick()).toBe(0);
    const { agreed, tied } = (await row()) ?? {};
    expect(tied).toBeNull();
    expect(agreed).toHaveLength(2);
    const again = () =>
      db((sql) => sql.exec("UPDATE hone_goal_moments SET next_at=0"));
    await again();
    await tick();
    expect((await row())?.agreed).toEqual(agreed);
    // The count has a game once, and says when it has it again with other numbers.
    expect(logged("goal_ties")).toHaveLength(1);
    await db((sql) => sheet(sql, goals.slice(0, 3)));
    await tick();
    await again();
    await tick();
    const lines = logged("goal_ties");
    expect(lines).toHaveLength(2);
    expect(lines[0]).not.toHaveProperty("again");
    expect(lines[1]).toMatchObject({ sheet: 3, again: true });
  });

  it("leaves a scrimmage with goals set by hand alone", async () => {
    const report = JSON.stringify({
      ...{ date: "2030-01-13", recording: "scrim", skaters: [] },
      goals: [{ at: 700, forTeam: "white" }],
    });
    await db((sql) => {
      sql.exec(
        "INSERT INTO hone_scrimmages(team_id,local_date,report) VALUES('t','2030-01-13',?)",
        report,
      );
      sql.exec(
        "INSERT INTO hone_path_films(team_id,film,recording,parts) VALUES ('t','scrimmage-one','scrim','{}')",
      );
    });
    expect(await wake()).toBeUndefined();
    expect(await tick()).toBe(0);
    expect(await row()).toBeUndefined();
    expect(await db((sql) => shownGoals(sql, "t", "scrimmage-one"))).toEqual(
      [],
    );
    await db((sql) =>
      expect(sql.exec("SELECT report FROM hone_scrimmages").one().report).toBe(
        report,
      ),
    );
  });
});
