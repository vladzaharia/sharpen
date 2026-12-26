import { spellingsOf } from "../people/facts";
import { isSnowflake } from "../protocol";
import { samePerson } from "../team/coaching/forget";

type Sql = Pick<SqlStorage, "exec">;

/** Everything that says who somebody is in one server's store. Read it before the first row goes. */
export type Person = {
  /** Every record of theirs, joined ones too; none for a Discord ID without a record. */
  people: string[];
  /** Every Discord ID of theirs. */
  accounts: string[];
  /** Both, as the lists in `PLACES` ask for them. */
  ids: string[];
  /** Every spelling of their name: registered, on Discord and at the league. */
  names: string[];
  /** Their Discord user names. No table keeps one apart, so the caller gives them. */
  userNames: string[];
  phones: string[];
};

/** The tables this store has. One without the team part has fewer. */
export const tablesOf = (sql: Sql) =>
  new Set(
    sql
      .exec<{ name: string }>(
        "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'sqlite_*' ORDER BY name",
      )
      .toArray()
      .map((row) => row.name),
  );

/** Somebody by their record or by a Discord ID, or nothing when it is neither. */
export function personOf(
  sql: Sql,
  id: string,
  userNames: readonly string[] = [],
): Person | undefined {
  const tables = tablesOf(sql);
  const texts = (query: string, ids: readonly string[]) =>
    sql
      .exec<{ value: string }>(query, JSON.stringify(ids))
      .toArray()
      .map((row) => row.value);
  const [record] = texts(
    `SELECT id value FROM people WHERE id IN (SELECT value FROM json_each(?1))
     UNION SELECT p.id FROM people p JOIN profiles a ON a.person_id=p.id
     WHERE a.discord_id IN (SELECT value FROM json_each(?1))`,
    [id],
  );
  if (!record && !isSnowflake(id)) return;
  const people = record ? samePerson(sql, record) : [];
  const league = tables.has("league_players");
  const accounts = new Set([
    ...(isSnowflake(id) ? [id] : []),
    ...texts(
      "SELECT discord_id value FROM profiles WHERE person_id IN (SELECT value FROM json_each(?1))",
      people,
    ),
    // The account of a join that was undone is its own person's again.
    ...(tables.has("player_merges")
      ? texts(
          `SELECT discord_id value FROM player_merges WHERE undone_at IS NULL AND discord_id<>''
           AND (from_person IN (SELECT value FROM json_each(?1)) OR to_person IN (SELECT value FROM json_each(?1)))`,
          people,
        )
      : []),
  ]);
  return {
    people,
    accounts: [...accounts],
    ids: [...people, ...accounts],
    names: [
      ...new Set(
        [
          ...[
            ...spellingsOf(sql, people, {
              teamOn: league,
            }).values(),
          ].flat(),
          ...texts(
            "SELECT name value FROM members WHERE id IN (SELECT value FROM json_each(?1))",
            [...accounts],
          ),
          // Also of a link that is disputed, which `spellingsOf` leaves out.
          ...(league
            ? texts(
                `SELECT p.name value FROM player_league_links k JOIN league_players p
               ON p.provider=k.provider AND p.league_ref=k.league_ref AND p.player_ref=k.player_ref
               WHERE k.person_id IN (SELECT value FROM json_each(?1))`,
                people,
              )
            : []),
        ].map((name) => name.trim()),
      ),
    ].filter(Boolean),
    userNames: [...new Set(userNames.map((name) => name.trim()))].filter(
      Boolean,
    ),
    phones: tables.has("person_phones")
      ? texts(
          "SELECT phone value FROM person_phones WHERE person_id IN (SELECT value FROM json_each(?1))",
          people,
        )
      : [],
  };
}
