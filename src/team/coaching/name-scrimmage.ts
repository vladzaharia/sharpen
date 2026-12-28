import { slotKind } from "../lineup-slots";
import { publishedSpot } from "../roster";
import { iceRead } from "./ice-prints";
import { iceRoster } from "./ice-roster";
import { enough, him, type NumberRow } from "./record/carry";
import { printKey, validColor } from "./replay-print";
import { chartAssignments } from "./scrimmage-conflicts";
import { present, wordsOf } from "./sweater-asks";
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
  /** The measurements in looks that are sure enough to name somebody, when the first look ended and the last began. */
  looked: number;
  first: number;
  last: number;
};

// As open ice asks: a look is three measurements, and two looks lie this many seconds apart.
const lookReads = 3;
const apart = 20;

/**
 * Every sweater the film shows, also one not sure enough to name anybody: it still counts against a roster number.
 * `twice`: read on two paths at the same moment, so two people wear it.
 */
function read({ clips, rows }: Reads) {
  const prints = new Map<number, Print>();
  const seen = (number: number, color: number) => {
    const key = printKey(number, color);
    const print = prints.get(key) ?? {
      number,
      color,
      reviewed: false,
      looked: 0,
      first: Number.POSITIVE_INFINITY,
      last: Number.NEGATIVE_INFINITY,
    };
    prints.set(key, print);
    return print;
  };
  for (const clip of clips) {
    if (!Array.isArray(clip?.reads) || clip.score < 75) continue;
    for (const r of clip.reads)
      if (iceRead(clip, r))
        seen(r.number as number, r.sweater as number).reviewed = true;
  }
  const places = new Map<number, NumberRow[]>();
  const twice = new Set<number>();
  // Rows out of form cost the record elsewhere. Here they are passed over.
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!Array.isArray(row)) continue;
    const [path, number, color, reads, sure, first, last] = row;
    if (
      number === null ||
      !Number.isInteger(number) ||
      number < 0 ||
      number > 99 ||
      !validColor(color) ||
      !(sure >= enough) ||
      !Number.isFinite(first) ||
      !Number.isFinite(last)
    )
      continue;
    const print = seen(number, color);
    const key = printKey(number, color);
    const others = places.get(key) ?? [];
    if (others.some((o) => o[0] !== path && o[5] <= last && first <= o[6]))
      twice.add(key);
    places.set(key, [...others, row as NumberRow]);
    if (sure >= him && reads >= lookReads) {
      print.looked += reads;
      print.first = Math.min(print.first, last / 10);
      print.last = Math.max(print.last, first / 10);
    }
  }
  return { prints, twice };
}

const inGoal = (sql: Sql, game: string, person: string) => {
  const spot = publishedSpot(sql, game, person);
  return !!spot && slotKind(spot.slot) === "goal";
};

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
  const { prints, twice } = read(reads);
  const sure = [...prints.values()].filter(
    (p) =>
      !twice.has(printKey(p.number, p.color)) &&
      (p.reviewed || (p.looked >= 2 * lookReads && p.last - p.first >= apart)),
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
  // Who spoke that date, and every number they named, is kept from the roster, also where no word can be used.
  const { only, words, held } = wordsOf(sql, team, day.local_date);
  const spoken = new Set<string>();
  const numbers = new Set(
    held.filter((h) => !forgotten.has(h.person_id)).map((h) => h.number),
  );
  const named = new Map<number, string[]>();
  for (const { person_id, said } of words) {
    if (forgotten.has(person_id) || said.answer === "skip") continue;
    spoken.add(person_id);
    if (said.answer !== "worn") continue;
    numbers.add(said.number);
    const key = printKey(said.number, said.color);
    if (only) named.set(key, [...(named.get(key) ?? []), person_id]);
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
  // A Captain's chart of the evening goes before what a player said, with the color they confirmed.
  const chart = chartAssignments(sql, game);
  const colors = new Map(
    sql
      .exec<{ number: number; color: number }>(
        "SELECT number,color FROM hone_scrimmage_colors WHERE team_id=? AND local_date=?",
        team,
        day.local_date,
      )
      .toArray()
      .map((row) => [row.number, row.color]),
  );
  // A link taken away that evening, by staff or by its player, stays away: that player with that number.
  const removed = sql
    .exec<{ person_id: string; number: number }>(
      `SELECT person_id,before->>1 AS number FROM team_audit
        WHERE team_id=? AND subject='scrimmage-link' AND after IS NULL
        AND CASE WHEN json_valid(before) THEN before->>0=? ELSE 0 END`,
      team,
      day.local_date,
    )
    .toArray();
  // Whoever said "That's not me" about this game is not named in it by a second read, nor by a chart.
  const denied = new Set(
    sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM team_audit WHERE team_id=? AND subject='film-correction' AND after=?",
        team,
        game,
      )
      .toArray()
      .map((row) => row.person_id),
  );
  const links = [...picks]
    .filter(
      ([person, { number, color }]) =>
        // Unless somebody put exactly that link back.
        !denied.has(person) &&
        (chart.some((c) => c.person_id === person && c.number === number) ||
          !removed.some(
            (r) => r.person_id === person && r.number === number,
          )) &&
        chart.every(
          (c) =>
            (c.person_id === person) === (c.number === number) &&
            (c.number !== number || (colors.get(number) ?? color) === color),
        ),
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
