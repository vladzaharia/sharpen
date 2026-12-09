import { InputError } from "../errors";
import { repointProfile } from "../profiles";
import type { Who } from "./games";

type Sql = Pick<SqlStorage, "exec">;
type Row = Record<string, SqlStorageValue>;

/** The three fields a merge settles (design 6.5); Team is the registration team with its free text. */
export const MERGE_FIELDS = ["name", "number", "team"] as const;
export type MergeField = (typeof MERGE_FIELDS)[number];
export type MergeChoice = "account" | "player";
export type MergeChoices = Record<MergeField, MergeChoice>;

/** A field keeps the chosen side's value, or the other side's when the chosen one is empty. */
export const resolveField = (
  choice: MergeChoice,
  account: string,
  player: string,
) => (choice === "account" ? account || player : player || account);

/** The account holder's values win by default. */
export const DEFAULT_CHOICES: MergeChoices = {
  name: "account",
  number: "account",
  team: "account",
};

/**
 * A team-module table keyed by a person. `key` with the person names a row; `unique` with the person
 * must stay unique (defaults to `key`). A row of `from` that collides keeps `to`'s and is recorded:
 * deleted, or for a lineup slot vacated. Position ranks move as one ranking.
 */
type Spec = {
  table: string;
  column: string;
  key: string[];
  unique?: string[];
  prefix?: string;
  where?: string;
  collide?: "delete" | "vacate";
  whole?: boolean;
};
const ROWS: Spec[] = [
  { table: "team_players", column: "person_id", key: ["team_id"] },
  { table: "team_rank_overrides", column: "person_id", key: ["team_id"] },
  {
    table: "position_ranks",
    column: "person_id",
    key: ["position"],
    whole: true,
  },
  { table: "availability", column: "person_id", key: ["game_id"] },
  { table: "availability_log", column: "person_id", key: ["id"] },
  { table: "nudges", column: "person_id", key: ["game_id", "at"] },
  {
    table: "roster_slots",
    column: "person_id",
    key: ["game_id", "slot"],
    unique: ["game_id"],
    collide: "vacate",
  },
  {
    table: "player_league_links",
    column: "person_id",
    key: ["provider", "league_ref"],
  },
  {
    table: "link_suggestions",
    column: "subject_id",
    key: ["kind", "target_ref"],
    where: "kind IN ('player-account','player-league')",
  },
  { table: "review_flags", column: "subject", key: [], prefix: "person:" },
  { table: "suspensions", column: "person_id", key: ["id"] },
  { table: "suspension_games", column: "person_id", key: ["game_id"] },
  {
    table: "league_approvals",
    column: "person_id",
    key: ["team_id", "season_ref", "game_id"],
  },
  {
    table: "playoff_exemptions",
    column: "person_id",
    key: ["team_id", "season_ref"],
  },
  { table: "ca_alerts", column: "claimed_by", key: ["id"] },
];

type Moved = { table: string; key: Row };
type Dropped = { table: string; row: Row; vacated?: true };
type Fields = {
  name: string;
  number: string;
  team_id: string | null;
  team_override: string;
};
type MergeRecord = {
  id: string;
  from_person: string;
  to_person: string;
  discord_id: string;
  at: number;
  fields: string;
  moved: string;
  dropped: string;
};

const exists = (sql: Sql, table: string) =>
  sql
    .exec(
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
      table,
    )
    .toArray().length > 0;
const spec = (table: string) => {
  const found = ROWS.find((s) => s.table === table);
  if (!found) throw new Error(`No merge rule for ${table}`);
  return found;
};
const personValue = (s: Spec, id: string) => `${s.prefix ?? ""}${id}`;
/** `col = ?` for each column, with the values in the same order. */
const match = (columns: string[], row: Row) => ({
  sql: columns.map((c) => ` AND ${c} = ?`).join(""),
  values: columns.map((c) => row[c] as SqlStorageValue),
});
const pick = (row: Row, columns: string[]) =>
  Object.fromEntries(columns.map((c) => [c, row[c] ?? null])) as Row;

function fieldsOf(sql: Sql, personId: string) {
  return sql
    .exec<Fields & { team_name: string | null }>(
      "SELECT people.name, people.number, people.team_id, people.team_override, teams.name AS team_name FROM people LEFT JOIN teams ON teams.id = people.team_id WHERE people.id = ?",
      personId,
    )
    .toArray()[0];
}
/** What a person's Team field reads: the free text, else the team's name. */
export const teamText = (f: {
  team_override: string;
  team_name: string | null;
}) => f.team_override || f.team_name || "";

/** Moves `from`'s rows of one table to `to`, recording what moved and what collided. */
function moveRows(
  sql: Sql,
  s: Spec,
  from: string,
  to: string,
  moved: Moved[],
  dropped: Dropped[],
) {
  const where = s.where ? ` AND ${s.where}` : "";
  const rows = sql
    .exec<Row>(
      `SELECT * FROM ${s.table} WHERE ${s.column} = ?${where}`,
      personValue(s, from),
    )
    .toArray();
  if (!rows.length) return;
  const held =
    s.whole &&
    sql
      .exec(
        `SELECT 1 FROM ${s.table} WHERE ${s.column} = ?${where} LIMIT 1`,
        personValue(s, to),
      )
      .toArray().length > 0;
  for (const row of rows) {
    const key = match(s.key, row);
    const unique = match(s.unique ?? s.key, row);
    const collides = s.whole
      ? held
      : sql
          .exec(
            `SELECT 1 FROM ${s.table} WHERE ${s.column} = ?${where}${unique.sql}`,
            personValue(s, to),
            ...unique.values,
          )
          .toArray().length > 0;
    if (!collides) {
      sql.exec(
        `UPDATE ${s.table} SET ${s.column} = ? WHERE ${s.column} = ?${where}${key.sql}`,
        personValue(s, to),
        personValue(s, from),
        ...key.values,
      );
      moved.push({ table: s.table, key: pick(row, s.key) });
    } else if (s.collide === "vacate") {
      sql.exec(
        `UPDATE ${s.table} SET ${s.column} = NULL WHERE ${s.column} = ?${key.sql}`,
        personValue(s, from),
        ...key.values,
      );
      dropped.push({ table: s.table, row, vacated: true });
    } else {
      sql.exec(
        `DELETE FROM ${s.table} WHERE ${s.column} = ?${where}${key.sql}`,
        personValue(s, from),
        ...key.values,
      );
      dropped.push({ table: s.table, row });
    }
  }
}

/** Whether every row a recorded row refers to is still there. */
function referencesHold(sql: Sql, table: string, row: Row) {
  return sql
    .exec<{ table: string; from: string; to: string | null }>(
      'SELECT "table", "from", "to" FROM pragma_foreign_key_list(?)',
      table,
    )
    .toArray()
    .every(
      (fk) =>
        row[fk.from] === null ||
        row[fk.from] === undefined ||
        sql
          .exec(
            `SELECT 1 FROM ${fk.table} WHERE ${fk.to ?? "rowid"} = ?`,
            row[fk.from] as SqlStorageValue,
          )
          .toArray().length > 0,
    );
}

const activeMerge = (sql: Sql, discordId: string) =>
  sql
    .exec<MergeRecord>(
      "SELECT * FROM player_merges WHERE discord_id = ? AND undone_at IS NULL ORDER BY at DESC, id DESC LIMIT 1",
      discordId,
    )
    .toArray()[0];

const audit = (
  sql: Sql,
  personId: string,
  before: string | null,
  after: string | null,
  actorId: string,
) =>
  sql.exec(
    "INSERT INTO team_audit (team_id, person_id, subject, before, after, actor_id, at) VALUES (NULL, ?, 'merge', ?, ?, ?, ?)",
    personId,
    before,
    after,
    actorId,
    Date.now(),
  );

/**
 * Links an account to a player who is another person (design 6.5): the account's person is merged into
 * `personId` and kept as a tombstone, and the account is repointed, in the caller's transaction.
 * Sharpening data is keyed by the Discord id and never moves.
 */
export function linkAccount(
  sql: Sql,
  discordId: string,
  personId: string,
  choices: MergeChoices,
  actorId: string,
  now: number,
) {
  const from = sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM profiles WHERE discord_id = ?",
      discordId,
    )
    .toArray()[0]?.person_id;
  if (!from) throw new InputError("Account not found.");
  if (activeMerge(sql, discordId))
    throw new InputError("That account is already merged.");
  if (from === personId)
    throw new InputError("That account is linked to this player.");
  const to = sql
    .exec<{ merged_into: string | null; account: string | null }>(
      "SELECT people.merged_into, profiles.discord_id AS account FROM people LEFT JOIN profiles ON profiles.person_id = people.id WHERE people.id = ?",
      personId,
    )
    .toArray()[0];
  if (!to || to.merged_into) throw new InputError("Player not found.");
  if (to.account) throw new InputError("That player has an account.");
  const account = fieldsOf(sql, from);
  const player = fieldsOf(sql, personId);
  if (!account || !player) throw new InputError("Player not found.");
  const moved: Moved[] = [];
  const dropped: Dropped[] = [];
  for (const s of ROWS)
    if (exists(sql, s.table)) moveRows(sql, s, from, personId, moved, dropped);
  const team =
    resolveField(choices.team, teamText(account), teamText(player)) ===
      teamText(account) && teamText(account)
      ? account
      : player;
  sql.exec(
    "UPDATE people SET name = ?, number = ?, team_id = ?, team_override = ? WHERE id = ?",
    resolveField(choices.name, account.name, player.name),
    resolveField(choices.number, account.number, player.number),
    team.team_id,
    team.team_override,
    personId,
  );
  sql.exec(
    "UPDATE people SET merged_into = ?, merged_at = ? WHERE id = ?",
    personId,
    now,
    from,
  );
  repointProfile(sql, discordId, personId);
  const id = crypto.randomUUID();
  const prior: Fields = {
    name: player.name,
    number: player.number,
    team_id: player.team_id,
    team_override: player.team_override,
  };
  sql.exec(
    "INSERT INTO player_merges (id, from_person, to_person, discord_id, actor_id, at, fields, moved, dropped) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    id,
    from,
    personId,
    discordId,
    actorId,
    now,
    JSON.stringify(prior),
    JSON.stringify(moved),
    JSON.stringify(dropped),
  );
  audit(
    sql,
    personId,
    null,
    JSON.stringify({ merge: id, from, discordId }),
    actorId,
  );
  return { mergeId: id, moved: moved.length, dropped: dropped.length };
}

/**
 * Undoes the account's merge (Unlink): the tombstone is restored and the account repointed to it, the
 * rows that moved go back, the colliding rows return, and the player's fields are restored. Rows the
 * player had before the merge stay with it.
 */
export function unlinkAccount(
  sql: Sql,
  discordId: string,
  actorId: string,
  now: number,
) {
  const merge = activeMerge(sql, discordId);
  if (!merge) throw new InputError("That account is not merged.");
  const from = merge.from_person;
  const to = merge.to_person;
  sql.exec(
    "UPDATE people SET merged_into = NULL, merged_at = NULL WHERE id = ?",
    from,
  );
  for (const item of JSON.parse(merge.moved) as Moved[]) {
    if (!exists(sql, item.table)) continue;
    const s = spec(item.table);
    const where = s.where ? ` AND ${s.where}` : "";
    const key = match(Object.keys(item.key), item.key);
    sql.exec(
      `UPDATE OR IGNORE ${s.table} SET ${s.column} = ? WHERE ${s.column} = ?${where}${key.sql}`,
      personValue(s, from),
      personValue(s, to),
      ...key.values,
    );
  }
  for (const item of JSON.parse(merge.dropped) as Dropped[]) {
    if (!exists(sql, item.table)) continue;
    const s = spec(item.table);
    if (item.vacated) {
      const key = match(s.key, item.row);
      sql.exec(
        `UPDATE OR IGNORE ${s.table} SET ${s.column} = ? WHERE ${s.column} IS NULL${key.sql}`,
        personValue(s, from),
        ...key.values,
      );
      continue;
    }
    if (!referencesHold(sql, s.table, item.row)) continue;
    const columns = Object.keys(item.row);
    sql.exec(
      `INSERT OR IGNORE INTO ${s.table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      ...columns.map((c) => item.row[c] as SqlStorageValue),
    );
  }
  const prior = JSON.parse(merge.fields) as Fields;
  sql.exec(
    "UPDATE people SET name = ?, number = ?, team_id = ?, team_override = ? WHERE id = ?",
    prior.name,
    prior.number,
    prior.team_id &&
      sql.exec("SELECT 1 FROM teams WHERE id = ?", prior.team_id).toArray()
        .length
      ? prior.team_id
      : null,
    prior.team_override,
    to,
  );
  repointProfile(sql, discordId, from);
  sql.exec(
    "UPDATE player_merges SET undone_at = ? WHERE id = ?",
    now,
    merge.id,
  );
  audit(
    sql,
    to,
    JSON.stringify({ merge: merge.id, from, discordId }),
    null,
    actorId,
  );
  return { personId: from };
}

/** The account merged into each player, for the Players page. */
export function activeMerges(sql: Sql) {
  return new Map(
    sql
      .exec<{ to_person: string; discord_id: string; at: number }>(
        "SELECT to_person, discord_id, at FROM player_merges WHERE undone_at IS NULL",
      )
      .toArray()
      .map((row) => [row.to_person, { discordId: row.discord_id, at: row.at }]),
  );
}

const MERGE_ACTIONS = ["player-merge", "player-account-unlink"] as const;
export const isMergeAction = (action: string) =>
  (MERGE_ACTIONS as readonly string[]).includes(action);

function choicesOf(raw: unknown): MergeChoices {
  const value =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const out = { ...DEFAULT_CHOICES };
  for (const field of MERGE_FIELDS) {
    const choice = value[field];
    if (choice === undefined) continue;
    if (choice !== "account" && choice !== "player")
      throw new InputError("Choose a value for each field.");
    out[field] = choice;
  }
  return out;
}

/** Merge profiles and Unlink on the Players page; managers only. */
export function applyMergeAction(
  { sql, who, now }: { sql: Sql; who: Who; now: number },
  payload: Record<string, unknown>,
): Record<string, unknown> {
  if (!who.access.manager) throw new InputError("Only a manager can do this.");
  const discordId = String(payload.discordId ?? "");
  if (!/^\d{17,20}$/.test(discordId))
    throw new InputError("Choose an account.");
  if (payload.action === "player-merge")
    return linkAccount(
      sql,
      discordId,
      String(payload.personId ?? ""),
      choicesOf(payload.fields),
      who.actorId,
      now,
    );
  return unlinkAccount(sql, discordId, who.actorId, now);
}
