import { CA_ONLY } from "../copy";
import { InputError } from "../errors";
import type { Answerer } from "./availability";
import { teamMembership } from "./league/matching";
import { clashWith } from "./my-games";
import { type Seat, waitingFor } from "./waitlist";

type Sql = SqlStorage;

const POSITIONS = ["C", "W", "D", "G"];

export type TeamSub = { personId: string; position: string; place: number };
export type Candidate = {
  personId: string;
  source: "waitlist" | "team" | "server";
  position: string;
  clash: boolean;
  /** Sub requests are Off: listed, never asked. */
  off: boolean;
};

const canManage = (who: Pick<Answerer, "rank">, teamId: string) => {
  const rank = who.rank(teamId);
  return rank === "captain" || rank === "alternate";
};

/** A team's sub list in its order; `place` is one-based within the position. */
export function teamSubs(sql: Sql, teamId: string): TeamSub[] {
  const counts = new Map<string, number>();
  return sql
    .exec<{ person_id: string; position: string }>(
      "SELECT person_id, position FROM team_subs WHERE team_id = ? ORDER BY seq",
      teamId,
    )
    .toArray()
    .map((row) => {
      const place = (counts.get(row.position) ?? 0) + 1;
      counts.set(row.position, place);
      return { personId: row.person_id, position: row.position, place };
    });
}

/** A team's sub list version: 0 until it first changes, then one more for every change to its list. */
export function subListVersion(sql: Sql, teamId: string): number {
  return (
    sql
      .exec<{ version: number }>(
        "SELECT version FROM team_sub_lists WHERE team_id = ?",
        teamId,
      )
      .toArray()[0]?.version ?? 0
  );
}

/** Moves `personId` to the one-based place `to` among the subs of `position`; the other positions stay where they are. */
export function moveSub(
  list: { personId: string; position: string }[],
  personId: string,
  position: string,
  to: number,
): { personId: string; position: string }[] {
  const group = list.filter((entry) => entry.position === position);
  const moving = group.find((entry) => entry.personId === personId);
  if (!moving) throw new InputError("That sub is not listed here.");
  if (!Number.isInteger(to) || to < 1 || to > group.length)
    throw new InputError("Choose a place in the list.", "to");
  const order = group.filter((entry) => entry !== moving);
  order.splice(to - 1, 0, moving);
  let at = 0;
  return list.map((entry) =>
    entry.position === position
      ? (order[at++] as (typeof list)[number])
      : entry,
  );
}

/** Replaces a team's sub list with `list`, in that order. Captains and Alternates only. */
export function saveTeamSubs(
  sql: Sql,
  who: Pick<Answerer, "personId" | "rank">,
  teamId: string,
  list: { personId: string; position: string }[],
  now: number,
): TeamSub[] {
  if (!canManage(who, teamId)) throw new InputError(CA_ONLY);
  const members = new Set(teamMembership(sql, teamId).map((m) => m.personId));
  const seen = new Set<string>();
  for (const { personId, position } of list) {
    if (!POSITIONS.includes(position))
      throw new InputError("Choose a position.", "position");
    if (seen.has(personId)) throw new InputError("That sub is listed twice.");
    seen.add(personId);
    if (members.has(personId))
      throw new InputError("That player is on this team.");
    if (
      !sql.exec("SELECT 1 FROM people WHERE id = ?", personId).toArray().length
    )
      throw new InputError("Player not found.");
  }
  const before = JSON.stringify(teamSubs(sql, teamId));
  const kept = new Map(
    sql
      .exec<{ person_id: string; added_by: string; added_at: number }>(
        "SELECT person_id, added_by, added_at FROM team_subs WHERE team_id = ?",
        teamId,
      )
      .toArray()
      .map((row) => [row.person_id, row]),
  );
  sql.exec("DELETE FROM team_subs WHERE team_id = ?", teamId);
  list.forEach(({ personId, position }, index) => {
    const before = kept.get(personId);
    sql.exec(
      "INSERT INTO team_subs (team_id, person_id, position, seq, added_by, added_at) VALUES (?, ?, ?, ?, ?, ?)",
      teamId,
      personId,
      position,
      index + 1,
      before?.added_by ?? who.personId,
      before?.added_at ?? now,
    );
  });
  const saved = teamSubs(sql, teamId);
  if (JSON.stringify(saved) !== before)
    sql.exec(
      `INSERT INTO team_sub_lists (team_id, version, updated_at) VALUES (?, 1, ?)
       ON CONFLICT (team_id) DO UPDATE SET version = version + 1, updated_at = excluded.updated_at`,
      teamId,
      now,
    );
  return saved;
}

/** The list with `personId` added at `position`, or moved to it when already listed. */
export function withSub<T extends { personId: string; position: string }>(
  list: T[],
  personId: string,
  position: string,
): { personId: string; position: string }[] {
  return list.some((entry) => entry.personId === personId)
    ? list.map((entry) =>
        entry.personId === personId
          ? { personId, position }
          : { personId: entry.personId, position: entry.position },
      )
    : [
        ...list.map((e) => ({ personId: e.personId, position: e.position })),
        { personId, position },
      ];
}

/** The list without `personId`. */
export const withoutSub = <T extends { personId: string }>(
  list: T[],
  personId: string,
) => list.filter((entry) => entry.personId !== personId);

/** The people on the other team of this game: never subs for it. */
export function opponentMembers(sql: Sql, gameId: string): Set<string> {
  const opponent = sql
    .exec<{ opponent_team_id: string | null }>(
      "SELECT opponent_team_id FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0]?.opponent_team_id;
  return new Set(
    opponent ? teamMembership(sql, opponent).map((m) => m.personId) : [],
  );
}

/** Whether a sub at `position` fills the need. */
const fits = (need: { kind: Seat; position?: string }, position: string) =>
  need.kind === "goalie"
    ? position === "G"
    : position !== "G" &&
      (!need.position || need.position === "S" || need.position === position);

/**
 * Who to ask for an open spot, in order: the game's waitlisted members, then
 * the team's sub list, then the server's players who take any sub request,
 * first choice of the position first. Members and anyone In or Maybe are left out.
 */
export function subCandidates(
  sql: Sql,
  gameId: string,
  need: { kind: Seat; position?: string },
  now: number,
): Candidate[] {
  const game = sql
    .exec<{ id: string; team_id: string; starts_at: number }>(
      "SELECT id, team_id, starts_at FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0];
  if (!game) throw new InputError("Game not found.");
  const clash = (personId: string) => !!clashWith(sql, personId, game, now);
  const out: Candidate[] = waitingFor(sql, gameId, need).map((waiter) => ({
    personId: waiter.personId,
    source: "waitlist",
    position: waiter.position,
    clash: clash(waiter.personId),
    off: false,
  }));
  const skip = new Set([
    ...teamMembership(sql, game.team_id).map((m) => m.personId),
    ...sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM availability WHERE game_id = ? AND status IN ('in','maybe')",
        gameId,
      )
      .toArray()
      .map((row) => row.person_id),
    ...out.map((c) => c.personId),
    ...opponentMembers(sql, gameId),
  ]);
  const prefs = new Map(
    sql
      .exec<{ person_id: string; sub_requests: string }>(
        "SELECT person_id, sub_requests FROM player_prefs",
      )
      .toArray()
      .map((row) => [row.person_id, row.sub_requests]),
  );
  for (const sub of teamSubs(sql, game.team_id)) {
    if (skip.has(sub.personId) || !fits(need, sub.position)) continue;
    skip.add(sub.personId);
    out.push({
      personId: sub.personId,
      source: "team",
      position: sub.position,
      clash: clash(sub.personId),
      off: prefs.get(sub.personId) === "off",
    });
  }
  const server = sql
    .exec<{ person_id: string; position: string; rank: number }>(
      `SELECT r.person_id, r.position, r.rank FROM position_ranks r
         JOIN player_prefs p ON p.person_id = r.person_id
         JOIN people ON people.id = r.person_id
       WHERE p.sub_requests = 'any' AND r.rank IS NOT NULL AND people.merged_into IS NULL
       ORDER BY r.rank, people.name, r.person_id`,
    )
    .toArray();
  const goalies = sql
    .exec<{ person_id: string }>(
      `SELECT k.person_id FROM player_kinds k
         JOIN player_prefs p ON p.person_id = k.person_id
         JOIN people ON people.id = k.person_id
       WHERE k.team_id = '' AND k.kind = 'goalie' AND p.sub_requests = 'any'
         AND people.merged_into IS NULL
       ORDER BY people.name, k.person_id`,
    )
    .toArray()
    .map((row) => ({ person_id: row.person_id, position: "G", rank: 0 }));
  for (const row of [...server, ...(need.kind === "goalie" ? goalies : [])]) {
    if (skip.has(row.person_id) || !fits(need, row.position)) continue;
    skip.add(row.person_id);
    out.push({
      personId: row.person_id,
      source: "server",
      position: row.position,
      clash: clash(row.person_id),
      off: false,
    });
  }
  return out;
}
