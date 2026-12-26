import { spellingsOf } from "../../people/facts";
import { isSnowflake } from "../../protocol";
import { lineupRows } from "../smartmatch/store";
import { type FilmKind, filmCounts, samePerson } from "./forget";
import { forgetOtherSide } from "./forgotten";
import { plainName } from "./plain-name";
import { ownColor } from "./record/grant";

/** What an operator reads to leave one person out of game film and lineups. No Discord ID, contact or film. */
type Sql = Pick<SqlStorage, "exec">;

export type LeftKind = "lineups" | FilmKind;
export type LeftCount = { kind: LeftKind; count: number };
export type FoundPerson = {
  id: string;
  name: string;
  number: string;
  teams: string[];
  account: boolean;
};
export type PersonLook = FoundPerson & {
  /** The names of the records joined into this one. */
  joined: string[];
  /** Already left out of film and lineups. */
  out: boolean;
  counts: LeftCount[];
};
/** What the operator saw and typed, compared before anything is cleared. */
export type Shown = { name: string; counts: LeftCount[] };

const FOUND = 10;
const UNNAMED = "Unnamed player";
const THEIRS = "IN (SELECT value FROM json_each(?1))";

const has = (sql: Sql, table: string) =>
  sql
    .exec("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?", table)
    .toArray().length > 0;

type Row = { id: string; name: string; number: string; into: string | null };
function people(sql: Sql) {
  const names = spellingsOf(sql);
  return new Map<string, Row>(
    sql
      .exec<Omit<Row, "name">>(
        'SELECT id,number,merged_into "into" FROM people',
      )
      .toArray()
      .map((row) => [
        row.id,
        { ...row, name: names.get(row.id)?.[0] ?? UNNAMED },
      ]),
  );
}

/** The record that stayed, however many joins led there. */
function stayed(all: Map<string, Row>, row: Row) {
  const seen = new Set([row.id]);
  let at = row;
  for (;;) {
    const next = at.into === null ? undefined : all.get(at.into);
    if (!next || seen.has(next.id)) return at;
    seen.add(next.id);
    at = next;
  }
}

function described(sql: Sql, row: Row): FoundPerson {
  const ids = JSON.stringify(samePerson(sql, row.id));
  const listed = has(sql, "team_players")
    ? `SELECT team_id FROM team_players WHERE person_id ${THEIRS} UNION `
    : "";
  return {
    id: row.id,
    name: row.name,
    number: row.number,
    teams: sql
      .exec<{ name: string }>(
        `SELECT name FROM teams WHERE id IN (${listed}SELECT team_id FROM people WHERE id ${THEIRS}) ORDER BY name`,
        ids,
      )
      .toArray()
      .map((team) => team.name),
    account:
      sql
        .exec(`SELECT 1 FROM profiles WHERE person_id ${THEIRS} LIMIT 1`, ids)
        .toArray().length > 0,
  };
}

/** A Discord ID finds its person; a name of two letters or more finds up to ten. */
export function findPeople(sql: Sql, word: string): FoundPerson[] {
  const all = people(sql);
  const typed = word.trim();
  if (isSnowflake(typed))
    return sql
      .exec<{ person_id: string }>(
        "SELECT person_id FROM profiles WHERE discord_id=?",
        typed,
      )
      .toArray()
      .flatMap(({ person_id }) => {
        const row = all.get(person_id);
        return row ? [described(sql, stayed(all, row))] : [];
      });
  const wanted = plainName(typed).toLowerCase();
  if ((wanted.match(/\p{L}/gu)?.length ?? 0) < 2) return [];
  const found = new Map<string, { row: Row; rank: number }>();
  for (const row of all.values()) {
    const name = plainName(row.name).toLowerCase();
    if (!name.includes(wanted)) continue;
    const root = stayed(all, row);
    const rank = name === wanted ? 0 : name.startsWith(wanted) ? 1 : 2;
    if (rank < (found.get(root.id)?.rank ?? 3))
      found.set(root.id, { row: root, rank });
  }
  return [...found.values()]
    .sort((a, b) => a.rank - b.rank || a.row.name.localeCompare(b.row.name))
    .slice(0, FOUND)
    .map(({ row }) => described(sql, row));
}

/** The person as they would be left out now, or nothing for an id this server does not hold. */
export function personLook(sql: Sql, personId: string): PersonLook | undefined {
  const all = people(sql);
  const row = all.get(personId);
  if (!row) return;
  const root = stayed(all, row);
  const ids = samePerson(sql, root.id);
  const json = JSON.stringify(ids);
  const lineups = lineupRows(sql, json);
  const person = described(sql, root);
  return {
    ...person,
    joined: ids
      .filter((id) => id !== root.id)
      .map((id) => all.get(id)?.name ?? UNNAMED),
    out:
      has(sql, "lineup_excluded") &&
      sql
        .exec<{ n: number }>(
          `SELECT count(*) n FROM lineup_excluded WHERE person_id ${THEIRS}`,
          json,
        )
        .one().n === ids.length,
    counts: [
      ...(lineups ? [{ kind: "lineups" as const, count: lineups }] : []),
      ...filmCounts(sql, root.id),
    ],
  };
}

/** A team's games against another team that have film, newest first. */
export type FilmedTeam = {
  id: string;
  name: string;
  games: { id: string; startsAt: number; opponent: string }[];
};

/** Against another team, and with a film of ours. */
const FILMED = `g.kind IN ('game','playoff') AND EXISTS (SELECT 1 FROM hone_jobs j WHERE j.team_id=g.team_id AND j.game_id=g.id)`;

export function filmedGames(sql: Sql): FilmedTeam[] {
  if (!has(sql, "hone_jobs")) return [];
  const teams = new Map<string, FilmedTeam>();
  for (const { teamId, team, ...game } of sql
    .exec<{
      teamId: string;
      team: string;
      id: string;
      startsAt: number;
      opponent: string;
    }>(
      `SELECT t.id teamId,t.name team,g.id,g.starts_at startsAt,g.opponent
        FROM games g JOIN teams t ON t.id=g.team_id WHERE ${FILMED} ORDER BY t.name,t.id,g.starts_at DESC`,
    )
    .toArray()) {
    const found = teams.get(teamId) ?? { id: teamId, name: team, games: [] };
    found.games.push(game);
    teams.set(teamId, found);
  }
  return [...teams.values()];
}

/**
 * Takes the number of somebody on the other team out of a team's film of one game. It needs a film of the game that knows
 * the color we wore: without one nothing is done. Nothing comes back for a game, team or number that is none.
 */
export function leaveOtherOut(
  sql: Sql,
  {
    teamId,
    gameId,
    number,
  }: { teamId: string; gameId: string; number: number },
  now: number,
): "done" | "color" | undefined {
  if (
    !has(sql, "hone_jobs") ||
    !Number.isInteger(number) ||
    number < 0 ||
    number > 99
  )
    return;
  const films = sql
    .exec<{ id: string }>(
      `SELECT j.id FROM games g JOIN hone_jobs j ON j.team_id=g.team_id AND j.game_id=g.id
        WHERE g.team_id=? AND g.id=? AND ${FILMED}`,
      teamId,
      gameId,
    )
    .toArray();
  const [film] = films;
  if (!film) return;
  // Each film decides for itself which color is ours; the step needs one that does.
  if (!films.some(({ id }) => ownColor(sql, id))) return "color";
  // Every film of the game is under the one name the mark gets.
  forgetOtherSide(
    sql,
    { team_id: teamId, film: `game-${film.id}`, number },
    now,
  );
  return "done";
}
