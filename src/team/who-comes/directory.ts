/**
 * The operator's directory's side of the pool: one row per server, its sums over its teams. A server is answered with
 * the total of all the others, where at least two of them are behind it. The server's id keys the row so that it can be replaced and deleted, and leaves nowhere.
 */
import { InputError } from "../../errors";
import { addExams, noExam } from "./exam";
import { capped, KINDS, LOOKS } from "./model";
import {
  type Exam,
  type LookTotals,
  POOL_FORMAT,
  type Pool,
  type Tally,
} from "./pool";
import { POOL_DAYS } from "./store";

/** Three looks of five kinds and two exams stay well under this. */
const MOST_BYTES = 4096;
const EXAM = [
  "games",
  "ours",
  "ins",
  "average",
  "leadIns",
  "leadIns2",
  "leadAverage",
  "leadAverage2",
];
/** Sums of differences; every other number counts something. */
const SIGNED = ["leadIns", "leadAverage"];

type Fields = Record<string, unknown>;

const only = (value: unknown, keys: readonly string[]): value is Fields =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.keys(value).every((key) => keys.includes(key));

const whole = (value: unknown, signed = false) =>
  Number.isSafeInteger(value) && (signed || (value as number) >= 0);

const tally = (value: unknown) =>
  Array.isArray(value) &&
  value.length === 2 &&
  value.every((one) => whole(one)) &&
  value[1] <= value[0];

/** Sums that some games could give: each lead is the difference of its two misses, and no square is too small. */
const possible = (one: Exam) =>
  (["Ins", "Average"] as const).every((name) => {
    const lead = one[`lead${name}`];
    const squares = one[`lead${name}2`];
    return (
      lead === one[name === "Ins" ? "ins" : "average"] - one.ours &&
      squares >= Math.abs(lead) &&
      squares * one.games >= lead ** 2 &&
      (one.games > 0 || (one.ours === 0 && squares === 0))
    );
  });

const exam = (value: unknown) =>
  only(value, EXAM) &&
  EXAM.every((key) => whole(value[key], SIGNED.includes(key))) &&
  possible(value as Exam);

/** The last 60 days are a part of the whole window. */
const part = (recent: Exam, all: Exam) =>
  (["games", "ours", "ins", "average"] as const).every(
    (key) => recent[key] <= all[key],
  );

const look = (value: unknown) => {
  if (!only(value, ["kinds", "exam", "recent"])) return false;
  const { kinds } = value;
  return (
    only(kinds, KINDS) &&
    Object.values(kinds).every(tally) &&
    exam(value.exam) &&
    exam(value.recent) &&
    part(value.recent as Exam, value.exam as Exam)
  );
};

function checked(body: unknown): Pool {
  if (
    only(body, ["format", "looks"]) &&
    (JSON.stringify(body)?.length ?? 0) <= MOST_BYTES &&
    body.format === POOL_FORMAT &&
    only(body.looks, LOOKS.map(String)) &&
    Object.values(body.looks).every(look)
  )
    return body as Pool;
  throw new InputError("Unknown action.");
}

/** With one other server behind a number, the asker would be handed that server's exact sums. */
const FEWEST = 2;
/** The most games one server brings into an exam, and the largest miss a game of a real team has on average. */
const MOST_GAMES = 40;
const MOST_MISS = 15;

/** One server's exam at its limit: more games weigh as that many; misses no team has leave it out. */
function limited(one: Exam): Exam {
  const out = noExam();
  const worst = Math.max(one.ours, one.ins, one.average);
  const squares = Math.max(one.leadIns2, one.leadAverage2);
  if (worst > MOST_MISS * one.games || squares > MOST_MISS ** 2 * one.games)
    return out;
  const share = Math.min(1, MOST_GAMES / one.games || 0);
  for (const key of Object.keys(out) as (keyof Exam)[])
    out[key] = one[key] * share;
  return out;
}

/** The sum of one slice over the servers that have something in it; nothing unless there are enough of them. */
const enough = <T>(
  found: T[],
  has: (one: T) => boolean,
  add: (a: T, b: T) => T,
) => {
  const with_ = found.filter(has);
  return with_.length < FEWEST ? undefined : with_.reduce(add);
};

/** The other servers' total, slice by slice: each kind of answer, the exam and its recent part. */
function together(found: LookTotals[]): LookTotals | undefined {
  const kinds: LookTotals["kinds"] = {};
  for (const kind of KINDS) {
    const sum = enough(
      found.flatMap((one) => (one.kinds[kind] ? [one.kinds[kind]] : [])),
      ([n]) => n > 0,
      (a, b): Tally => [a[0] + b[0], a[1] + b[1]],
    );
    if (sum) kinds[kind] = sum;
  }
  const [exam, recent] = (["exam", "recent"] as const).map((part) =>
    enough(
      found.map((one) => one[part]),
      (one) => one.games > 0,
      addExams,
    ),
  );
  if (!exam && !recent && !Object.keys(kinds).length) return;
  return { kinds, exam: exam ?? noExam(), recent: recent ?? noExam() };
}

/** Stores one server's sums in place of its last and adds up the others' fresh ones, each held to its limit. */
export function poolWhoComes(
  sql: SqlStorage,
  guildId: string,
  body: unknown,
  now: number,
): Pool {
  sql.exec(
    "INSERT OR REPLACE INTO platform_who_comes (guild_id, at, body) VALUES (?, ?, ?)",
    guildId,
    now,
    JSON.stringify(checked(body)),
  );
  const others = sql
    .exec<{ body: string }>(
      "SELECT body FROM platform_who_comes WHERE guild_id <> ? AND at >= ?",
      guildId,
      now - POOL_DAYS * 86_400_000,
    )
    .toArray()
    .map((row) => JSON.parse(row.body) as Pool)
    .filter((one) => one.format === POOL_FORMAT);
  const out: Pool = { format: POOL_FORMAT, looks: {} };
  for (const at of LOOKS) {
    const total = together(
      others.flatMap(({ looks }) => {
        const found = looks[at];
        return found
          ? [
              {
                kinds: capped(found.kinds),
                exam: limited(found.exam),
                recent: limited(found.recent),
              },
            ]
          : [];
      }),
    );
    if (total) out.looks[at] = total;
  }
  return out;
}
