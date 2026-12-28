/**
 * The operator's directory's side of the pool: one row per server, its sums over its teams. A server is answered with
 * the total of all the others. The server's id keys the row so that it can be replaced and deleted, and leaves nowhere.
 */
import { InputError } from "../../errors";
import { capped, KINDS, LOOKS } from "./model";
import { type LookTotals, POOL_FORMAT, type Pool } from "./pool";
import { addLooks } from "./store";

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

const exam = (value: unknown) =>
  only(value, EXAM) &&
  EXAM.every((key) => whole(value[key], SIGNED.includes(key)));

const look = (value: unknown) => {
  if (!only(value, ["kinds", "exam", "recent"])) return false;
  const { kinds } = value;
  return (
    only(kinds, KINDS) &&
    Object.values(kinds).every(tally) &&
    exam(value.exam) &&
    exam(value.recent)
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

/** Stores one server's sums in place of its last and adds up the others', each held to its limit of answers. */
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
  const out: Pool = { format: POOL_FORMAT, looks: {} };
  for (const row of sql
    .exec<{ body: string }>(
      "SELECT body FROM platform_who_comes WHERE guild_id <> ?",
      guildId,
    )
    .toArray()) {
    const { format, looks } = JSON.parse(row.body) as Pool;
    if (format !== POOL_FORMAT) continue;
    for (const at of LOOKS) {
      const found: LookTotals | undefined = looks[at];
      if (found)
        out.looks[at] = addLooks(out.looks[at], {
          ...found,
          kinds: capped(found.kinds),
        });
    }
  }
  return out;
}
