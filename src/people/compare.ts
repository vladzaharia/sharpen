/**
 * The old readers of who is on a team against the new ones, for the operator, until the old ones go.
 * It gives person ids and counts, never a name.
 */
import { registrationTeams } from "../player/registration";
import { nameScore, teamMembership } from "../team/league/matching";
import { isOnTeam } from "../team/ranks";
import { teamMemberIds } from "../team/whos-in";
import {
  canAnswer,
  numbersOf,
  placesOf,
  placesOn,
  sameNumber,
  spellingsOf,
} from "./facts";

type Sql = SqlStorage;

/** From this similarity on, two names may be one person's: the same, a nickname, or an initial or short form. */
const NEAR = 0.7;
const NO_RANKS = { captainRoleId: "", alternateRoleId: "" };

export type Difference = {
  teamId: string;
  personId: string;
  reader: "membership" | "noReply" | "registration" | "rank";
  before: boolean;
  after: boolean;
};

export function compareMembership(sql: Sql) {
  const teams = sql
    .exec<{ id: string }>("SELECT id FROM teams ORDER BY id")
    .toArray()
    .map((row) => row.id);
  const roles = new Map<string, string[]>();
  for (const row of sql
    .exec<{ person_id: string; roles: string }>(
      "SELECT person_id, roles FROM profiles",
    )
    .toArray())
    roles.set(row.person_id, [
      ...(roles.get(row.person_id) ?? []),
      ...(JSON.parse(row.roles) as string[]),
    ]);
  const everybody = sql
    .exec<{ id: string }>("SELECT id FROM people")
    .toArray()
    .map((row) => row.id);
  const registration = new Map(
    everybody.map((id) => [
      id,
      new Set(
        registrationTeams(sql, id, roles.get(id) ?? []).map((team) => team.id),
      ),
    ]),
  );
  const places = placesOf(sql, everybody);
  const differences: Difference[] = [];
  for (const teamId of teams) {
    const old = {
      membership: new Set(
        teamMembership(sql, teamId).map((row) => row.personId),
      ),
      noReply: new Set(teamMemberIds(sql, teamId)),
      registration: new Set(
        everybody.filter((id) => registration.get(id)?.has(teamId)),
      ),
    };
    const on = new Set(placesOn(sql, teamId).map((place) => place.personId));
    const answers = new Set(canAnswer(sql, teamId));
    const candidates = new Set([
      ...old.membership,
      ...old.noReply,
      ...old.registration,
      ...on,
    ]);
    for (const personId of candidates) {
      const now = places.get(personId)?.some((p) => p.teamId === teamId);
      const pairs: [Difference["reader"], boolean, boolean][] = [
        ["membership", old.membership.has(personId), on.has(personId)],
        ["noReply", old.noReply.has(personId), answers.has(personId)],
        ["registration", old.registration.has(personId), !!now],
        ["rank", isOnTeam(sql, NO_RANKS, personId, teamId), !!now],
      ];
      for (const [reader, before, after] of pairs)
        if (before !== after)
          differences.push({ teamId, personId, reader, before, after });
    }
  }
  return { differences, doubles: doubles(sql, teams) };
}

/** Pairs that may be one person: a near name, or the same number on one team. Nobody is joined. */
function doubles(sql: Sql, teams: string[]) {
  const live = sql
    .exec<{ id: string }>(
      "SELECT id FROM people WHERE merged_into IS NULL ORDER BY id",
    )
    .toArray()
    .map((row) => row.id);
  const ids = (query: string) =>
    new Set(
      sql
        .exec<{ person_id: string }>(query)
        .toArray()
        .map((row) => row.person_id),
    );
  const accounts = ids("SELECT person_id FROM profiles");
  const players = ids(
    "SELECT person_id FROM player_league_links WHERE conflict IS NULL",
  );
  const names = spellingsOf(sql, live);
  const worn = teams.map((teamId) => ({
    on: new Set(placesOn(sql, teamId).map((place) => place.personId)),
    numbers: numbersOf(sql, live, teamId),
  }));
  const found = { likely: 0, twoAccounts: 0, twoLeaguePlayers: 0 };
  for (const [index, a] of live.entries())
    for (const b of live.slice(index + 1)) {
      const near = (names.get(a) ?? []).some((x) =>
        (names.get(b) ?? []).some((y) => nameScore(x, y) >= NEAR),
      );
      const numbered = worn.some(
        ({ on, numbers }) =>
          on.has(a) &&
          on.has(b) &&
          sameNumber(numbers.get(a) ?? "", numbers.get(b) ?? ""),
      );
      if (!near && !numbered) continue;
      found.likely++;
      if (accounts.has(a) && accounts.has(b)) found.twoAccounts++;
      if (players.has(a) && players.has(b)) found.twoLeaguePlayers++;
    }
  return found;
}
