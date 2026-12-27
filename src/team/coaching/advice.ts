/**
 * Advice from the tracking: moments of a game that name a path and a shift, never a sweater. Who it is is decided
 * when it is read, by what decides the figures of a shift, so whoever is hidden, left out, forgotten or put right
 * is right everywhere.
 */
import { teamMemberIds } from "../whos-in";
import { carry, him } from "./record/carry";
import type { Shift } from "./record/form";
import { isGame, wornIn } from "./record/grant";
import { numbersOf } from "./record/numbers";
import { printKey } from "./replay-print";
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

export function initAdvice(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS hone_advice (
    job TEXT PRIMARY KEY REFERENCES hone_jobs(id) ON DELETE CASCADE,
    shifts TEXT NOT NULL, moments TEXT NOT NULL
  )`);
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
  shifts: readonly Shift[] | undefined,
  seconds: number,
  now: number,
) {
  if (!Array.isArray(moments) || !shifts) return;
  const kept = (moments as readonly AdviceMoment[])
    .filter((m) => fits(m, seconds))
    .slice(0, 600);
  if (!kept.length) return;
  sql.exec(
    "INSERT OR REPLACE INTO hone_advice(job,shifts,moments) VALUES(?,?,?)",
    job,
    // Where players were filled in is for drawing, not for saying who.
    JSON.stringify(shifts.map((s) => ({ ...s, fill: [], mine: undefined }))),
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

/** The moments of one review whose player is surely one of ours today. The others are nothing. */
export function adviceReads(
  sql: Sql,
  team: string,
  job: string,
  shifts: string,
) {
  const film = `game-${job}`;
  const numbers = numbersOf(sql, team, film);
  if (!numbers) return [];
  const worn = wornIn(sql, team, film, teamMemberIds(sql, team));
  if (!worn.length) return [];
  const game = isGame(sql, film);
  // Only showing a player asks the record.
  const said = carry(
    undefined as never,
    JSON.parse(shifts) as Shift[],
    numbers,
  );
  return sql
    .exec<{
      clip: string;
      start: number;
      end: number;
      at: number;
      expires: number;
      moment: string;
    }>(
      `SELECT c.id clip,c.start,c.end,c.at,c.expires,m.value moment
        FROM hone_advice a, json_each(a.moments) m
        JOIN hone_clips c ON c.job=a.job AND c.source='advice-'||m.key WHERE a.job=?`,
      job,
    )
    .toArray()
    .flatMap(({ moment, ...clip }) => {
      const m = JSON.parse(moment) as Pick<
        AdviceMoment,
        "kind" | "path" | "shift" | "says"
      > & { sure: number };
      const who =
        m.shift === null ? said.at(m.path, clip.at) : said.of(m.shift, clip.at);
      if (who.number === null || who.sure === null || who.sure < him) return [];
      const person = worn.find(
        (w) => w.number === who.number && w.color === who.color,
      )?.person_id;
      if (!person) return [];
      return [
        {
          ...clip,
          metric: metrics[m.kind],
          observed: m.says,
          // A change is read off the record alone and has no answer to be sure of.
          confidence: m.sure ? m.sure / 100 : 0.9,
          person,
          jersey: game ? who.number : printKey(who.number, who.color as number),
        },
      ];
    });
}
