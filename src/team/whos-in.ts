import { numbersOf } from "../people/facts";
import { heldAnswersFor, isLate, leavesEarly, noReply } from "./availability";
import { gameDuties } from "./duties";
import { teamMembership } from "./league/matching";
import {
  type Position,
  skaterRanksByPerson,
  teamPlayerKinds,
} from "./positions";
import { isOnTeam } from "./ranks";
import { gameSettings } from "./settings";
import { usesPositions } from "./smartmatch/method";
import { benchCount, seatIn, suspendedAmong, waitingFor } from "./waitlist";

type Sql = Pick<SqlStorage, "exec">;

const NO_RANKS = { captainRoleId: "", alternateRoleId: "" };

export type Person = { name: string; number: string };
export const NAMED_PEOPLE = `SELECT people.id, people.number,
  COALESCE(NULLIF(people.name, ''), NULLIF(members.name, ''), 'Player') AS name
  FROM people LEFT JOIN profiles ON profiles.person_id = people.id
  LEFT JOIN members ON members.id = profiles.discord_id`;

export const playerName = (sql: Sql, id: string) =>
  sql.exec<Person>(`${NAMED_PEOPLE} WHERE people.id = ?`, id).toArray()[0]
    ?.name ?? "Player";

/** Everyone here, each with the number they wear on the team, when one is named. */
export function people(sql: Sql, teamId?: string): Map<string, Person> {
  const numbers = numbersOf(sql, undefined, teamId);
  return new Map(
    sql
      .exec<Person & { id: string }>(
        `${NAMED_PEOPLE} WHERE people.merged_into IS NULL`,
      )
      .toArray()
      .map(({ id, name }) => [id, { name, number: numbers.get(id) ?? "" }]),
  );
}

/** The people on a team through a role or the roster: the audience of No reply. */
export function teamMemberIds(sql: Sql, teamId: string): string[] {
  const roleIds = new Set(
    sql
      .exec<{ role_id: string }>(
        "SELECT role_id FROM team_roles WHERE team_id = ?",
        teamId,
      )
      .toArray()
      .map((row) => row.role_id),
  );
  const ids = new Set<string>();
  for (const row of sql
    .exec<{ person_id: string; roles: string }>(
      "SELECT person_id, roles FROM profiles",
    )
    .toArray())
    if ((JSON.parse(row.roles) as string[]).some((id) => roleIds.has(id)))
      ids.add(row.person_id);
  for (const row of sql
    .exec<{ person_id: string }>(
      `SELECT person_id FROM team_players WHERE team_id = ?
       UNION SELECT profiles.person_id FROM profiles
       JOIN player_league_links pl ON pl.person_id = profiles.person_id
       JOIN team_league_links l ON l.provider = pl.provider AND l.league_ref = pl.league_ref
       WHERE l.team_id = ?1 AND pl.conflict IS NULL AND l.conflict IS NULL`,
      teamId,
    )
    .toArray())
    if (isOnTeam(sql, NO_RANKS, row.person_id, teamId)) ids.add(row.person_id);
  return [...ids];
}

/** The group a row sits in, in the order the card shows them. "any" is a skater with no positions set. */
export type GroupKey =
  | "goalies"
  | Position
  | "any"
  | "waitlist"
  | "goalieWaitlist"
  | "maybe"
  | "none"
  | "out";
const ORDER: GroupKey[] = [
  "goalies",
  "C",
  "W",
  "D",
  "any",
  "waitlist",
  "goalieWaitlist",
  "maybe",
  "none",
  "out",
];

export type WhosInRow = {
  personId: string;
  /** The jersey number, "" when none. */
  numeral: string;
  name: string;
  /** First choice: G, C, W or D; S for a skater with none set. */
  position: string;
  sub: boolean;
  late: boolean;
  /** How late they said, when they did; shown wherever the row already says late. */
  lateMinutes?: number;
  leavesEarly: boolean;
  /** The game's date changed and this In has not been asked again; it still holds its seat or place. */
  reconfirm?: true;
  /** Every duty the row holds for this game, in duty order (keys, e.g. "pucks"); the card words them. */
  duties?: string[];
  /** One-based place on the waitlist of the row's seat, on a waitlist row: skaters and goalies each count from 1. */
  place?: number;
};

export type WhosIn = {
  header: {
    skaters: { in: number; max: number | null };
    goalies: number;
  };
  groups: { key: GroupKey; rows: WhosInRow[] }[];
  /** No goalie is in: the Maybe goalie, if there is one. */
  gap: { maybe: string | null; maybeName: string | null } | null;
  /** The duties someone holds, in the fixed duty order; empty while duties are off or none is held, and for a viewer who is not on the team. */
  duties: { duty: string; personId: string; name: string }[];
  /** The viewer is not on the team: counts only, no names. */
  viewerIsSub: boolean;
  skatersTogether?: boolean;
};

/**
 * Who is in a game: the one reading the card, the Player app and Game Day share. `viewerId` is the person looking,
 * or "" for a shared card; a viewer who is not on the team gets the counts and no groups.
 */
export function whoIsIn(
  sql: Sql,
  gameId: string,
  viewerId: string,
  visibility?: "counts",
): WhosIn {
  const game = sql
    .exec<{ id: string; team_id: string }>(
      "SELECT id, team_id FROM games WHERE id = ?",
      gameId,
    )
    .one();
  const bench = benchCount(sql, gameId);
  const header = {
    skaters: bench.skaters,
    goalies: bench.goalies.in,
  };
  // A live counts-only grant cannot be widened by cached Discord roles.
  const viewerIsSub =
    visibility === "counts" ||
    (viewerId !== "" &&
      !teamMembership(sql as SqlStorage, game.team_id).some(
        (m) => m.personId === viewerId && (m.discord || m.league || m.manual),
      ));
  const names = people(sql, game.team_id);
  const dutiesHeld = new Map<string, string[]>();
  for (const d of gameDuties(sql, gameId))
    if (d.personId)
      dutiesHeld.set(d.personId, [
        ...(dutiesHeld.get(d.personId) ?? []),
        d.duty,
      ]);
  // A reconfirming In still holds a seat or a place, so it stays in its group; any other reconfirming answer is No reply.
  const held = heldAnswersFor(sql, gameId).filter(
    (answer) => !answer.reconfirm || answer.status === "in",
  );
  // An In from a player suspended for the game is listed Out, with no mark, as the header counts it.
  const suspended = suspendedAmong(
    sql,
    gameId,
    held.filter((answer) => answer.status === "in").map((a) => a.person_id),
  );
  const answers = held.map((answer) =>
    suspended.has(answer.person_id)
      ? { ...answer, status: "out" as const }
      : answer,
  );
  const waiting = new Map(waitingFor(sql, gameId).map((w) => [w.personId, w]));
  const kinds = teamPlayerKinds(sql, game.team_id);
  const ranked = usesPositions(sql, game.team_id)
    ? skaterRanksByPerson(sql)
    : null;
  const row = (
    answer: (typeof answers)[number],
    position: string,
  ): WhosInRow => ({
    personId: answer.person_id,
    numeral: names.get(answer.person_id)?.number ?? "",
    name: names.get(answer.person_id)?.name ?? "Player",
    position,
    sub: answer.guest === 1,
    late: isLate(answer.timing),
    ...(isLate(answer.timing) && answer.running_late_minutes
      ? { lateMinutes: answer.running_late_minutes }
      : {}),
    leavesEarly: leavesEarly(answer.timing),
    ...(answer.reconfirm ? { reconfirm: true as const } : {}),
    ...(dutiesHeld.has(answer.person_id)
      ? { duties: dutiesHeld.get(answer.person_id) }
      : {}),
    ...(waiting.has(answer.person_id)
      ? { place: waiting.get(answer.person_id)?.place }
      : {}),
  });
  const first = (personId: string) =>
    kinds.get(personId) === "goalie"
      ? "G"
      : (ranked?.get(personId)?.[0] ?? "S");
  const byKey = new Map<GroupKey, WhosInRow[]>();
  const put = (key: GroupKey, value: WhosInRow) =>
    byKey.set(key, [...(byKey.get(key) ?? []), value]);
  let maybeGoalie: string | null = null;
  for (const answer of answers) {
    // An In sits by the seat it holds (a sub takes the kind of the ask they accepted), anyone else by their own kind.
    const seat =
      answer.status === "in"
        ? seatIn(sql, game, answer.person_id, answer.guest === 1)
        : null;
    const position = seat
      ? seat === "goalie"
        ? "G"
        : (ranked?.get(answer.person_id)?.[0] ?? "S")
      : first(answer.person_id);
    const shown = row(answer, position);
    if (answer.status === "in")
      put(
        answer.wait_seq !== null
          ? seat === "goalie"
            ? "goalieWaitlist"
            : "waitlist"
          : position === "G"
            ? "goalies"
            : position === "S"
              ? "any"
              : (position as Position),
        shown,
      );
    else if (answer.status === "maybe") {
      put("maybe", shown);
      if (position === "G") maybeGoalie ??= answer.person_id;
    } else put("out", shown);
  }
  const listed = new Set(answers.map((answer) => answer.person_id));
  for (const personId of noReply(
    sql,
    gameId,
    teamMemberIds(sql, game.team_id),
  ).filter((id) => !listed.has(id)))
    put("none", {
      personId,
      numeral: names.get(personId)?.number ?? "",
      name: names.get(personId)?.name ?? "Player",
      position: first(personId),
      sub: false,
      late: false,
      leavesEarly: false,
    });
  // A waitlist reads in place order.
  for (const key of ["waitlist", "goalieWaitlist"] as const)
    byKey.get(key)?.sort((a, b) => (a.place ?? 0) - (b.place ?? 0));
  const wanted = gameSettings(sql, game.team_id).goalies;
  return {
    header,
    groups: viewerIsSub
      ? []
      : ORDER.flatMap((key) => {
          const rows = byKey.get(key);
          return rows ? [{ key, rows }] : [];
        }),
    gap:
      wanted > 0 && header.goalies === 0
        ? {
            maybe: viewerIsSub ? null : maybeGoalie,
            maybeName:
              viewerIsSub || !maybeGoalie
                ? null
                : (names.get(maybeGoalie)?.name ?? "Player"),
          }
        : null,
    duties: viewerIsSub
      ? []
      : gameDuties(sql, gameId).flatMap((d) =>
          d.personId
            ? [
                {
                  duty: d.duty,
                  personId: d.personId,
                  name: names.get(d.personId)?.name ?? "Player",
                },
              ]
            : [],
        ),
    viewerIsSub,
    ...(!ranked ? { skatersTogether: true } : {}),
  };
}
