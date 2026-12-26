import { isSnowflake } from "../protocol";
import { filmCounts } from "../team/coaching/forget";
import {
  type FoundPerson,
  findPeople,
  personLook,
} from "../team/coaching/leave-out";
import { effectiveRank, type RankRoles } from "../team/ranks";
import { type Person, personOf, tablesOf } from "./ids";
import { KINDS, type Kind, PLACES, type Role, rolesOf } from "./places";
import { ownWords, proofOf, searchStore, type Text } from "./proof";

type Store = Pick<DurableObjectStorage, "sql" | "kv">;
type Sql = DurableObjectStorage["sql"];

export type KindCount = { kind: Kind; count: number };
/** What an operator reads before anybody is removed. A badge is there only when it is true. */
export type Look = Omit<FoundPerson, "account"> & {
  /** The names of the records joined into this one. */
  joined: string[];
  captain: boolean;
  alternate: boolean;
  /** When the next game starts in which they are the goalie. */
  goalieAt: number | null;
  openSharpening: boolean;
  /** By a role; somebody with Discord's own permission is not known here. */
  administrator: boolean;
  /** Linked to a player of a league, whose site names them whatever is removed here. */
  league: boolean;
  film: boolean;
  /** Rows that go or lose them, each once. */
  counts: KindCount[];
  /** What others wrote with the name in it. */
  texts: Text[];
};

const UNNAMED = "Unnamed player";
const THEIRS = "IN (SELECT value FROM json_each(?1))";
const COUNTED: readonly Role[] = ["theirs", "naming", "empty"];

const any = (sql: Sql, query: string, ids: unknown) =>
  sql.exec(`${query} LIMIT 1`, JSON.stringify(ids)).toArray().length > 0;

/** Somebody known only by a Discord ID: a member who never signed up, or rows that outlived their record. */
const unrecorded = (person: Person): FoundPerson => ({
  id: person.accounts[0] ?? "",
  name: person.names[0] ?? UNNAMED,
  number: "",
  teams: [],
  account: true,
});

/** People by name, or one by a Discord ID, also when it has rows and no record. */
export function findAnyone(store: Store, word: string): FoundPerson[] {
  const found = findPeople(store.sql, word);
  const typed = word.trim();
  if (found.length || !isSnowflake(typed)) return found;
  const person = personOf(store.sql, typed);
  if (!person) return [];
  const search = searchStore(store, person);
  for (const table of tablesOf(store.sql))
    for (const { hits } of search.rows(table))
      if (hits.some((hit) => hit.what === "id")) return [unrecorded(person)];
  for (const { inKey, inValue } of search.keys())
    if (inKey.includes("id") || inValue.includes("id"))
      return [unrecorded(person)];
  return [];
}

/** Everything about one person as it is now. Changes nothing. */
export function lookAt(
  store: Store,
  id: string,
  {
    now,
    roles,
    userNames,
  }: {
    now: number;
    roles: RankRoles & { administratorRoleIds: readonly string[] };
    userNames?: readonly string[];
  },
): Look | undefined {
  const { sql } = store;
  const person = personOf(sql, id, userNames);
  if (!person) return;
  const tables = tablesOf(sql);
  const record = person.people[0]
    ? personLook(sql, person.people[0])
    : undefined;
  const { id: shown, name, number, teams } = record ?? unrecorded(person);

  const search = searchStore(store, person);
  const counts = new Map<Kind, number>();
  const add = (kind: Kind, count: number) =>
    counts.set(kind, (counts.get(kind) ?? 0) + count);
  for (const table of tables) {
    const place = PLACES[table];
    // Film is counted below, with the clips that only they kept.
    if (!place || place.kind === "film") continue;
    const role = new Map(rolesOf(place));
    for (const { hits, values } of search.rows(table)) {
      const whose = search.whose(ownWords(values, role));
      if (
        hits.some(({ column, what }) => {
          const own = role.get(column) ?? "plain";
          return (
            COUNTED.includes(own) &&
            search.judge(what, values[column], { whose, role: own }) ===
              "theirs"
          );
        })
      )
        add(place.kind, 1);
    }
  }
  if (record)
    // The rest of its history is in the tables counted above.
    for (const { kind, count } of filmCounts(sql, record.id))
      if (kind !== "history") add("film", count);

  const ranks =
    record && tables.has("team_rank_overrides")
      ? sql
          .exec<{ id: string }>(
            "SELECT id FROM teams WHERE archived_at IS NULL",
          )
          .toArray()
          .map((team) => effectiveRank(sql, roles, record.id, team.id))
      : [];
  return {
    id: shown,
    name,
    number,
    teams,
    joined: record?.joined ?? [],
    captain: ranks.includes("captain"),
    alternate: ranks.includes("alternate"),
    goalieAt: tables.has("roster_slots")
      ? sql
          .exec<{ at: number | null }>(
            `SELECT min(g.starts_at) at FROM roster_slots s JOIN games g ON g.id=s.game_id
             WHERE s.position='G' AND s.person_id ${THEIRS} AND g.starts_at>?2 AND g.status='scheduled'`,
            JSON.stringify(person.people),
            now,
          )
          .one().at
      : null,
    openSharpening: openSharpening(sql, person, now),
    administrator: any(
      sql,
      `SELECT 1 FROM profiles, json_each(profiles.roles) r
       WHERE r.value IN (SELECT value FROM json_each(?1,'$.roles'))
       AND discord_id IN (SELECT value FROM json_each(?1,'$.accounts'))`,
      { roles: roles.administratorRoleIds, accounts: person.accounts },
    ),
    league:
      tables.has("player_league_links") &&
      any(
        sql,
        `SELECT 1 FROM player_league_links WHERE person_id ${THEIRS}`,
        person.people,
      ),
    film: (counts.get("film") ?? 0) > 0,
    counts: KINDS.flatMap((kind) => {
      const count = counts.get(kind);
      return count ? [{ kind, count }] : [];
    }),
    texts: proofOf(store, person, { search }).texts,
  };
}

/** A session of theirs that is still to come, or one with a pair not settled yet. */
const openSharpening = (sql: Sql, { accounts }: Person, now: number) =>
  sql
    .exec(
      `SELECT 1 FROM sessions s WHERE json_extract(s.config,'$.creatorId') ${THEIRS}
       AND COALESCE(json_extract(s.config,'$.cancelled'),0)=0 AND (json_extract(s.config,'$.startsAt')>?2
         OR EXISTS (SELECT 1 FROM reservations r WHERE r.session_id=s.id AND r.completed_at IS NULL)
         OR EXISTS (SELECT 1 FROM walkins w WHERE w.session_id=s.id AND w.completed_at IS NULL)) LIMIT 1`,
      JSON.stringify(accounts),
      now,
    )
    .toArray().length > 0;
