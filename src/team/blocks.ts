import { REQUEST_OUT_OF_DATE } from "../copy";
import { InputError } from "../errors";
import { namesOf, numbersOf } from "../people/facts";
import { withdrawBlockedSkates } from "./coaching/practice";
import type { Who } from "./games";
import { teamMembership } from "./league/matching";
import {
  type Position,
  personOf,
  rankedPositions,
  skaterRanksByPerson,
  teamPlayerKinds,
} from "./positions";
import { effectiveRank, type RankRoles } from "./ranks";
import { usesPositions } from "./smartmatch/method";
import { type Quiet, stopPersonalAsks } from "./sub-asks";

type Sql = Pick<SqlStorage, "exec">;
/** What a teammate already reads on a player's page and beside a name in a lineup. */
type Player = {
  personId: string;
  name: string;
  number: string;
  team: string;
  position?: Position;
  mark?: "captain" | "alternate";
};
export type BlockSource =
  | { source: "player"; person: string; team: string }
  | { source: "announcement"; announcementId: string; version: number }
  | { source: "ask"; askId: string };
export type PersonBlock = {
  id: string;
  name: string;
  at: number;
} & (
  | Omit<Player, "team">
  /** Someone the reader may not name: only how the reader came to block them. */
  | { hidden: BlockSource["source"]; personId?: undefined }
);
export type BlockList = { blocked: PersonBlock[]; players: Player[] };

const unavailable = () => new InputError("Person unavailable.");
const active = (sql: Sql, who: Who, team: unknown): team is string =>
  typeof team === "string" &&
  !!team &&
  !!sql
    .exec("SELECT 1 FROM teams WHERE id=? AND archived_at IS NULL", team)
    .toArray().length &&
  !!(who.rank(team) || who.access.manager);

/** Same roster grant as a player sheet. Don't include the unlinked league
 * pool, disclose account IDs, or label a sender by a name outside this grant. */
export function blockList(sql: Sql, who: Who, roles: RankRoles): BlockList {
  const players = new Map<string, Player>();
  const kinds = teamPlayerKinds(sql, "");
  const ranked = skaterRanksByPerson(sql);
  for (const { id } of sql.exec<{ id: string }>(
    "SELECT id FROM teams WHERE archived_at IS NULL ORDER BY name,id",
  )) {
    if (!who.rank(id) && !who.access.manager) continue;
    const ids = teamMembership(sql, id).map((m) => m.personId);
    const skaters = usesPositions(sql, id);
    const numbers = numbersOf(sql, ids, id);
    const names = namesOf(sql, ids);
    for (const row of sql.exec<{ personId: string }>(
      `
      SELECT p.id AS personId FROM people p JOIN profiles a ON a.person_id=p.id
      WHERE a.discord_id<>? AND p.id IN (SELECT value FROM json_each(?)) AND p.merged_into IS NULL`,
      who.actorId,
      JSON.stringify(ids),
    ))
      if (!players.has(row.personId)) {
        const position = rankedPositions(
          kinds.get(row.personId) ?? null,
          (skaters && ranked.get(row.personId)) || [],
        )[0]?.position;
        const mark = effectiveRank(sql, roles, row.personId, id);
        players.set(row.personId, {
          ...row,
          number: numbers.get(row.personId) ?? "",
          team: id,
          name: names.get(row.personId) ?? "Player",
          ...(position ? { position } : {}),
          ...(mark === "captain" || mark === "alternate" ? { mark } : {}),
        });
      }
  }
  const blocked = sql
    .exec<{
      id: string;
      person_id: string;
      source: BlockSource["source"];
      blocked_at: number;
    }>(
      `
    SELECT b.id,p.person_id,b.source,b.blocked_at FROM person_blocks b JOIN profiles p ON p.discord_id=b.target
    WHERE b.owner=?1
    UNION ALL SELECT id,'',source,blocked_at FROM removed_blocks WHERE owner=?1
    ORDER BY blocked_at DESC,id`,
      who.actorId,
    )
    .toArray()
    .map((row): PersonBlock => {
      const known = players.get(row.person_id);
      players.delete(row.person_id);
      const entry = { id: row.id, at: row.blocked_at };
      if (known) {
        const { team: _, ...person } = known;
        return { ...entry, ...person };
      }
      return {
        ...entry,
        hidden: row.source,
        name:
          row.source === "ask"
            ? "Sub request sender"
            : row.source === "announcement"
              ? "Announcement sender"
              : "Former teammate",
      };
    });
  return {
    blocked,
    players: [...players.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

function sender(
  sql: Sql,
  who: Who,
  body: Record<string, unknown>,
  person: string,
) {
  if (
    body.source === "player" &&
    active(sql, who, body.team) &&
    typeof body.person === "string" &&
    teamMembership(sql, body.team).some((m) => m.personId === body.person)
  )
    return body.person;
  if (
    body.source === "announcement" &&
    typeof body.announcementId === "string" &&
    typeof body.version === "number" &&
    Number.isSafeInteger(body.version)
  ) {
    const row = sql
      .exec<{ team_id: string; updated_by: string }>(
        `
      SELECT a.team_id,a.updated_by FROM game_announcements a
      JOIN games g ON g.id=a.game_id AND g.team_id=a.team_id AND g.archived_at IS NULL
      WHERE a.id=? AND a.version=? AND a.text IS NOT NULL`,
        body.announcementId,
        body.version,
      )
      .toArray()[0];
    if (row && active(sql, who, row.team_id)) return row.updated_by;
  }
  if (body.source === "ask" && typeof body.askId === "string") {
    const ask = sql
      .exec<{ started_by: string }>(
        `
      SELECT a.started_by FROM sub_asks a JOIN sub_ask_people p ON p.ask_id=a.id
      WHERE a.id=? AND p.person_id=? AND p.asked_at IS NOT NULL`,
        body.askId,
        person,
      )
      .toArray()[0];
    if (ask) return ask.started_by;
  }
  throw unavailable();
}

/** The outer Workshop mutation owns the transaction and the verified actor.
 * Only an opaque ID belonging to this actor can undo an existing block. */
export function changeBlock(
  sql: SqlStorage,
  who: Who,
  body: Record<string, unknown>,
  now: number,
  quiet: Quiet | undefined,
) {
  if (body.action === "unblock" && typeof body.id === "string") {
    const gone = (table: "person_blocks" | "removed_blocks") =>
      sql.exec(
        `DELETE FROM ${table} WHERE id=? AND owner=?`,
        body.id as string,
        who.actorId,
      ).rowsWritten;
    // A block against somebody who was removed waits in the second table.
    if (!gone("person_blocks") && !gone("removed_blocks")) throw unavailable();
    return;
  }
  if (body.action !== "block" || typeof body.source !== "string")
    throw new InputError(REQUEST_OUT_OF_DATE);
  const me = personOf(sql, who.actorId);
  if (!me) throw unavailable();
  const person = sender(sql, who, body, me);
  if (person === me) throw unavailable();
  const target = sql
    .exec<{ discord_id: string }>(
      "SELECT discord_id FROM profiles WHERE person_id=?",
      person,
    )
    .toArray()[0]?.discord_id;
  if (!target) throw unavailable();
  const id = crypto.randomUUID();
  const added = sql.exec(
    `INSERT INTO person_blocks(id,owner,target,source,blocked_at)
    VALUES(?,?,?,?,?) ON CONFLICT(owner,target) DO NOTHING`,
    id,
    who.actorId,
    target,
    body.source,
    now,
  );
  if (added.rowsWritten) {
    stopPersonalAsks(sql, me, person, now, quiet);
    withdrawBlockedSkates(sql, me, person);
  }
  return sql
    .exec<{ id: string }>(
      "SELECT id FROM person_blocks WHERE owner=? AND target=?",
      who.actorId,
      target,
    )
    .one().id;
}
