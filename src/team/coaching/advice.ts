/**
 * Advice from the tracking: moments of a game that name a path and a shift, never a sweater. Who it is is decided
 * when it is read, by what decides the figures of a shift, so whoever is hidden, left out, forgotten or put right
 * is right everywhere.
 */
import { sha256Hex } from "../../sha256";
import { teamMemberIds } from "../whos-in";
import type { Clip } from "./forget";
import { placeMoment, type Reading, tellMoment } from "./record/again-carry";
import type { Head, PathRow, Shift } from "./record/form";
import { countedFor, isGame, whoWears, wornIn } from "./record/grant";
import { numbersOf } from "./record/numbers";
import { printKey } from "./replay-print";
import { withdrawnFilm } from "./storage";
import type { Metric } from "./topics";

type Sql = Pick<SqlStorage, "exec">;

const metrics = {
  onTime: "onTime",
  recovery: "returning",
  change: "change",
  pass: "retrieval",
} as const satisfies Record<string, Metric>;

/** As the film program sends it. `at` is in tenths of a second of the replay, `clip` in seconds. */
export type AdviceMoment = {
  kind: keyof typeof metrics;
  at: number;
  path: number;
  shift: number | null;
  says: 0 | 1;
  question: boolean;
  readers: ({ answer: string; confidence: number } | null)[] | null;
  published: boolean;
  clip: { from: number; to: number };
};

/** What of a game's record tells whose moment it was. */
export type AdviceRecord = {
  sides: Head["sides"];
  paths: readonly PathRow[];
  shifts: readonly Shift[];
};

/**
 * Only what deciding reads, small enough to read with every game: the sides, which side each path is on, and every
 * shift with how sure it is at its moments alone.
 */
function compact(
  { sides, paths, shifts }: AdviceRecord,
  moments: readonly Pick<AdviceMoment, "at">[],
) {
  const sure = ({ on, off, sure: runs }: Shift) => {
    const all = runs.flatMap(([s, n]) => new Array<number>(n).fill(s));
    const out: Shift["sure"] = [];
    let done = 0;
    for (const k of [...new Set(moments.map((m) => m.at - on))].sort(
      (a, b) => a - b,
    )) {
      const value = k <= off - on ? all[k] : undefined;
      if (k < 0 || value === undefined) continue;
      out.push([0, k - done], [value, 1]);
      done = k + 1;
    }
    return out;
  };
  return JSON.stringify({
    sides,
    paths: paths.flatMap(([path, , , side]) => (side ? [[path, side]] : [])),
    shifts: shifts.map((s) => [s.id, s.side, s.on, s.off, s.parts, sure(s)]),
  });
}

function expand(stored: string) {
  const { sides, paths, shifts } = JSON.parse(stored) as {
    sides: Head["sides"];
    paths: [number, PathRow[3]][];
    shifts: [
      number,
      Shift["side"],
      number,
      number,
      Shift["parts"],
      Shift["sure"],
    ][];
  };
  return {
    sides,
    paths: paths.map(
      ([path, side]) => [path, "", 0, side, 0, 0, 0] as unknown as PathRow,
    ),
    shifts: shifts.map(
      ([id, side, on, off, parts, sure]) =>
        ({ id, side, on, off, parts, sure, fill: [] }) as unknown as Shift,
    ),
  };
}

export function initAdvice(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_advice (
    job TEXT PRIMARY KEY REFERENCES hone_jobs(id) ON DELETE CASCADE,
    record TEXT NOT NULL, moments TEXT NOT NULL,
    -- Whose each moment was at the last read, and what that was decided from.
    told TEXT
  )`);
  // A film that is withdrawn takes its advice along.
  sql.exec(`CREATE TRIGGER IF NOT EXISTS hone_advice_withdrawn AFTER UPDATE OF state,coverage,request ON hone_jobs
    WHEN ${withdrawnFilm("NEW")} AND NOT ${withdrawnFilm("OLD")} BEGIN
      DELETE FROM hone_advice WHERE job=OLD.id;
    END`);
}

const whole = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
const fits = (m: AdviceMoment, seconds: number) =>
  m?.published === true &&
  Object.hasOwn(metrics, m.kind) &&
  whole(m.at) &&
  whole(m.path) &&
  (m.shift === null || whole(m.shift)) &&
  (m.says === 0 || m.says === 1) &&
  m.clip?.from >= 0 &&
  m.clip.to > m.clip.from &&
  m.clip.to <= seconds &&
  m.at / 10 >= m.clip.from &&
  m.at / 10 <= m.clip.to;

/** The published moments of a review, each with a clip that goes and expires like any other. */
export function saveAdvice(
  sql: Sql,
  job: string,
  moments: readonly AdviceMoment[] | undefined,
  record: AdviceRecord,
  seconds: number,
  now: number,
) {
  if (!Array.isArray(moments)) return;
  const kept = (moments as readonly AdviceMoment[])
    .filter((m) => fits(m, seconds))
    .slice(0, 600);
  if (!kept.length) return;
  sql.exec(
    "INSERT OR REPLACE INTO hone_advice(job,record,moments) VALUES(?,?,?)",
    job,
    compact(record, kept),
    JSON.stringify(
      kept.map(({ kind, at, path, shift, says, readers }) => ({
        kind,
        at,
        path,
        shift,
        says,
        sure: Math.min(100, ...(readers ?? []).map((r) => r?.confidence ?? 0)),
      })),
    ),
  );
  for (const [i, m] of kept.entries())
    sql.exec(
      `INSERT OR IGNORE INTO hone_clips(id,job,source,angle,start,end,at,score,expires) VALUES(?,?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(),
      job,
      `advice-${i}`,
      "rink",
      m.clip.from,
      m.clip.to,
      m.at / 10,
      90,
      now + 30 * 86400,
    );
}

/** Each moment of a film's advice, with what finds its person in another reading. */
export const tellAdvice = (sql: Sql, job: string, old: Reading) =>
  sql
    .exec<{ value: string }>(
      "SELECT m.value FROM hone_advice, json_each(moments) m WHERE job=? ORDER BY m.key",
      job,
    )
    .toArray()
    .map(({ value }) => {
      const moment = JSON.parse(value) as Pick<AdviceMoment, "at" | "path">;
      return { moment, told: tellMoment(old, moment.path, moment.at) };
    });

/**
 * The same moments on the paths of a new reading, inside the caller's transaction. One without exactly one place there
 * is nobody's from now on, and its clip is in the answer, to be deleted. The others keep their number, by which their
 * clips are found, and get the tenth at which the new reading sees their player; the clip keeps its own time.
 */
export function moveAdvice(
  sql: Sql,
  team: string,
  job: string,
  advice: ReturnType<typeof tellAdvice>,
  now: Reading,
): Clip[] {
  if (!advice.length) return [];
  const moments = advice.map(({ moment, told }) => ({
    ...moment,
    ...(placeMoment(told, now) ?? { path: -1, shift: null }),
  }));
  sql.exec(
    "UPDATE hone_advice SET record=?,moments=?,told=NULL WHERE job=?",
    compact({ ...now, sides: now.head.sides }, moments),
    JSON.stringify(moments),
    job,
  );
  return sql
    .exec<Clip>(
      `SELECT c.id,c.job,c.source,? team_id FROM hone_advice a, json_each(a.moments) m
        JOIN hone_clips c ON c.job=a.job AND c.source='advice-'||m.key WHERE a.job=? AND m.value->>'path'<0`,
      ...[team, job],
    )
    .toArray();
}

type Worn = ReturnType<typeof wornIn>;

/** Raise it whenever `whoWears` can answer differently for the same film, so that kept answers are worked out again. */
const RULE = 1;

/**
 * The sweater each moment belongs to, in the order they were stored. Deciding takes the whole record, so it is kept
 * with what it was decided from, and worked out again only when that moved.
 */
function deciding(
  sql: Sql,
  job: string,
  film: string,
  numbers: NonNullable<ReturnType<typeof numbersOf>>,
  worn: Worn,
): (string | null)[] {
  const game = isGame(sql, film);
  const key = sha256Hex(
    new TextEncoder().encode(
      JSON.stringify([
        RULE,
        game,
        numbers,
        worn.map((w) => `${w.number}/${w.color}`).sort(),
      ]),
    ),
  );
  const [kept] = sql
    .exec<{ told: string | null }>(
      "SELECT told FROM hone_advice WHERE job=?",
      job,
    )
    .toArray();
  if (!kept) return [];
  const told = kept.told
    ? (JSON.parse(kept.told) as [string, (string | null)[]])
    : undefined;
  if (told?.[0] === key) return told[1];
  const { record, moments } = sql
    .exec<{ record: string; moments: string }>(
      "SELECT record,moments FROM hone_advice WHERE job=?",
      job,
    )
    .one();
  const { sides, paths, shifts } = expand(record);
  let said: (string | null)[] = [];
  try {
    const who = whoWears({ game, numbers }, worn, shifts, sides, paths);
    said = (JSON.parse(moments) as { at: number; path: number }[]).map((m) =>
      who(m.path, m.at / 10),
    );
  } catch {
    // Numbers that do not fit the record tell nobody.
  }
  sql.exec(
    "UPDATE hone_advice SET told=? WHERE job=?",
    JSON.stringify([key, said]),
    job,
  );
  return said;
}

/**
 * The moments of one review whose player is surely one of ours today. The others are nothing, and where the film's
 * figures count nobody, all of them are.
 */
export function adviceReads(sql: Sql, team: string, job: string) {
  const film = `game-${job}`;
  const counted = countedFor(sql, film);
  if (counted === undefined) return [];
  const numbers = numbersOf(sql, team, film);
  if (!numbers) return [];
  const worn = wornIn(sql, team, film, teamMemberIds(sql, team)).filter(
    (w) => counted === "both" || w.color === counted,
  );
  if (!worn.length) return [];
  const game = isGame(sql, film);
  const said = deciding(sql, job, film, numbers, worn);
  return sql
    .exec<{
      clip: string;
      start: number;
      end: number;
      at: number;
      expires: number;
      key: number;
      moment: string;
    }>(
      `SELECT c.id clip,c.start,c.end,c.at,c.expires,m.key,m.value moment
        FROM hone_advice a, json_each(a.moments) m
        JOIN hone_clips c ON c.job=a.job AND c.source='advice-'||m.key WHERE a.job=?`,
      job,
    )
    .toArray()
    .flatMap(({ moment, key, ...clip }) => {
      const m = JSON.parse(moment) as Pick<
        AdviceMoment,
        "kind" | "shift" | "says"
      > & { sure: number };
      const sweater = worn.find((w) => `${w.number}/${w.color}` === said[key]);
      if (!sweater) return [];
      return [
        {
          ...clip,
          metric: metrics[m.kind],
          observed: m.says,
          // A change is read off the record alone and has no answer to be sure of.
          confidence: m.sure ? m.sure / 100 : 0.9,
          person: sweater.person_id,
          jersey: game
            ? sweater.number
            : printKey(sweater.number, sweater.color),
        },
      ];
    });
}
