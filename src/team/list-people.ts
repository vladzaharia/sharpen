import { placesOf } from "../people/facts";
import { seasonRecord } from "./gameday-home";
import { type Rank, type RankRoles, rankInForce, WAITING } from "./ranks";
import { currentSeason, personLines } from "./stats";

type Sql = Pick<SqlStorage, "exec">;

export type Letter = "C" | "A";
export type PersonFacts = {
  /** Captain or Alternate, by team. */
  letters: Record<string, Letter>;
  /** Letters that need an account or a manager's confirmation; they give nothing yet. */
  waiting?: Record<string, Letter>;
  /** The next game of their teams, and what they said; `asked` is false while nobody has been. */
  next: {
    startsAt: number;
    opponent: string;
    answer: "in" | "out" | "maybe" | null;
    asked: boolean;
  } | null;
  /** This season's lines; null while their teams have none. */
  stats: { games: number; goals: number; assists: number } | null;
};

type Row = { personId: string | null; teams: string[] };

/**
 * What the player and team lists show beside each person, for the teams the row already names,
 * so a Captain reads their own teams only. One read each, however many players.
 */
export function personFacts<T extends Row>(
  sql: Sql,
  settings: RankRoles,
  now: number,
  rows: T[],
): (T & PersonFacts)[] {
  const teamIds = [...new Set(rows.flatMap((row) => row.teams))];
  const ids = JSON.stringify(teamIds);
  const stored = sql
    .exec<{ team_id: string; person_id: string; rank: Rank; set_by: string }>(
      "SELECT team_id, person_id, rank, set_by FROM team_rank_overrides WHERE team_id IN (SELECT value FROM json_each(?))",
      ids,
    )
    .toArray();
  const byKey = (waits: boolean) =>
    new Map(
      stored
        .filter((row) => row.set_by.startsWith(WAITING) === waits)
        .map((row) => [`${row.team_id}:${row.person_id}`, row.rank]),
    );
  const set = byKey(false);
  const asked = byKey(true);
  const teamRoles = new Map<string, string[]>();
  for (const row of sql
    .exec<{ team_id: string; role_id: string }>(
      "SELECT team_id, role_id FROM team_roles WHERE team_id IN (SELECT value FROM json_each(?))",
      ids,
    )
    .toArray())
    teamRoles.set(row.team_id, [
      ...(teamRoles.get(row.team_id) ?? []),
      row.role_id,
    ]);
  const held = new Map(
    sql
      .exec<{ person_id: string; roles: string }>(
        "SELECT person_id, roles FROM profiles",
      )
      .toArray()
      .map((row) => [row.person_id, JSON.parse(row.roles) as string[]]),
  );
  const byRole = (personId: string, teamId: string) =>
    !!teamRoles.get(teamId)?.some((id) => held.get(personId)?.includes(id));
  // A role is a place on the team already; only a letter set by hand without one has to ask.
  const unsure = rows.flatMap((row) =>
    row.personId &&
    row.teams.some(
      (teamId) =>
        set.has(`${teamId}:${row.personId}`) &&
        !byRole(row.personId as string, teamId),
    )
      ? [row.personId]
      : [],
  );
  const places = unsure.length ? placesOf(sql, unsure) : undefined;
  const letter = (personId: string, teamId: string): Letter | null => {
    const role = byRole(personId, teamId);
    const rank = rankInForce(
      settings,
      set.get(`${teamId}:${personId}`) ?? null,
      held.get(personId),
      role,
      role || !!places?.get(personId)?.some((place) => place.teamId === teamId),
    ).effective;
    return rank === "captain" ? "C" : rank === "alternate" ? "A" : null;
  };
  const next = sql
    .exec<{
      id: string;
      team_id: string;
      starts_at: number;
      opponent: string;
      card: number;
    }>(
      `SELECT id, team_id, MIN(starts_at) AS starts_at, opponent,
         EXISTS (SELECT 1 FROM posts WHERE posts.id = 'game:' || games.id || ':card' AND message_id IS NOT NULL) AS card
       FROM games WHERE archived_at IS NULL AND status = 'scheduled' AND starts_at >= ? AND team_id IN (SELECT value FROM json_each(?))
       GROUP BY team_id`,
      now,
      ids,
    )
    .toArray();
  const answers = new Map<string, "in" | "out" | "maybe">();
  const answered = new Set<string>();
  for (const row of sql
    .exec<{
      game_id: string;
      person_id: string;
      status: "in" | "out" | "maybe";
    }>(
      "SELECT game_id, person_id, status FROM availability WHERE reconfirm = 0 AND game_id IN (SELECT value FROM json_each(?))",
      JSON.stringify(next.map((game) => game.id)),
    )
    .toArray()) {
    answers.set(`${row.game_id}:${row.person_id}`, row.status);
    answered.add(row.game_id);
  }
  const lines = personLines(
    sql,
    teamIds.map((id) => [id, currentSeason(sql, id)]),
  );
  const played = new Set(lines.map((line) => line.team_id));
  const totals = new Map(
    lines.map((line) => [`${line.team_id}:${line.person_id}`, line]),
  );
  return rows.map((row) => {
    const person = row.personId;
    const letters: Record<string, Letter> = {};
    const waiting: Record<string, Letter> = {};
    for (const teamId of row.teams) {
      const found = person && letter(person, teamId);
      if (found) letters[teamId] = found;
      const key = `${teamId}:${person}`;
      // Without an account every letter waits, however it was stored.
      const rank =
        asked.get(key) ??
        (person && !held.has(person) ? set.get(key) : undefined);
      if (rank === "captain") waiting[teamId] = "C";
      if (rank === "alternate") waiting[teamId] = "A";
    }
    const game = next
      .filter((item) => row.teams.includes(item.team_id))
      .sort((a, b) => a.starts_at - b.starts_at)[0];
    const stats = row.teams.some((id) => played.has(id))
      ? row.teams.reduce(
          (sum, id) => {
            const line = totals.get(`${id}:${person}`);
            return {
              games: sum.games + (line?.games ?? 0),
              goals: sum.goals + (line?.goals ?? 0),
              assists: sum.assists + (line?.assists ?? 0),
            };
          },
          { games: 0, goals: 0, assists: 0 },
        )
      : null;
    return {
      ...row,
      letters,
      ...(Object.keys(waiting).length && { waiting }),
      next:
        game && person
          ? {
              startsAt: game.starts_at,
              opponent: game.opponent,
              answer: answers.get(`${game.id}:${person}`) ?? null,
              asked: Boolean(game.card) || answered.has(game.id),
            }
          : null,
      stats: person ? stats : null,
    };
  });
}

/**
 * What the team list adds for a manager: each team's record this season and, for an
 * administrator, whether Hone+ is on for the teams that have it. Anyone else gets nothing.
 */
export function teamFacts(
  sql: Sql,
  access: { manager: boolean; administrator: boolean },
  teamIds: string[],
): {
  records: Record<string, string>;
  honePlus: Record<string, boolean>;
  /** Every game of each team: what deleting the team takes with it. */
  games: Record<string, number>;
} {
  if (!access.manager) return { records: {}, honePlus: {}, games: {} };
  const records = Object.fromEntries(
    teamIds.flatMap((id) => {
      const record = seasonRecord(sql, id);
      return record ? [[id, record]] : [];
    }),
  );
  const honePlus = access.administrator
    ? Object.fromEntries(
        sql
          .exec<{ team_id: string; plus_enabled: number }>(
            "SELECT team_id, plus_enabled FROM team_hone WHERE plus_granted = 1",
          )
          .toArray()
          .map((row) => [row.team_id, Boolean(row.plus_enabled)]),
      )
    : {};
  const games = Object.fromEntries(
    sql
      .exec<{ team_id: string; n: number }>(
        "SELECT team_id, COUNT(*) AS n FROM games GROUP BY team_id",
      )
      .toArray()
      .map((row) => [row.team_id, row.n]),
  );
  return { records, honePlus, games };
}
