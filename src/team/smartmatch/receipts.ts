// What a team's lineups looked like and what a captain did with them, for later learning. Rows are only ever added.
// People are small numbers that lineup_receipt_people names, so removing a person leaves a receipt without them.

import { onGameMerged } from "../league/game-merged";
import { fnv1a } from "../lineup";
import { sourceVersion } from "./sources";
import { MODEL_FORMAT } from "./store";

type Sql = Pick<SqlStorage, "exec">;
type Kind = "proposed" | "published" | "offered" | "taken" | "passed";
export type OfferedSwap = {
  from: string;
  to: string;
  /** The kinds of reason shown: a leading "-" is a cost. */
  reasons: readonly string[];
};

/** A team's rows older than this go when it next writes one. */
const KEEP_DAYS = 400;
/** A game keeps its first proposal and this many of its latest rows: about 50 KB a team a season. */
const LATEST = 5;

export function initReceipts(sql: Sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS lineup_receipt_people (
    n INTEGER PRIMARY KEY AUTOINCREMENT, team_id TEXT NOT NULL, person_id TEXT NOT NULL)`);
  sql.exec(
    "CREATE INDEX IF NOT EXISTS lineup_receipt_people_who ON lineup_receipt_people (team_id, person_id)",
  );
  sql.exec(`CREATE TABLE IF NOT EXISTS lineup_receipts (
    id INTEGER PRIMARY KEY, team_id TEXT NOT NULL, game_id TEXT NOT NULL, kind TEXT NOT NULL,
    at INTEGER NOT NULL, weights TEXT NOT NULL, body TEXT NOT NULL)`);
  sql.exec(
    "CREATE INDEX IF NOT EXISTS lineup_receipts_game ON lineup_receipts (team_id, game_id)",
  );
}

/** The team a receipt for this game belongs to; undefined while the server holds no receipt tables. */
function teamOf(sql: Sql, gameId: string): string | undefined {
  if (
    !sql
      .exec("SELECT 1 FROM sqlite_master WHERE name = 'lineup_receipts'")
      .toArray().length
  )
    return;
  return sql
    .exec<{ team_id: string }>("SELECT team_id FROM games WHERE id = ?", gameId)
    .toArray()[0]?.team_id;
}

function numberOf(sql: Sql, teamId: string, personId: string): number {
  const find = () =>
    sql
      .exec<{ n: number }>(
        "SELECT n FROM lineup_receipt_people WHERE team_id = ? AND person_id = ? ORDER BY n LIMIT 1",
        teamId,
        personId,
      )
      .toArray()[0]?.n;
  const known = find();
  if (known !== undefined) return known;
  sql.exec(
    "INSERT INTO lineup_receipt_people (team_id, person_id) VALUES (?, ?)",
    teamId,
    personId,
  );
  return find() as number;
}

const latest = (sql: Sql, gameId: string, kinds: readonly Kind[]) =>
  sql
    .exec<{ kind: Kind; body: string }>(
      "SELECT kind, body FROM lineup_receipts WHERE game_id = ? AND kind IN (SELECT value FROM json_each(?)) ORDER BY id DESC LIMIT 1",
      gameId,
      JSON.stringify(kinds),
    )
    .toArray()[0];

function add(
  sql: Sql,
  teamId: string,
  gameId: string,
  kind: Kind,
  body: string,
  now: number,
) {
  sql.exec(
    "INSERT INTO lineup_receipts (team_id, game_id, kind, at, weights, body) VALUES (?, ?, ?, ?, ?, ?)",
    teamId,
    gameId,
    kind,
    now,
    `${MODEL_FORMAT}.${fnv1a(sourceVersion).toString(16)}`,
    body,
  );
  sql.exec(
    "DELETE FROM lineup_receipts WHERE team_id = ? AND at < ?",
    teamId,
    now - KEEP_DAYS * 86400,
  );
  sql.exec(
    `DELETE FROM lineup_receipts WHERE team_id = ?1 AND game_id = ?2
       AND id NOT IN (SELECT id FROM lineup_receipts WHERE team_id = ?1 AND game_id = ?2 ORDER BY id DESC LIMIT ?3)
       AND id IS NOT (SELECT MIN(id) FROM lineup_receipts WHERE team_id = ?1 AND game_id = ?2 AND kind = 'proposed')`,
    teamId,
    gameId,
    LATEST,
  );
}

/** "L1C:3 L1W1:4*": filled spots only; a star marks one a captain placed or locked. */
function lineupText(sql: Sql, teamId: string, gameId: string, from: string) {
  return sql
    .exec<{ slot: string; person_id: string; hand: number }>(from, gameId)
    .toArray()
    .map(
      (row) =>
        `${row.slot}:${numberOf(sql, teamId, row.person_id)}${row.hand ? "*" : ""}`,
    )
    .join(" ");
}

/** The draft the lineup proposed; the same one twice in a row is written once. */
export function noteProposed(sql: Sql, gameId: string, now: number) {
  const teamId = teamOf(sql, gameId);
  if (!teamId) return;
  const body = lineupText(
    sql,
    teamId,
    gameId,
    "SELECT slot, person_id, (source = 'ca' OR locked) AS hand FROM roster_slots WHERE game_id = ? AND person_id IS NOT NULL ORDER BY slot",
  );
  if (!body || latest(sql, gameId, ["proposed"])?.body === body) return;
  add(sql, teamId, gameId, "proposed", body, now);
}

/** A captain's publish, and what became of a swap that was still on offer. */
export function notePublished(
  sql: Sql,
  gameId: string,
  now: number,
  /** False when the lineup went out by itself: nobody passed anything over. */
  byCaptain: boolean,
) {
  const teamId = teamOf(sql, gameId);
  if (!teamId) return;
  const body = lineupText(
    sql,
    teamId,
    gameId,
    `SELECT p.value ->> 'slot' AS slot, p.value ->> 'personId' AS person_id,
       EXISTS (SELECT 1 FROM roster_slots s WHERE s.game_id = r.game_id AND s.person_id = p.value ->> 'personId'
         AND (s.source = 'ca' OR s.locked)) AS hand
     FROM rosters r, json_each(r.published_slots) p
     WHERE r.game_id = ? AND p.value ->> 'personId' IS NOT NULL ORDER BY slot`,
  );
  add(sql, teamId, gameId, "published", body, now);
  const offer = latest(sql, gameId, ["offered", "taken", "passed"]);
  if (!byCaptain || offer?.kind !== "offered") return;
  const [, from, a, to, b] = /^(\w+):(\d+)>(\w+):(\d+)/.exec(offer.body) ?? [];
  const spots = new Map(
    body.split(" ").map((spot) => {
      const [slot, n] = spot.replace("*", "").split(":");
      return [n, slot];
    }),
  );
  // 0 is an open spot. Someone who is no longer in the lineup says nothing about the swap.
  const moved = [
    [a, to],
    [b, from],
  ].filter(([n]) => n !== "0");
  if (!moved.length || moved.some(([n]) => !spots.has(n as string))) return;
  const taken = moved.every(([n, slot]) => spots.get(n as string) === slot);
  add(sql, teamId, gameId, taken ? "taken" : "passed", offer.body, now);
}

/** A swap shown to a captain; the same one for the same game is written once. */
export function noteOffered(
  sql: Sql,
  gameId: string,
  swap: OfferedSwap,
  now: number,
) {
  const teamId = teamOf(sql, gameId);
  if (!teamId) return;
  const spot = (slot: string) => {
    const personId = sql
      .exec<{ person_id: string | null }>(
        "SELECT person_id FROM roster_slots WHERE game_id = ? AND slot = ?",
        gameId,
        slot,
      )
      .toArray()[0]?.person_id;
    return `${slot}:${personId ? numberOf(sql, teamId, personId) : 0}`;
  };
  const body = `${spot(swap.from)}>${spot(swap.to)}|${swap.reasons.join(",")}`;
  if (
    sql
      .exec(
        "SELECT 1 FROM lineup_receipts WHERE game_id = ? AND kind = 'offered' AND body = ?",
        gameId,
        body,
      )
      .toArray().length
  )
    return;
  add(sql, teamId, gameId, "offered", body, now);
}

/** The captain made the swap from the advice. */
export function noteTaken(sql: Sql, gameId: string, now: number) {
  const teamId = teamOf(sql, gameId);
  if (!teamId) return;
  const offer = latest(sql, gameId, ["offered"]);
  if (offer) add(sql, teamId, gameId, "taken", offer.body, now);
}

/** A merge of two people: the absorbed person's numbers now name the survivor. */
export function moveReceiptPerson(sql: Sql, from: string, to: string) {
  if (
    sql
      .exec("SELECT 1 FROM sqlite_master WHERE name = 'lineup_receipt_people'")
      .toArray().length
  )
    sql.exec(
      "UPDATE lineup_receipt_people SET person_id = ? WHERE person_id = ?",
      to,
      from,
    );
}

/** A deleted team leaves nothing behind. */
export function forgetTeamReceipts(sql: Sql, teamId: string) {
  if (
    !sql
      .exec("SELECT 1 FROM sqlite_master WHERE name = 'lineup_receipts'")
      .toArray().length
  )
    return;
  sql.exec("DELETE FROM lineup_receipts WHERE team_id = ?", teamId);
  sql.exec("DELETE FROM lineup_receipt_people WHERE team_id = ?", teamId);
}

onGameMerged(
  "lineup-receipts",
  (sql, from, to) => {
    if (teamOf(sql, to))
      sql.exec(
        "UPDATE lineup_receipts SET game_id = ? WHERE game_id = ?",
        to,
        from,
      );
  },
  { tables: ["lineup_receipts"] },
);
