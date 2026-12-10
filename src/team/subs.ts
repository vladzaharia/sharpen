import { CA_ONLY } from "../copy";
import { InputError } from "../errors";
import type { Answerer } from "./availability";
import { teamMembership } from "./league/matching";
import { clashWith } from "./my-games";
import { playerKind, skaterPositions } from "./positions";

type Sql = SqlStorage;
// Replaced by `Seat` and `waitingFor` from ./waitlist at integration.
type Seat = "skater" | "goalie";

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
  return teamSubs(sql, teamId);
}

/** The waitlist for a game, first first; `place` is one-based within the seat. */
function waitingFor(
  sql: Sql,
  gameId: string,
  opts: { kind?: Seat; position?: string } = {},
): { personId: string; kind: Seat; position: string; place: number }[] {
  const game = sql
    .exec<{ team_id: string }>("SELECT team_id FROM games WHERE id = ?", gameId)
    .toArray()[0];
  if (!game) return [];
  const places = { skater: 0, goalie: 0 };
  return sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM availability WHERE game_id = ? AND status = 'in' AND wait_seq IS NOT NULL ORDER BY wait_seq, person_id",
      gameId,
    )
    .toArray()
    .map((row) => {
      const kind: Seat =
        playerKind(sql, row.person_id, game.team_id) === "goalie"
          ? "goalie"
          : "skater";
      const position =
        kind === "goalie"
          ? "G"
          : (skaterPositions(sql, row.person_id, game.team_id)[0] ?? "S");
      places[kind] += 1;
      return { personId: row.person_id, kind, position, place: places[kind] };
    })
    .filter(
      (waiter) =>
        (!opts.kind || waiter.kind === opts.kind) &&
        (!opts.position ||
          opts.position === "S" ||
          waiter.position === opts.position),
    );
}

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
