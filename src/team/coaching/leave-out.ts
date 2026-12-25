import { isSnowflake } from "../../protocol";
import { lineupRows } from "../smartmatch/store";
import { type FilmKind, filmCounts, samePerson } from "./forget";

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

/** A name as it is typed back: without marks nobody can type, and without doubled spaces. */
export const plainName = (name: string) =>
  name
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/\s+/g, " ")
    .trim();

const has = (sql: Sql, table: string) =>
  sql
    .exec("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?", table)
    .toArray().length > 0;

type Row = { id: string; name: string; number: string; into: string | null };
const people = (sql: Sql) =>
  new Map(
    sql
      .exec<Row>('SELECT id,name,number,merged_into "into" FROM people')
      .toArray()
      .map((row) => [row.id, row]),
  );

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
    name: row.name.trim() || UNNAMED,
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
      .map((id) => all.get(id)?.name.trim() || UNNAMED),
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
