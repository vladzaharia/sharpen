import { CA_ONLY } from "../copy";
import { subWindowOpen } from "../core/sub-window";
import { InputError } from "../errors";
import { namesOf } from "../people/facts";
import { type Answerer, answersOpen } from "./availability";
import { teamMembership } from "./league/matching";
import { clashWith } from "./my-games";
import { type SubRequests, subPositionAllowed } from "./player-prefs";
import { awayAt } from "./time-away";
import { type Seat, suspendedAmong, waitingFor } from "./waitlist";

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
  /** In their own time away: listed, never asked. */
  out?: true;
  /** Shared only for an open game that starts within the player's window. */
  availableUntil?: number;
  /** Other matching skater vacancies while sharing with any team. */
  alsoAt?: string[];
};

const canManage = (who: Pick<Answerer, "rank">, teamId: string) => {
  const rank = who.rank(teamId);
  return rank === "captain" || rank === "alternate";
};

const withPlaces = (rows: { person_id: string; position: string }[]) => {
  const counts = new Map<string, number>();
  return rows.map((row) => {
    const place = (counts.get(row.position) ?? 0) + 1;
    counts.set(row.position, place);
    return { personId: row.person_id, position: row.position, place };
  });
};

const storedSubs = (sql: Sql, teamId: string) =>
  sql
    .exec<{ person_id: string; position: string }>(
      "SELECT person_id, position FROM team_subs WHERE team_id = ? ORDER BY seq",
      teamId,
    )
    .toArray();

/** A team's sub list in its order; `place` is one-based within the position. Someone who has since joined the team is not a sub. */
export function teamSubs(sql: Sql, teamId: string): TeamSub[] {
  const rows = storedSubs(sql, teamId);
  if (!rows.length) return [];
  const members = new Set(teamMembership(sql, teamId).map((m) => m.personId));
  return withPlaces(rows.filter((row) => !members.has(row.person_id)));
}

/** Counts one change to each team's sub list, for a write that moved or deleted sub rows outside a save. */
export function bumpSubLists(
  sql: Pick<Sql, "exec">,
  teamIds: Iterable<string>,
  now: number,
) {
  for (const teamId of new Set(teamIds))
    sql.exec(
      `INSERT INTO team_sub_lists (team_id, version, updated_at) VALUES (?, 1, ?)
       ON CONFLICT (team_id) DO UPDATE SET version = version + 1, updated_at = excluded.updated_at`,
      teamId,
      now,
    );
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
  const listed = new Set(storedSubs(sql, teamId).map((row) => row.person_id));
  const seen = new Set<string>();
  const entries: { personId: string; position: string }[] = [];
  for (const { personId, position } of list) {
    if (!POSITIONS.includes(position))
      throw new InputError("Choose a position.", "position");
    if (seen.has(personId)) throw new InputError("That sub is listed twice.");
    seen.add(personId);
    const person = sql
      .exec<{ merged_into: string | null }>(
        "SELECT merged_into FROM people WHERE id = ?",
        personId,
      )
      .toArray()[0];
    if (!listed.has(personId)) {
      if (!person || person.merged_into)
        throw new InputError("Player not found.");
      if (members.has(personId))
        throw new InputError("That player is on this team.");
    } else if (members.has(personId) || !person || person.merged_into) continue;
    entries.push({ personId, position });
  }
  const before = JSON.stringify(withPlaces(storedSubs(sql, teamId)));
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
  entries.forEach(({ personId, position }, index) => {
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
  const stored = withPlaces(storedSubs(sql, teamId));
  if (JSON.stringify(stored) !== before) bumpSubLists(sql, [teamId], now);
  const saved = teamSubs(sql, teamId);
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
 * Who to ask for an open spot, in order: waitlisted players who are no longer on the team, then
 * the team's sub list, then the server's players who take any sub request,
 * first choice of the position first. Members and anyone In or Maybe are left out: a waitlisted
 * member is not a sub, and the waitlist move brings them in.
 */
export function subCandidates(
  sql: Sql,
  gameId: string,
  need: { kind: Seat; position?: string; includeOtherPositions?: boolean },
  now: number,
  shareAvailability = true,
): Candidate[] {
  const game = sql
    .exec<{
      id: string;
      team_id: string;
      starts_at: number;
      status: string;
      archived_at: number | null;
    }>(
      "SELECT id, team_id, starts_at, status, archived_at FROM games WHERE id = ?",
      gameId,
    )
    .toArray()[0];
  if (!game) throw new InputError("Game not found.");
  const clash = (personId: string) => !!clashWith(sql, personId, game, now);
  const members = new Set(
    teamMembership(sql, game.team_id).map((m) => m.personId),
  );
  const out: Candidate[] = waitingFor(sql, gameId, need)
    .filter((waiter) => !members.has(waiter.personId))
    .map((waiter) => ({
      personId: waiter.personId,
      source: "waitlist",
      position: waiter.position,
      clash: clash(waiter.personId),
      off: false,
    }));
  const skip = new Set([
    ...members,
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
      .exec<{
        person_id: string;
        sub_requests: SubRequests;
        sub_positions: string | null;
        available_until: number | null;
      }>(
        `SELECT p.person_id, p.sub_requests, p.sub_positions,
                CASE WHEN p.sub_requests != 'off' AND p.sub_available_until > ? AND
                  EXISTS (SELECT 1 FROM profiles f LEFT JOIN dm_channels d ON d.user_id = f.discord_id
                          WHERE f.person_id = p.person_id AND d.blocked_at IS NULL)
                  THEN p.sub_available_until END AS available_until
         FROM player_prefs p`,
        now,
      )
      .toArray()
      .map((row) => [
        row.person_id,
        {
          ...row,
          positions: row.sub_positions
            ? (JSON.parse(row.sub_positions) as string[])
            : [],
        },
      ]),
  );
  const allowed = (id: string, position: string) =>
    subPositionAllowed(prefs.get(id)?.positions ?? [], need.kind, position);
  const share = shareAvailability && answersOpen(game, now);
  const availability = (id: string) => {
    const until = prefs.get(id)?.available_until;
    return share && until && subWindowOpen(until, game.starts_at, now)
      ? { availableUntil: until }
      : {};
  };
  for (const sub of teamSubs(sql, game.team_id)) {
    if (
      skip.has(sub.personId) ||
      !fits(need, sub.position) ||
      !allowed(sub.personId, sub.position)
    )
      continue;
    skip.add(sub.personId);
    out.push({
      personId: sub.personId,
      source: "team",
      position: sub.position,
      clash: clash(sub.personId),
      off: prefs.get(sub.personId)?.sub_requests === "off",
      ...availability(sub.personId),
    });
  }
  const called = namesOf(sql);
  const byName = (a: { person_id: string }, b: { person_id: string }) =>
    (called.get(a.person_id) ?? "").localeCompare(
      called.get(b.person_id) ?? "",
    );
  const server = sql
    .exec<{ person_id: string; position: string; rank: number }>(
      `SELECT r.person_id, r.position, r.rank FROM position_ranks r
         JOIN player_prefs p ON p.person_id = r.person_id
         JOIN people ON people.id = r.person_id
       WHERE p.sub_requests = 'any' AND r.rank IS NOT NULL AND people.merged_into IS NULL
       ORDER BY r.rank, r.person_id`,
    )
    .toArray()
    .sort((a, b) => a.rank - b.rank || byName(a, b));
  const goalies = sql
    .exec<{ person_id: string }>(
      `SELECT k.person_id FROM player_kinds k
         JOIN player_prefs p ON p.person_id = k.person_id
         JOIN people ON people.id = k.person_id
       WHERE k.team_id = '' AND k.kind = 'goalie' AND p.sub_requests = 'any'
         AND people.merged_into IS NULL
       ORDER BY k.person_id`,
    )
    .toArray()
    .map((row) => ({ person_id: row.person_id, position: "G", rank: 0 }))
    .sort(byName);
  // Sub preferences may include another position than the player's regular
  // position. Keep ranked choices ahead of those extra positions.
  const extra = sql
    .exec<{ person_id: string; position: string }>(
      `SELECT p.person_id, j.value AS position FROM player_prefs p
         JOIN people ON people.id = p.person_id, json_each(p.sub_positions) j
       WHERE p.sub_requests = 'any' AND people.merged_into IS NULL
       ORDER BY p.person_id, j.key`,
    )
    .toArray()
    .sort(byName);
  for (const row of [
    ...server,
    ...(need.kind === "goalie" ? goalies : []),
    ...extra,
  ]) {
    if (
      skip.has(row.person_id) ||
      !fits(need, row.position) ||
      !allowed(row.person_id, row.position)
    )
      continue;
    skip.add(row.person_id);
    out.push({
      personId: row.person_id,
      source: "server",
      position: row.position,
      clash: clash(row.person_id),
      off: false,
      ...availability(row.person_id),
    });
  }
  // A previously eligible player may now be suspended for this game. Keep
  // the ordinary sub list intact but withhold the opt-in signal and round.
  if (share) {
    const active = out.filter((candidate) => candidate.availableUntil);
    const suspended = suspendedAmong(
      sql,
      gameId,
      active.map((candidate) => candidate.personId),
    );
    for (const candidate of active)
      if (suspended.has(candidate.personId)) delete candidate.availableUntil;
  }
  // Rally reads all skater vacancies together. A Wing who also offered to
  // play Defense should be visible for either seat, once in the general list.
  if (share && need.includeOtherPositions && need.kind === "skater") {
    const visible = new Map(
      out.filter((c) => c.availableUntil).map((c) => [c.personId, c]),
    );
    for (const { person_id, position } of [...server, ...extra]) {
      const candidate = visible.get(person_id);
      if (
        !candidate ||
        candidate.position === position ||
        !fits(need, position) ||
        !allowed(person_id, position) ||
        candidate.alsoAt?.includes(position)
      )
        continue;
      candidate.alsoAt ??= [];
      candidate.alsoAt.push(position);
    }
  }
  const away = awayAt(sql, game.starts_at);
  return out.map((c) =>
    away.has(c.personId)
      ? { ...c, out: true as const, availableUntil: undefined }
      : c,
  );
}
