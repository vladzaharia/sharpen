import { suspendedAmong } from "./eligibility";
import { slotKind } from "./lineup-slots";
import { people } from "./whos-in";

type Sql = Pick<SqlStorage, "exec">;

/** What a list of games says about who is coming; `skaters` is null for a game nobody has been asked about. */
export type ListSeats = { skaters: number | null; goalies: string[] };

/** Somebody has been asked, and nobody is in goal. */
export const lacksGoalie = (seats: ListSeats | undefined) =>
  Boolean(seats && seats.skaters !== null && !seats.goalies.length);

/**
 * For many games at once: the skaters seated and the goalies, by name and number. One read each
 * for the lineups, answers, sub seats, player kinds and cards, however many games. A lineup
 * that stands names the goalies; without one they are the seated players in goal.
 */
export function listSeats(
  sql: Sql,
  games: { id: string; team_id: string }[],
): Map<string, ListSeats> {
  if (!games.length) return new Map();
  // JSON rather than one marker each: a Durable Object query takes at most 100 parameters.
  const ids = JSON.stringify(games.map((game) => game.id));
  const teamIds = JSON.stringify([...new Set(games.map((g) => g.team_id))]);
  const rows = <T extends Record<string, SqlStorageValue>>(
    query: string,
    param: string,
  ) => sql.exec<T>(query, param).toArray();
  const lineups = new Map<string, string[]>();
  for (const row of rows<{
    game_id: string;
    slot: string | null;
    person_id: string | null;
  }>(
    "SELECT r.game_id, s.slot, s.person_id FROM rosters r LEFT JOIN roster_slots s ON s.game_id = r.game_id WHERE r.paused = 0 AND r.game_id IN (SELECT value FROM json_each(?))",
    ids,
  )) {
    const goalies = lineups.get(row.game_id) ?? [];
    if (row.slot && row.person_id && slotKind(row.slot) === "goal")
      goalies.push(row.person_id);
    lineups.set(row.game_id, goalies);
  }
  const answered = new Set<string>();
  const seats = new Map<string, { person: string; guest: boolean }[]>();
  for (const row of rows<{
    game_id: string;
    person_id: string;
    status: string;
    wait_seq: number | null;
    guest: number;
  }>(
    "SELECT game_id, person_id, status, wait_seq, guest FROM availability WHERE reconfirm = 0 AND game_id IN (SELECT value FROM json_each(?)) ORDER BY first_set_at, person_id",
    ids,
  )) {
    answered.add(row.game_id);
    if (row.status !== "in" || row.wait_seq !== null) continue;
    const list = seats.get(row.game_id) ?? [];
    list.push({ person: row.person_id, guest: Boolean(row.guest) });
    seats.set(row.game_id, list);
  }
  const spots = new Map(
    rows<{ game_id: string; person_id: string; kind: string }>(
      "SELECT a.game_id, p.person_id, a.kind FROM sub_asks a JOIN sub_ask_people p ON p.ask_id = a.id WHERE p.state = 'accepted' AND a.game_id IN (SELECT value FROM json_each(?)) ORDER BY a.started_at, a.id",
      ids,
    ).map((row) => [`${row.game_id}:${row.person_id}`, row.kind]),
  );
  const kinds = new Map(
    rows<{ person_id: string; team_id: string; kind: string }>(
      "SELECT person_id, team_id, kind FROM player_kinds WHERE team_id = '' OR team_id IN (SELECT value FROM json_each(?))",
      teamIds,
    ).map((row) => [`${row.team_id}:${row.person_id}`, row.kind]),
  );
  const cards = new Set(
    rows<{ id: string }>(
      "SELECT substr(id, 6, 36) AS id FROM posts WHERE message_id IS NOT NULL AND id IN (SELECT 'game:' || value || ':card' FROM json_each(?))",
      ids,
    ).map((row) => row.id),
  );
  // Only a team with a suspension running needs its games read one at a time.
  const owing = new Set(
    rows<{ team_id: string }>(
      "SELECT DISTINCT team_id FROM suspensions WHERE state = 'active' AND team_id IN (SELECT value FROM json_each(?))",
      teamIds,
    ).map((row) => row.team_id),
  );
  const named = new Map(
    [...new Set(games.map((g) => g.team_id))].map((id) => [
      id,
      people(sql, id),
    ]),
  );
  const name = (teamId: string, id: string) => {
    const person = named.get(teamId)?.get(id);
    return [person?.name ?? "Player", person?.number ?? ""]
      .filter(Boolean)
      .join(" ");
  };
  return new Map(
    games.map(({ id, team_id }) => {
      const given = seats.get(id) ?? [];
      const out = owing.has(team_id)
        ? suspendedAmong(
            sql,
            id,
            given.map((seat) => seat.person),
          )
        : new Set<string>();
      const playing = given.filter((seat) => !out.has(seat.person));
      const inGoal = ({ person, guest }: (typeof given)[number]) =>
        ((guest ? spots.get(`${id}:${person}`) : undefined) ??
          kinds.get(`${team_id}:${person}`) ??
          kinds.get(`:${person}`)) === "goalie";
      const goalies =
        lineups.get(id) ?? playing.filter(inGoal).map((seat) => seat.person);
      const asked = answered.has(id) || cards.has(id) || lineups.has(id);
      return [
        id,
        {
          skaters: asked
            ? playing.filter((seat) => !inGoal(seat)).length
            : null,
          goalies: goalies.map((id) => name(team_id, id)),
        },
      ];
    }),
  );
}
