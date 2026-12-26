import { clock } from "../core/game-clock";
import type { Core } from "../core/module";
import { requestOfferSweep } from "../core/offers";
import { InputError } from "../errors";
import { isKeptAway } from "../people/removed";
import { isSnowflake } from "../protocol";
import { sessionStatus } from "../session-state";
import { afterAnswer } from "../team/answer-effects";
import { notedClaims } from "../team/ask-claims";
import { forgetHandoversOf } from "../team/captain/handover";
import { forgetPersonQuestions } from "../team/captain/question-store";
import { forgetFilm } from "../team/coaching/forget";
import { plainName } from "../team/coaching/plain-name";
import { hideLeaguePlayer } from "../team/league/hidden";
import { forgetKeptFor } from "../team/nudges";
import { quietTimes } from "../team/posts";
import type { RankRoles } from "../team/ranks";
import { inNestedTransaction } from "../team/roster";
import { markPersonDirty } from "../team/smartmatch/store";
import { advanceAsks, replyAsk } from "../team/sub-asks";
import { bumpSubLists } from "../team/subs";
import { type Person, personOf, tablesOf } from "./ids";
import { type KindCount, lookAt } from "./look";
import {
  columnsWith,
  KEYS,
  type Kind,
  PLACES,
  type Place,
  rolesOf,
} from "./places";
import {
  jsonIn,
  type Named,
  ownWords,
  proofOf,
  roleIn,
  type StoreSearch,
  searchStore,
  type Text,
  type Where,
} from "./proof";

type Sql = DurableObjectStorage["sql"];

/** What the operator read and typed before the press. */
export type Shown = { name: string; counts: KindCount[]; film?: boolean };
export type Removal =
  /** The typed name is another, the numbers moved, or their film was not ticked. */
  | { refused: "name" | "changed" | "film" }
  | {
      removed: true;
      /** The row in `person_removals` that keeps their ids until the outside steps are done. */
      id: string;
      records: number;
      texts: Text[];
    };

const THEIRS = "IN (SELECT value FROM json_each(?1))";
/** Lists and settings: whoever is in one leaves it. Everywhere else the fixed word takes their place. */
const LISTS = new Set([
  "rosters.needs_review",
  "rosters.published_slots",
  "rosters.published_issues",
  "sessions.config",
  "session_series.template",
]);
/** Values that have to stay apart from each other. */
const DISTINCT = new Set([
  "usage_log.id",
  "ring_adjustments.id",
  "events.session_id",
  "league_review.subject",
]);
const LAST = ["profiles", "people"];

/** The rows that point at a row that is not there. */
const brokenLinks = (sql: Sql) =>
  sql
    .exec<{ table: string }>("PRAGMA foreign_key_check")
    .toArray()
    .map((row) => ({ table: row.table, link: JSON.stringify(row) }));

/** Why this person cannot go now. Nothing is written. */
function refuse(
  sql: Sql,
  tables: Set<string>,
  person: Person,
  search: StoreSearch,
  now: number,
  /** A sharpening that waits is sent before the change, so a look does not count it. */
  saved = true,
) {
  if (tables.has("roster_slots")) {
    const on = sql
      .exec<{ ends_at: number; time_zone: string }>(
        `SELECT ends_at,time_zone FROM games g
         WHERE status='scheduled' AND archived_at IS NULL AND starts_at<=?2 AND ends_at>?2 AND (
           EXISTS (SELECT 1 FROM availability a WHERE a.game_id=g.id AND a.status='in' AND a.person_id ${THEIRS})
           OR EXISTS (SELECT 1 FROM roster_slots s WHERE s.game_id=g.id AND s.person_id ${THEIRS}))
         ORDER BY ends_at DESC LIMIT 1`,
        JSON.stringify(person.people),
        now,
      )
      .toArray()[0];
    if (on)
      throw new InputError(
        `Their game is on. Try again after ${clock(on.ends_at, on.time_zone)}.`,
      );
  }
  for (const { config } of sql.exec<{ config: string }>(
    `SELECT config FROM sessions WHERE id IN (
       SELECT session_id FROM reservations WHERE completed_at IS NULL AND outcome IS NULL AND user_id ${THEIRS}
       UNION SELECT session_id FROM walkins WHERE completed_at IS NULL AND outcome IS NULL AND user_id ${THEIRS})`,
    JSON.stringify(person.accounts),
  ))
    if (sessionStatus(JSON.parse(config), now) === "complete")
      throw new InputError(
        "Their skates are with the sharpener. Finish or cancel that pair first.",
      );
  if (saved && tables.has("equipment_jobs"))
    for (const { hits } of search.rows("equipment_jobs"))
      if (hits.some((hit) => hit.what === "id"))
        throw new InputError(
          "A sharpening is still being saved. Try again in a minute.",
        );
  if (
    tables.has("credit_entries") &&
    sql
      .exec(
        `SELECT 1 FROM credit_entries WHERE state='reserved' AND account ${THEIRS} LIMIT 1`,
        JSON.stringify(person.ids),
      )
      .toArray().length
  )
    throw new InputError(
      "An analysis they ordered is still running. Try again when it is done.",
    );
}

/** Out of every game to come, by the rules of any other Out: whoever waits moves up and the next sub is asked. */
function giveUp(core: Core, people: string, now: number) {
  const { sql } = core.storage;
  const quiet = quietTimes(core);
  const step = (run: () => void) => {
    try {
      inNestedTransaction(sql, run);
    } catch (error) {
      // Their rows go all the same; a place that could not be settled is left for the sweep.
      console.error(
        JSON.stringify({
          event: "person_removal_place_failed",
          error: error instanceof Error ? error.name : "unknown",
        }),
      );
    }
  };
  const coming = "g.status='scheduled' AND g.archived_at IS NULL";
  if (quiet)
    for (const ask of sql
      .exec<{ ask_id: string; person_id: string }>(
        `SELECT p.ask_id,p.person_id FROM sub_ask_people p JOIN sub_asks a ON a.id=p.ask_id
         JOIN games g ON g.id=a.game_id
         WHERE p.state IN ('asked','accepted') AND p.person_id ${THEIRS} AND g.starts_at>?2 AND ${coming}`,
        people,
        now,
      )
      .toArray())
      step(() => {
        replyAsk(sql, ask.ask_id, ask.person_id, "decline", now, quiet);
      });
  for (const { id, person_id } of sql
    .exec<{ id: string; person_id: string }>(
      `SELECT g.id,x.person_id FROM games g JOIN (
         SELECT game_id,person_id FROM availability UNION SELECT game_id,person_id FROM roster_slots
         UNION SELECT game_id,person_id FROM game_duties) x ON x.game_id=g.id
       WHERE x.person_id ${THEIRS} AND g.starts_at>?2 AND ${coming} ORDER BY g.starts_at`,
      people,
      now,
    )
    .toArray())
    step(() => {
      sql.exec(
        "UPDATE availability SET status='out' WHERE game_id=? AND person_id=?",
        id,
        person_id,
      );
      afterAnswer(sql, { id }, person_id, now, false);
    });
  sql.exec(`DELETE FROM sub_ask_people WHERE person_id ${THEIRS}`, people);
  if (quiet) step(() => advanceAsks(sql, now, quiet));
}

/** A value without them. With `drop`, an entry of a list that names them goes as a whole. */
function cleaned(
  search: StoreSearch,
  value: unknown,
  where: Where,
  drop: boolean,
): unknown {
  const names = (one: unknown, at: Where) =>
    typeof one === "string" &&
    search.says(one).some((what) => search.decide(what, one, at) === "theirs");
  /** An entry of a list: the word itself, or an object with them in one of its fields. What is around it does not count. */
  const about = (one: unknown) => {
    const at = { ...where, whose: "unknown" as const };
    if (!one || typeof one !== "object" || Array.isArray(one))
      return names(one, at);
    const own = search.within(one, at);
    return Object.entries(one).some(([field, text]) =>
      names(text, { ...own, field }),
    );
  };
  const inside = (one: unknown, at = where) => cleaned(search, one, at, drop);
  if (typeof value === "string") {
    if (!search.says(value).length) return value;
    const inner = jsonIn(value);
    return inner === undefined
      ? search.without(value, where)
      : JSON.stringify(inside(inner));
  }
  if (Array.isArray(value))
    return value
      .filter((one) => !drop || !about(one))
      .map((one) => inside(one));
  if (value instanceof Set) return new Set(inside([...value]) as unknown[]);
  if (!value || typeof value !== "object") return value;
  const isMap = value instanceof Map;
  if (!isMap && Object.getPrototypeOf(value) !== Object.prototype) return value;
  const at = search.within(value, where);
  const entries = (isMap ? [...value] : Object.entries(value))
    .filter(([key]) => !drop || !names(key, { ...at, key: true }))
    .map(([key, one]): [unknown, unknown] => [
      typeof key === "string"
        ? search.without(key, { ...at, key: true })
        : inside(key, at),
      inside(one, { ...at, field: String(key) }),
    ]);
  return isMap ? new Map(entries) : Object.fromEntries(entries);
}

/** One table: rows that are theirs go, and the others lose them. */
function clear(
  sql: Sql,
  search: StoreSearch,
  person: Person,
  table: string,
  place: Place,
  refs: Map<string, string>,
) {
  const ids = JSON.stringify(person.ids);
  for (const column of columnsWith(place, "theirs"))
    sql.exec(`DELETE FROM "${table}" WHERE "${column}" ${THEIRS}`, ids);
  const roles = new Map(rolesOf(place));
  // Read whole before the first write: a cursor does not outlive one.
  for (const { row, values, hits } of [...search.rows(table)]) {
    const whose = search.whose(ownWords(values, roles));
    const at = Object.keys(row);
    const where = at.map((key) => `"${key}" IS ?`).join(" AND ");
    const remove = () =>
      sql.exec(
        `DELETE FROM "${table}" WHERE ${where}`,
        ...at.map((key) => row[key] ?? ""),
      );
    const theirs = hits.filter(
      ({ column, what }) =>
        search.judge(what, values[column], {
          whose,
          role: roleIn(values, roles, column),
        }) === "theirs",
    );
    if (
      theirs.some(({ column }) => roles.get(column) === "naming") ||
      // A penalty that a Captain entered cannot stand without its player.
      (table === "penalties" &&
        values.source === "ca" &&
        person.people.includes(values.person_id ?? ""))
    ) {
      remove();
      continue;
    }
    const next = new Map<string, string | null>();
    for (const column of new Set(theirs.map((hit) => hit.column))) {
      const text = values[column] ?? "";
      const name = `${table}.${column}`;
      const role = roles.get(column);
      const around = { whose, role };
      if (role === "empty") next.set(column, null);
      else if (role === "gone") next.set(column, search.without(text, around));
      else if (role === "said") {
        const field = place.said?.[column] ?? "";
        const { [field]: said, ...rest } = JSON.parse(text);
        next.set(
          column,
          JSON.stringify({
            ...(cleaned(search, rest, around, LISTS.has(name)) as object),
            ...(said === undefined ? {} : { [field]: said }),
          }),
        );
      } else if (name === "game_duties.set_by") {
        const passers = text
          .slice("pass:".length)
          .split(",")
          .filter((one) => !person.ids.includes(one.replace("~", "")));
        next.set(
          column,
          text.startsWith("pass:") && passers.length
            ? `pass:${passers.join(",")}`
            : "rotation",
        );
      } else if (role === "inside") {
        const clean = String(cleaned(search, text, around, LISTS.has(name)));
        next.set(
          column,
          DISTINCT.has(name)
            ? clean.replace(/\bgone\b/, `gone-${crypto.randomUUID()}`)
            : clean,
        );
      }
    }
    for (const [column, value] of typedOf(sql, values, theirs, place, refs))
      next.set(column, value);
    if (next.size)
      sql.exec(
        `UPDATE "${table}" SET ${[...next.keys()].map((key) => `"${key}"=?`).join(",")} WHERE ${where}`,
        ...next.values(),
        ...at.map((key) => row[key] ?? ""),
      );
  }
}

/** What a typed or uploaded sheet says of them: one new word for each game, the same in its goals. */
function* typedOf(
  sql: Sql,
  values: Named["values"],
  theirs: Named["hits"],
  place: Place,
  refs: Map<string, string>,
): Generator<[column: string, value: string]> {
  if (values.source === "league") return;
  const linked = theirs.some(({ column }) => column === "person_id");
  for (const column of columnsWith(place, "typed")) {
    const old = values[column];
    if (!old || (!linked && !theirs.some((hit) => hit.column === column)))
      continue;
    if (column === "sheet_name") {
      yield [column, ""];
      continue;
    }
    // A league's own number for a player names nobody.
    if (linked && !old.startsWith("name:")) continue;
    const { provider = null, league_ref = null, game_ref = null } = values;
    const key = JSON.stringify([provider, league_ref, game_ref, old]);
    const fresh = refs.get(key) ?? `name:gone-${crypto.randomUUID()}`;
    if (!refs.has(key) && game_ref !== null)
      for (const goal of ["scorer_ref", "assist1_ref", "assist2_ref"])
        sql.exec(
          `UPDATE game_goals SET ${goal}=?1 WHERE ${goal}=?2 AND provider=?3 AND league_ref=?4 AND game_ref=?5 AND source<>'league'`,
          fresh,
          old,
          provider,
          league_ref,
          game_ref,
        );
    refs.set(key, fresh);
    yield [column, fresh];
  }
}

/** An alert that names them goes with its message; the others stay as they are. */
function clearAlerts(sql: Sql, search: StoreSearch, place: Place) {
  const roles = new Map(rolesOf(place));
  for (const { values, hits } of [...search.rows("ca_alerts")]) {
    const whose = search.whose(ownWords(values, roles));
    const theirs = hits.filter(
      ({ column, what }) =>
        search.judge(what, values[column], {
          whose,
          role: roles.get(column),
        }) === "theirs",
    );
    if (!theirs.length) continue;
    if (theirs.every(({ column }) => column === "claimed_by")) {
      sql.exec(
        "UPDATE ca_alerts SET claimed_by=NULL,claimed_at=NULL WHERE id=?",
        values.id,
      );
      continue;
    }
    const post = `ca:${values.id}`;
    sql.exec(
      "INSERT OR IGNORE INTO post_strays (message_id,channel_id,post_id) SELECT message_id,channel_id,'ca:gone' FROM posts WHERE id=? AND message_id IS NOT NULL",
      post,
    );
    sql.exec("DELETE FROM posts WHERE id=?", post);
    sql.exec("DELETE FROM ca_alerts WHERE id=?", values.id);
  }
}

function clearKeys(storage: Core["storage"], search: StoreSearch) {
  for (const { key, value, inKey, inValue, text } of [...search.keys()]) {
    const fate = Object.entries(KEYS).find(([begins]) =>
      key.startsWith(begins),
    )?.[1];
    if (!fate) continue;
    const where = { whose: search.whose(text) };
    const named = inKey.some(
      (what) =>
        search.decide(what, key, { whose: search.whose(key) }) === "theirs",
    );
    if (
      !named &&
      !inValue.some((what) => search.judge(what, value, where) === "theirs")
    )
      continue;
    if (named || fate === "D" || typeof value === "string")
      storage.kv.delete(key);
    else storage.kv.put(key, cleaned(search, value, where, true));
  }
}

/** Everything of theirs that the list says goes. Their answers and places are given up before this. */
function wipe(
  storage: Core["storage"],
  person: Person,
  tables: Set<string>,
  search: StoreSearch,
) {
  const { sql } = storage;
  const ids = JSON.stringify(person.ids);
  const places = Object.entries(PLACES).filter(([table]) => tables.has(table));
  for (const [table, { via }] of places)
    for (const condition of Object.values(via ?? {}))
      sql.exec(`DELETE FROM "${table}" WHERE ${condition}`, ids);
  // Its triggers write answers, so it goes before them.
  if (tables.has("time_away"))
    sql.exec(`DELETE FROM time_away WHERE person_id ${THEIRS}`, ids);
  if (tables.has("ca_alerts") && PLACES.ca_alerts)
    clearAlerts(sql, search, PLACES.ca_alerts);
  if (tables.has("pictures")) sql.exec("DELETE FROM pictures");
  const refs = new Map<string, string>();
  for (const [table, place] of [
    ...places.filter(([table]) => !LAST.includes(table)),
    ...places.filter(([table]) => LAST.includes(table)).reverse(),
  ])
    clear(sql, search, person, table, place, refs);
  clearKeys(storage, search);
}

/** Why a press would be refused now, as the look says it. Nothing is written. */
export function refusalOf(
  storage: Core["storage"],
  id: string,
  now: number,
): string | null {
  const { sql } = storage;
  const person = personOf(sql, id);
  if (!person) return null;
  try {
    const search = searchStore(storage, person);
    refuse(sql, tablesOf(sql), person, search, now, false);
    return null;
  } catch (error) {
    if (error instanceof InputError) return error.message;
    throw error;
  }
}

/** What still holds something of theirs, once for each row. Names nothing but the table. */
export class Left extends Error {
  constructor(readonly tables: readonly string[]) {
    super("Something is left.");
  }
  counts(): KindCount[] {
    const counts = new Map<Kind, number>();
    for (const table of this.tables) {
      const kind = PLACES[table]?.kind ?? "other";
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
    return [...counts].map(([kind, count]) => ({ kind, count }));
  }
}

/**
 * The second proof: whatever found its way back is cleared again and the search runs again. Fails with what is
 * left. Whoever has joined again keeps what is theirs since.
 */
export function clearAgain(storage: Core["storage"], ids: readonly string[]) {
  const { sql } = storage;
  const tables = storage.transactionSync(() => {
    const gone = ids.filter((id) => !isSnowflake(id) || isKeptAway(sql, id));
    if (!gone.length) return [];
    const person: Person = {
      people: gone.filter((id) => !isSnowflake(id)),
      accounts: gone.filter(isSnowflake),
      ids: gone,
      names: [],
      userNames: [],
      phones: [],
    };
    const broken = new Set(brokenLinks(sql).map(({ link }) => link));
    sql.exec("PRAGMA defer_foreign_keys=ON");
    const search = searchStore(storage, person);
    wipe(storage, person, tablesOf(sql), search);
    // Clearing again breaks no link either: then everything stands as before.
    const loose = brokenLinks(sql).filter(({ link }) => !broken.has(link));
    if (loose.length) throw new Left(loose.map(({ table }) => table));
    const { left } = proofOf(storage, person, {
      except: ["person_removals"],
      search,
    });
    const rows = new Map(
      left.map(({ table, column, row }) => [
        table ? `${table} ${JSON.stringify(row)}` : column,
        table,
      ]),
    );
    return [...rows.values()];
  });
  if (tables.length) throw new Left(tables);
}

/**
 * Takes one person out of this server's store, in one change: whatever fails, everything stands as before.
 * The steps outside of it (other objects, files, Discord) begin after it, with the ids kept in `person_removals`.
 */
export function removePerson(
  core: Core,
  id: string,
  {
    operatorId,
    now,
    shown,
    roles,
    userNames,
    keepAway,
    league,
  }: {
    operatorId: string;
    now: number;
    shown: Shown;
    roles: RankRoles & { administratorRoleIds: readonly string[] };
    userNames?: readonly string[];
    keepAway: (sql: Sql, ids: readonly string[]) => void;
    /** Their league record is left out too. */
    league?: boolean;
  },
): Removal {
  const { storage } = core;
  const { sql } = storage;
  return storage.transactionSync((): Removal => {
    const person = personOf(sql, id, userNames);
    const look = person && lookAt(storage, id, { now, roles, userNames });
    if (!look) throw new InputError("Player not found.");
    if (plainName(String(shown?.name)) !== plainName(look.name))
      return { refused: "name" };
    if (JSON.stringify(shown.counts) !== JSON.stringify(look.counts))
      return { refused: "changed" };
    if (look.film && shown.film !== true) return { refused: "film" };
    const tables = tablesOf(sql);
    const search = searchStore(storage, person);
    refuse(sql, tables, person, search, now);

    const claims = notedClaims(sql, person.accounts);
    // One that was broken before is not of this change.
    const broken = new Set(brokenLinks(sql).map(({ link }) => link));
    // Rows go in the order of the list, so what hangs on them is compared at the end.
    sql.exec("PRAGMA defer_foreign_keys=ON");
    const people = JSON.stringify(person.people);
    if (tables.has("team_players")) {
      const teams = sql
        .exec<{ id: string }>(
          `SELECT team_id id FROM team_players WHERE person_id ${THEIRS}
           UNION SELECT team_id FROM team_subs WHERE person_id ${THEIRS}
           UNION SELECT team_id FROM people WHERE id ${THEIRS} AND team_id IS NOT NULL`,
          people,
        )
        .toArray()
        .map((team) => team.id);
      giveUp(core, people, now);
      for (const one of person.people) {
        markPersonDirty(sql, one, now);
        forgetKeptFor(core, one);
        forgetPersonQuestions(sql, one);
        forgetHandoversOf(core, one);
      }
      bumpSubLists(sql, teams, now);
      if (person.people[0]) forgetFilm(sql, person.people[0], now);
      if (tables.has("lineup_model"))
        sql.exec(
          `DELETE FROM lineup_model WHERE team_id ${THEIRS}`,
          JSON.stringify(teams),
        );
    }
    // The blocks against them hang on their profile.
    keepAway(sql, person.ids);
    // The links lead to their league players, so this comes before they go.
    if (league && tables.has("player_league_links"))
      for (const link of sql
        .exec<{ provider: string; leagueRef: string; playerRef: string }>(
          `SELECT provider,league_ref leagueRef,player_ref playerRef FROM player_league_links WHERE person_id ${THEIRS}`,
          people,
        )
        .toArray())
        hideLeaguePlayer(sql, link);

    wipe(storage, person, tables, search);
    if (tables.has("sharpen_offers")) requestOfferSweep(storage);
    // Every message is compared with what it would say now; one that is the same is not sent.
    if (tables.has("posts"))
      sql.exec("UPDATE posts SET revision=revision+1 WHERE active=1");

    const { left, texts } = proofOf(storage, person, {
      except: ["person_removals"],
      search,
    });
    const loose = brokenLinks(sql).find(({ link }) => !broken.has(link));
    if (left[0] || loose)
      throw new InputError(
        `Nothing was removed. Something is left in ${left[0] ? left[0].table || "the stored keys" : loose?.table}.`,
      );
    const removal = crypto.randomUUID();
    const records = look.counts.reduce((sum, { count }) => sum + count, 0);
    sql.exec(
      "INSERT INTO person_removals (id,operator,at,count,step,ids,claims) VALUES (?,?,?,?,'asks',?,?)",
      removal,
      operatorId,
      now,
      records,
      JSON.stringify(person.ids),
      JSON.stringify(claims),
    );
    return { removed: true, id: removal, records, texts };
  });
}
