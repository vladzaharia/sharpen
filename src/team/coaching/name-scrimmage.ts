import { slotKind } from "../lineup-slots";
import { publishedSpot } from "../roster";
import { iceRead } from "./ice-prints";
import { iceRoster } from "./ice-roster";
import { him, type NumberRow } from "./record/carry";
import { printKey, validColor } from "./replay-print";
import { chartAssignments } from "./scrimmage-conflicts";
import { sweatersOf } from "./sweater-asks";
import type { AnalysisResult } from "./video-api";

type Sql = Pick<SqlStorage, "exec">;
type Reads = {
  clips: AnalysisResult["clips"];
  /** The numbers of the film's record, where there is one. */
  rows?: readonly NumberRow[];
};
type Print = {
  number: number;
  color: number;
  /** Two readers agreed on a clip. */
  reviewed: boolean;
  first: number;
  last: number;
};

// Seconds between two looks that count as two.
const apart = 20;

/** The sweaters the film shows, also those not sure enough to name anybody: they still count against a roster number. */
function read({ clips, rows }: Reads) {
  const prints = new Map<number, Print>();
  const add = (
    number: number,
    color: number,
    from: number,
    to: number,
    reviewed: boolean,
  ) => {
    const key = printKey(number, color);
    const prior = prints.get(key);
    prints.set(key, {
      number,
      color,
      reviewed: reviewed || !!prior?.reviewed,
      first: Math.min(from, prior?.first ?? from),
      last: Math.max(to, prior?.last ?? to),
    });
  };
  for (const clip of clips) {
    if (!Array.isArray(clip?.reads) || clip.score < 75) continue;
    for (const r of clip.reads) {
      const at = r?.seenAt?.[0];
      if (iceRead(clip, r) && at !== undefined)
        add(r.number as number, r.sweater as number, at, at, true);
    }
  }
  // Rows out of form cost the record elsewhere. Here they are passed over.
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!Array.isArray(row)) continue;
    const [, number, color, , sure, first, last] = row;
    if (
      number !== null &&
      Number.isInteger(number) &&
      number >= 0 &&
      number <= 99 &&
      validColor(color) &&
      sure >= him &&
      Number.isFinite(first) &&
      Number.isFinite(last)
    )
      add(number, color, first / 10, last / 10, false);
  }
  return prints;
}

const inGoal = (sql: Sql, game: string, person: string) => {
  const spot = publishedSpot(sql, game, person);
  return !!spot && slotKind(spot.slot) === "goal";
};

/** Who is In or marked here. */
const present = (sql: Sql, game: string) =>
  new Set(
    sql
      .exec<{ person_id: string }>(
        `SELECT person_id FROM availability v WHERE game_id=?1 AND status='in' AND wait_seq IS NULL AND reconfirm=0
          AND NOT EXISTS (SELECT 1 FROM attendance a
            WHERE a.game_id=?1 AND a.person_id=v.person_id AND a.status NOT IN ('here','late'))
        UNION SELECT person_id FROM attendance WHERE game_id=?1 AND status IN ('here','late')`,
        game,
      )
      .toArray()
      .map((row) => row.person_id),
  );

/**
 * Who wore what in a scrimmage whose review was ordered by itself, without numbers: first what players said about their
 * sweater, then the confirmed roster for who said nothing. The links are ours alone. The film program never gets them.
 */
export function nameScrimmage(
  sql: Sql,
  team: string,
  job: string,
  game: string,
  reads: Reads,
) {
  // Numbers somebody put there win.
  if (
    sql.exec("SELECT 1 FROM hone_numbers WHERE job=? LIMIT 1", job).toArray()
      .length
  )
    return;
  const prints = read(reads);
  const sure = [...prints.values()].filter(
    (p) => p.reviewed || p.last - p.first >= apart,
  );
  if (!sure.length) return;
  // Somebody can ask to be forgotten while the film is being read.
  const forgotten = new Set(
    sql
      .exec<{ person_id: string }>("SELECT person_id FROM lineup_excluded")
      .toArray()
      .map((row) => row.person_id),
  );
  const [day] = sql
    .exec<{ local_date: string }>(
      "SELECT local_date FROM games WHERE id=?",
      game,
    )
    .toArray();
  if (!day) return;
  const spoken = new Set<string>();
  const numbers = new Set<number>();
  const named = new Map<number, string[]>();
  for (const { person_id, said } of sweatersOf(sql, team, day.local_date)) {
    if (forgotten.has(person_id) || said.answer === "skip") continue;
    spoken.add(person_id);
    if (said.answer !== "worn") continue;
    numbers.add(said.number);
    const key = printKey(said.number, said.color);
    named.set(key, [...(named.get(key) ?? []), person_id]);
  }
  const picks = new Map<string, Print>();
  for (const print of sure) {
    const [person, another] =
      named.get(printKey(print.number, print.color)) ?? [];
    if (person && !another) picks.set(person, print);
  }
  const here = present(sql, game);
  const shown = new Set(sure.map((p) => printKey(p.number, p.color)));
  for (const { number, color, personId } of iceRoster(sql, team, [
    ...prints.values(),
  ])) {
    const print = prints.get(printKey(number, color));
    if (
      print &&
      shown.has(printKey(number, color)) &&
      !numbers.has(number) &&
      here.has(personId) &&
      !spoken.has(personId) &&
      !picks.has(personId) &&
      !forgotten.has(personId) &&
      !inGoal(sql, game, personId)
    )
      picks.set(personId, print);
  }
  // A confirmed chart of the evening is somebody's own entry too.
  const chart = chartAssignments(sql, game);
  const links = [...picks]
    .filter(([person, { number }]) =>
      chart.every((c) => (c.person_id === person) === (c.number === number)),
    )
    .slice(0, 50);
  for (const [person, { number, color }] of links)
    sql.exec(
      "INSERT INTO hone_numbers(job,person_id,number,goalie,color,sheet) VALUES(?,?,?,0,?,1)",
      job,
      person,
      number,
      color,
    );
  // A link in a session counts only where the job's own request has its sweater (`sessionSweater`).
  sql.exec(
    "UPDATE hone_jobs SET request=json_set(request,'$.assignment.numbers',json(?)) WHERE id=?",
    JSON.stringify(
      links.map(([, { number, color }]) => ({ number, color, goalie: false })),
    ),
    job,
  );
}
