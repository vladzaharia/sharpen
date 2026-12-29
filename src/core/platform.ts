import { InputError } from "../model";
import type { Word } from "../team/coaching/places/networks";
import type { StopWord } from "../team/coaching/places/report";
import type { AppChange } from "./app-versions";
import { MODULE_IDS } from "./module-registry";

/**
 * The server directory (settings design 8.2): one row per server in the `member-directory`
 * singleton. A row holds the server's own name and icon, install, removal and pause marks, and a
 * summary of counts and flags. It holds nothing about a member: no ids, names, avatars, emails or
 * message text.
 */
export const HEARTBEAT_MS = 15 * 60 * 1000;
/** What an operator's audit row may say. */
export const DIRECTORY_ACTIONS: readonly string[] = [
  "suspend",
  "resume",
  "hone-on",
  "hone-off",
  "film-reconcile",
  "credit-grant",
  "retry-posts",
  "retry-notices",
  "find-player",
  "forget",
  "forget-other",
  "person-removed",
  "remove",
  "remove-failed",
  "sign-out-everywhere",
  "remove-method",
  "admin",
];

/** Counts and flags only. Adding a field that names a person fails test/platform.test.ts. */
export type PlatformSummary = {
  modulesOn: string[];
  modulesBroken: string[];
  failedPosts: number;
  noticesRetrying: number;
  cantPost: number;
  missingSlots: number;
  teams: number;
  sessions: number;
  lastInteractionAt: number | null;
};

const COUNTS = [
  "failedPosts",
  "noticesRetrying",
  "cantPost",
  "missingSlots",
  "teams",
  "sessions",
] as const;

/** The summary's fields, for the schema test. */
export const SUMMARY_KEYS: readonly (keyof PlatformSummary)[] = [
  "modulesOn",
  "modulesBroken",
  ...COUNTS,
  "lastInteractionAt",
];

const count = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : 0;
const moduleIds = (value: unknown) =>
  MODULE_IDS.filter((id) => Array.isArray(value) && value.includes(id));

/** Keeps only the known fields, each as a count, a flag or a module id: whatever else a caller sends is dropped. */
export function cleanSummary(input: unknown): PlatformSummary {
  const from = (input && typeof input === "object" ? input : {}) as Record<
    string,
    unknown
  >;
  const last = from.lastInteractionAt;
  return {
    modulesOn: moduleIds(from.modulesOn),
    modulesBroken: moduleIds(from.modulesBroken),
    failedPosts: count(from.failedPosts),
    noticesRetrying: count(from.noticesRetrying),
    cantPost: count(from.cantPost),
    missingSlots: count(from.missingSlots),
    teams: count(from.teams),
    sessions: count(from.sessions),
    lastInteractionAt:
      typeof last === "number" && Number.isSafeInteger(last) && last > 0
        ? last
        : null,
  };
}

/** How long the bot is missing before a server's work stops: a wrong list corrects itself on a later pass. */
export const ABSENCE_GRACE_MS = 7 * 86_400_000;
type Flags = DurableObjectStorage["kv"];
/** The bot has been gone from this server past the grace period. */
export function departed(kv: Flags) {
  const since = kv.get<number>("absent-since");
  return since !== undefined && Date.now() - since >= ABSENCE_GRACE_MS;
}
/** No scheduled work for this server: an operator paused it, or the bot has left. */
export const halted = (kv: Flags) =>
  kv.get("suspended") !== undefined || departed(kv);

/** A guild as Discord lists it, already cleaned. */
export type ListedGuild = {
  id: string;
  name: string | null;
  icon: string | null;
};

/** The listed servers the directory already holds as listed, by name and icon, and not marked removed: nothing about them needs telling again. */
export function unchangedServers(
  storage: DurableObjectStorage,
  guilds: readonly ListedGuild[],
) {
  const same = new Set<string>();
  for (const guild of guilds)
    if (
      storage.sql
        .exec(
          "SELECT 1 FROM platform_servers WHERE guild_id = ? AND removed_at IS NULL AND name IS ? AND icon IS ?",
          guild.id,
          guild.name,
          guild.icon,
        )
        .toArray().length
    )
      same.add(guild.id);
  return same;
}

/** Opens a pass over the installed servers. */
export function openGeneration(storage: DurableObjectStorage, now: number) {
  return storage.sql
    .exec<{ gen: number }>(
      "INSERT INTO platform_sync (gen, started_at) VALUES ((SELECT COALESCE(MAX(gen), 0) + 1 FROM platform_sync), ?) RETURNING gen",
      now,
    )
    .one().gen;
}

/** One page of the pass: each server listed is seen in this generation and no longer removed. A repeated page changes nothing. */
export function recordPage(
  storage: DurableObjectStorage,
  gen: number,
  guilds: readonly ListedGuild[],
  now: number,
) {
  storage.transactionSync(() => {
    for (const guild of guilds)
      storage.sql.exec(
        `INSERT INTO platform_servers (guild_id, name, icon, installed_at, last_seen_gen, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(guild_id) DO UPDATE SET
           name = excluded.name, icon = excluded.icon, last_seen_gen = MAX(COALESCE(last_seen_gen, 0), excluded.last_seen_gen),
           removed_at = NULL, deleted_at = NULL, deletion_waiting_at = NULL, updated_at = excluded.updated_at`,
        guild.id,
        guild.name,
        guild.icon,
        now,
        gen,
        now,
      );
  });
}

/** A complete pass missing too many to believe it: who it missed, and whether an operator has said they are gone. */
export type DepartureHold = { gen: number; ids: string[]; yes?: boolean };
export const DEPARTURE_HOLD = "departure-hold";

/** The servers a pass can find missing: those it listed or reported before it began, and not already removed. */
export function knownServers(
  storage: DurableObjectStorage,
  gen: number,
  listedBefore: readonly string[],
) {
  const known = new Set(listedBefore);
  const rows = storage.sql.exec<{ guild_id: string; removed: number }>(
    "SELECT guild_id, removed_at IS NOT NULL AS removed FROM platform_servers WHERE installed_at <= (SELECT started_at FROM platform_sync WHERE gen = ?)",
    gen,
  );
  for (const row of rows)
    if (row.removed) known.delete(row.guild_id);
    else known.add(row.guild_id);
  return [...known];
}

/**
 * Which missing servers a complete pass may count as gone. A list with nobody, or without more than
 * half of the known servers (three or more), is not believed: only those an operator confirmed go.
 */
export function judgeDepartures(
  known: readonly string[],
  listed: ReadonlySet<string>,
  confirmed: ReadonlySet<string>,
) {
  const missing = known.filter((id) => !listed.has(id));
  const asked = missing.filter((id) => !confirmed.has(id));
  const rest = known.length - (missing.length - asked.length);
  const doubted =
    asked.length > 0 &&
    (!listed.size || (asked.length >= 3 && asked.length * 2 > rest));
  return doubted
    ? { gone: missing.filter((id) => confirmed.has(id)), held: asked }
    : { gone: missing, held: [] };
}

/** The last page came back: the pass is complete, and a server it did not list is removed, unless held. Only called for a whole pass. */
export function finishGeneration(
  storage: DurableObjectStorage,
  gen: number,
  now: number,
  held: readonly string[] = [],
) {
  storage.transactionSync(() => {
    storage.sql.exec(
      "UPDATE platform_sync SET finished_at = ? WHERE gen = ? AND finished_at IS NULL",
      now,
      gen,
    );
    storage.sql.exec(
      "UPDATE platform_servers SET removed_at = ?, updated_at = ? WHERE removed_at IS NULL AND COALESCE(last_seen_gen, 0) < ? AND installed_at <= (SELECT started_at FROM platform_sync WHERE gen = ?) AND guild_id NOT IN (SELECT value FROM json_each(?))",
      now,
      now,
      gen,
      gen,
      JSON.stringify(held),
    );
  });
}

/** A server's heartbeat. The row is made if the passes have not listed the server yet; the removal mark is only the passes' to change. The row of a server whose records were deleted stays as it is until a pass lists the server or somebody has pressed there since; then it starts anew. */
export function recordSummary(
  storage: DurableObjectStorage,
  guildId: string,
  summary: PlatformSummary,
  now: number,
) {
  storage.sql.exec(
    `INSERT INTO platform_servers (guild_id, installed_at, last_activity_at, summary, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(guild_id) DO UPDATE SET
       last_activity_at = excluded.last_activity_at, summary = excluded.summary, updated_at = excluded.updated_at,
       installed_at = CASE WHEN deleted_at IS NULL THEN installed_at ELSE excluded.installed_at END,
       removed_at = CASE WHEN deleted_at IS NULL THEN removed_at END, deleted_at = NULL
     WHERE deleted_at IS NULL OR excluded.last_activity_at > deleted_at`,
    guildId,
    now,
    summary.lastInteractionAt,
    JSON.stringify(summary),
    now,
  );
}

/** When this server was paused, for a server whose own store is new; null when it is not. */
export const pausedAt = (storage: DurableObjectStorage, guildId: string) =>
  storage.sql
    .exec<{ suspended_at: number | null }>(
      "SELECT suspended_at FROM platform_servers WHERE guild_id = ?",
      guildId,
    )
    .toArray()[0]?.suspended_at ?? null;

/** An operator's write: the audit row, and for a pause or resume the server's mark, in one transaction. False, with nothing written, for a server the directory does not know. */
export function recordOperatorAction(
  storage: DurableObjectStorage,
  entry: {
    operatorId: string;
    action: string;
    guildId: string;
    detail?: string;
    suspended?: boolean;
  },
  now: number,
) {
  return storage.transactionSync(() => {
    if (entry.suspended !== undefined) {
      const marked = storage.sql.exec(
        "UPDATE platform_servers SET suspended_at = ?, suspended_by = ?, updated_at = ? WHERE guild_id = ?",
        entry.suspended ? now : null,
        entry.suspended ? entry.operatorId : null,
        now,
        entry.guildId,
      ).rowsWritten;
      if (!marked) return false;
    }
    storage.sql.exec(
      "INSERT INTO platform_audit (at, operator_id, action, guild_id, detail) VALUES (?, ?, ?, ?, ?)",
      now,
      entry.operatorId,
      entry.action,
      entry.guildId,
      entry.detail ?? null,
    );
    return true;
  });
}

type NetworksWord = Word["word"];

/** What an operator let the film machine read, or which networks new jobs take: from what, to what. */
export type FilmWorkChange = {
  from: StopWord | NetworksWord;
  to: StopWord | NetworksWord;
};

/** One change as the machine's coordinator wrote it down, to be told to the audit. */
export type FilmWorkLine = FilmWorkChange & {
  id: string;
  operatorId: string;
  at: number;
};

/** One row for each line, however often it is told. */
export function recordFilmWork(
  storage: DurableObjectStorage,
  { id, operatorId, at, from, to }: FilmWorkLine,
) {
  const detail = JSON.stringify({ id, from, to });
  const action =
    to === "itself" || to === "released" ? "networks-word" : "film-work";
  storage.sql.exec(
    `INSERT INTO platform_audit (at, operator_id, action, guild_id, detail)
     SELECT ?, ?, ?, '', ?
     WHERE NOT EXISTS (
       SELECT 1 FROM platform_audit WHERE action = ? AND detail = ?
     )`,
    at,
    operatorId,
    action,
    detail,
    action,
    detail,
  );
}

/** An operator said that these servers are gone: one row for each. */
export const recordGone = (
  storage: DurableObjectStorage,
  operatorId: string,
  ids: readonly string[],
  now: number,
) =>
  storage.sql.exec(
    "INSERT INTO platform_audit (at, operator_id, action, guild_id, detail) SELECT ?, ?, 'gone', value, NULL FROM json_each(?)",
    now,
    operatorId,
    JSON.stringify(ids),
  );

/** An operator's first use of administrator access on a server: one row per operator and server, however often it is called. */
export function recordOperatorAdmin(
  storage: DurableObjectStorage,
  entry: { operatorId: string; guildId: string },
  now: number,
) {
  storage.sql.exec(
    `INSERT INTO platform_audit (at, operator_id, action, guild_id, detail)
     SELECT ?, ?, 'admin', ?, NULL
     WHERE NOT EXISTS (
       SELECT 1 FROM platform_audit WHERE operator_id = ? AND guild_id = ? AND action = 'admin'
     )`,
    now,
    entry.operatorId,
    entry.guildId,
    entry.operatorId,
    entry.guildId,
  );
}

/** A server as an operator sees it: its own name and icon, its marks and its last report. Nothing about a member. */
export type PlatformServer = {
  id: string;
  name: string | null;
  icon: string | null;
  installedAt: number;
  removedAt: number | null;
  /** Its records were deleted 90 days after the bot left. */
  deletedAt: number | null;
  /** Due, but the day's three are taken. */
  deletionWaitingAt: number | null;
  /** An operator keeps its records, and why. */
  deletionHold: { at: number; reason: string } | null;
  suspendedAt: number | null;
  lastActivityAt: number | null;
  summary: PlatformSummary | null;
};

type ServerRow = {
  guild_id: string;
  name: string | null;
  icon: string | null;
  installed_at: number;
  removed_at: number | null;
  deleted_at: number | null;
  deletion_waiting_at: number | null;
  deletion_hold_at: number | null;
  deletion_hold_reason: string | null;
  suspended_at: number | null;
  last_activity_at: number | null;
  summary: string | null;
};
const SERVER_COLUMNS =
  "guild_id, name, icon, installed_at, removed_at, deleted_at, deletion_waiting_at, deletion_hold_at, deletion_hold_reason, suspended_at, last_activity_at, summary";
const ICON_HASH = /^(?:a_)?[a-f\d]{32}$/;

const asServer = (row: ServerRow): PlatformServer => ({
  id: row.guild_id,
  name: row.name,
  icon:
    row.icon && ICON_HASH.test(row.icon)
      ? `/guild-icons/${row.guild_id}/${row.icon}.png`
      : null,
  installedAt: row.installed_at,
  removedAt: row.removed_at,
  deletedAt: row.deleted_at,
  deletionWaitingAt: row.deletion_waiting_at,
  deletionHold:
    row.deletion_hold_at === null
      ? null
      : { at: row.deletion_hold_at, reason: row.deletion_hold_reason ?? "" },
  suspendedAt: row.suspended_at,
  lastActivityAt: row.last_activity_at,
  summary: row.summary ? cleanSummary(JSON.parse(row.summary)) : null,
});

/** The names of these servers, in the order of the names; the id where none is kept. */
export function serverNames(
  storage: DurableObjectStorage,
  ids: readonly string[],
) {
  return storage.sql
    .exec<{ name: string }>(
      `SELECT COALESCE(server.name, listed.value) AS name FROM json_each(?) listed
       LEFT JOIN platform_servers server ON server.guild_id = listed.value
       ORDER BY name COLLATE NOCASE`,
      JSON.stringify(ids),
    )
    .toArray()
    .map(({ name }) => name);
}

/** How many servers one page of the list holds. */
export const SERVER_PAGE = 200;

const SERVER_ORDER =
  "(removed_at IS NOT NULL), COALESCE(name, '') COLLATE NOCASE, guild_id";

/** A cursor is the sort key of the last row of a page: gone, name, id. Anything else is refused. */
export function readCursor(after: string) {
  try {
    const bytes = Uint8Array.from(
      atob(after.replace(/-/g, "+").replace(/_/g, "/")),
      (char) => char.charCodeAt(0),
    );
    const key: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (
      Array.isArray(key) &&
      key.length === 3 &&
      (key[0] === 0 || key[0] === 1) &&
      typeof key[1] === "string" &&
      typeof key[2] === "string" &&
      key[1].length <= 200 &&
      /^\d{17,20}$/.test(key[2])
    )
      return key as [0 | 1, string, string];
  } catch {
    // falls through to the refusal
  }
  throw new InputError("Choose a page of servers.");
}
const writeCursor = (row: ServerRow) =>
  btoa(
    String.fromCharCode(
      ...new TextEncoder().encode(
        JSON.stringify([
          row.removed_at === null ? 0 : 1,
          row.name ?? "",
          row.guild_id,
        ]),
      ),
    ),
  )
    .replace(/\+/g, "-")
    .replace(/\//g, "_");

/** Every server whose ratings an operator may read: not one the bot has left. */
export function ratingServers(storage: DurableObjectStorage) {
  return storage.sql
    .exec<{ guild_id: string }>(
      "SELECT guild_id FROM platform_servers WHERE removed_at IS NULL AND deleted_at IS NULL",
    )
    .toArray()
    .map((row) => row.guild_id);
}

/**
 * Servers the directory knows, installed ones first, one page after the cursor. `next` is the
 * cursor of the page after this one, or null at the end.
 */
export function listServers(
  storage: DurableObjectStorage,
  after: string | null = null,
  limit = SERVER_PAGE,
) {
  const key = after === null ? null : readCursor(after);
  const found = storage.sql
    .exec<ServerRow>(
      `SELECT ${SERVER_COLUMNS} FROM platform_servers
       ${key ? `WHERE ((removed_at IS NOT NULL), COALESCE(name, '') COLLATE NOCASE, guild_id) > (?, ?, ?)` : ""}
       ORDER BY ${SERVER_ORDER} LIMIT ?`,
      ...(key ?? []),
      limit + 1,
    )
    .toArray();
  const page = found.slice(0, limit);
  const last = page.at(-1);
  return {
    servers: page.map(asServer),
    next: found.length > limit && last ? writeCursor(last) : null,
  };
}

/** One server, or null for an id the directory does not know. */
export function findServer(storage: DurableObjectStorage, guildId: string) {
  const row = storage.sql
    .exec<ServerRow>(
      `SELECT ${SERVER_COLUMNS} FROM platform_servers WHERE guild_id = ?`,
      guildId,
    )
    .toArray()[0];
  return row ? asServer(row) : null;
}

export type PlatformAudit = {
  id: number;
  at: number;
  operatorId: string;
  action: string;
  /** The server acted on; null for a row about a person's account. */
  guildId: string | null;
  /** The person's Discord id for an account row; null for a server row. */
  accountId: string | null;
  name: string | null;
  /** What changed, for a row about an app's versions; its server and account are null. */
  app?: AppChange;
  /** What changed, for a row about the film machine; its server and account are null. */
  film?: FilmWorkChange;
  /** The operator's name; added by the read, absent when it cannot be read. */
  operatorName?: string | null;
};

/** Actions whose target column holds a person's Discord id, not a server. */
const ACCOUNT_ACTIONS = new Set(["sign-out-everywhere", "remove-method"]);

function appChange(detail: string): AppChange {
  const { app, system, from, to } = JSON.parse(detail) as AppChange;
  const minimum = (value: AppChange["to"]) =>
    value && { build: value.build, day: value.day, held: value.held };
  return { app, system, from: minimum(from), to: minimum(to) };
}

/** The latest operator writes, newest first. */
export function auditRows(storage: DurableObjectStorage, limit = 200) {
  return storage.sql
    .exec<{
      id: number;
      at: number;
      operator_id: string;
      action: string;
      guild_id: string;
      name: string | null;
      app: string | null;
      film: string | null;
    }>(
      `SELECT a.id, a.at, a.operator_id, a.action, a.guild_id, s.name,
         CASE WHEN a.action IN ('app-minimum', 'app-newest') THEN a.detail END AS app,
         CASE WHEN a.action IN ('film-work', 'networks-word') THEN a.detail END AS film
       FROM platform_audit a LEFT JOIN platform_servers s ON s.guild_id = a.guild_id
       ORDER BY a.id DESC LIMIT ?`,
      limit,
    )
    .toArray()
    .map((row): PlatformAudit => {
      const account = ACCOUNT_ACTIONS.has(row.action);
      // Named fields only: no other row's detail is ever read.
      if (row.film) {
        const { from, to } = JSON.parse(row.film) as FilmWorkChange;
        return {
          id: row.id,
          at: row.at,
          operatorId: row.operator_id,
          action: row.action,
          guildId: null,
          accountId: null,
          name: null,
          film: { from, to },
        };
      }
      if (row.app)
        return {
          id: row.id,
          at: row.at,
          operatorId: row.operator_id,
          action: row.action,
          guildId: null,
          accountId: null,
          name: null,
          app: appChange(row.app),
        };
      return {
        id: row.id,
        at: row.at,
        operatorId: row.operator_id,
        action: row.action,
        guildId: account ? null : row.guild_id,
        accountId: account ? row.guild_id : null,
        name: account ? null : row.name,
      };
    });
}

/** The servers shown as removed whose records are still there. */
export const removedServers = (storage: DurableObjectStorage) =>
  storage.sql
    .exec<{ guild_id: string }>(
      "SELECT guild_id FROM platform_servers WHERE removed_at IS NOT NULL AND deleted_at IS NULL",
    )
    .toArray()
    .map((row) => row.guild_id);

/** The bot has left: the server shows as removed until a pass lists it again. */
export function markRemoved(
  storage: DurableObjectStorage,
  guildId: string,
  now: number,
) {
  storage.sql.exec(
    "UPDATE platform_servers SET removed_at = COALESCE(removed_at, ?), updated_at = ? WHERE guild_id = ?",
    now,
    now,
    guildId,
  );
}

const DAY_MS = 86_400_000;
/** How many servers' records may begin to be deleted in any 24 hours, in the whole installation. */
export const DELETIONS_A_DAY = 3;
/** The audit's operator for what Sharpen does by itself. */
export const BY_ITSELF = "system";

/**
 * Whether the records of a server that left at `leftAt` may be deleted, as far as the directory knows: the last
 * complete pass is under a day old, listed somebody and not this server, no list waits for an operator, and no
 * operator holds it. With `begin` it also takes one of the day's three places, once per departure.
 */
export function askDeletion(
  storage: DurableObjectStorage,
  guildId: string,
  leftAt: number,
  begin: boolean,
  now: number,
) {
  const { sql } = storage;
  return storage.transactionSync(() => {
    const pass = sql
      .exec<{ gen: number; finished_at: number }>(
        "SELECT gen, finished_at FROM platform_sync WHERE finished_at IS NOT NULL ORDER BY gen DESC LIMIT 1",
      )
      .toArray()[0];
    if (!pass || now - pass.finished_at >= DAY_MS) return false;
    if (storage.kv.get(DEPARTURE_HOLD)) return false;
    const listed = sql
      .exec(
        "SELECT 1 FROM platform_servers WHERE last_seen_gen >= ? AND guild_id <> ? LIMIT 1",
        pass.gen,
        guildId,
      )
      .toArray().length;
    const gone = sql
      .exec(
        "SELECT 1 FROM platform_servers WHERE guild_id = ? AND removed_at IS NOT NULL AND COALESCE(last_seen_gen, 0) < ? AND deletion_hold_at IS NULL",
        guildId,
        pass.gen,
      )
      .toArray().length;
    if (!listed || !gone) return false;
    if (
      !begin ||
      sql
        .exec(
          "SELECT 1 FROM platform_deletions WHERE guild_id = ? AND left_at = ?",
          guildId,
          leftAt,
        )
        .toArray().length
    )
      return true;
    const begun = sql
      .exec<{ n: number }>(
        "SELECT COUNT(*) AS n FROM platform_deletions WHERE granted_at > ?",
        now - DAY_MS,
      )
      .one().n;
    if (begun >= DELETIONS_A_DAY) {
      sql.exec(
        "UPDATE platform_servers SET deletion_waiting_at = COALESCE(deletion_waiting_at, ?) WHERE guild_id = ?",
        now,
        guildId,
      );
      return false;
    }
    sql.exec(
      "INSERT INTO platform_deletions (guild_id, left_at, granted_at) VALUES (?, ?, ?)",
      guildId,
      leftAt,
      now,
    );
    sql.exec(
      "UPDATE platform_servers SET deletion_waiting_at = NULL WHERE guild_id = ?",
      guildId,
    );
    return true;
  });
}

export type DeletedServer = {
  guildId: string;
  leftAt: number;
  tables: number;
  rows: number;
  files: number;
  /** For the books: credits granted and used in each month, for the whole server. */
  credits: { month: string; granted: number; used: number }[];
};

const audit = (
  { sql }: DurableObjectStorage,
  now: number,
  operatorId: string,
  action: string,
  guildId: string,
  detail: string | null,
) =>
  sql.exec(
    "INSERT INTO platform_audit (at, operator_id, action, guild_id, detail) VALUES (?, ?, ?, ?, ?)",
    now,
    operatorId,
    action,
    guildId,
    detail,
  );

/** The directory's part of a deletion: the trace and the credits stay, the server's name, icon and summary go. False, with nothing written, for a server that is listed, held or was never let through. */
export function recordDeletion(
  storage: DurableObjectStorage,
  entry: DeletedServer,
  now: number,
) {
  const { sql, kv } = storage;
  const { guildId, leftAt, tables, rows, files } = entry;
  return storage.transactionSync(() => {
    const begun = sql
      .exec<{ deleted_at: number | null }>(
        `SELECT d.deleted_at FROM platform_deletions d JOIN platform_servers s ON s.guild_id = d.guild_id
         WHERE d.guild_id = ? AND d.left_at = ? AND s.removed_at IS NOT NULL AND s.deletion_hold_at IS NULL`,
        guildId,
        leftAt,
      )
      .toArray()[0];
    if (!begun) return false;
    if (begun.deleted_at !== null) return true;
    sql.exec(
      `INSERT INTO platform_credits (guild_id, left_at, month, granted, used)
       SELECT ?, ?, value ->> 'month', value ->> 'granted', value ->> 'used' FROM json_each(?) WHERE true
       ON CONFLICT DO UPDATE SET granted = excluded.granted, used = excluded.used`,
      guildId,
      leftAt,
      JSON.stringify(entry.credits),
    );
    sql.exec("DELETE FROM platform_who_comes WHERE guild_id = ?", guildId);
    sql.exec(
      "UPDATE platform_deletions SET deleted_at = ?, tables = ?, rows = ?, files = ? WHERE guild_id = ? AND left_at = ?",
      now,
      tables,
      rows,
      files,
      guildId,
      leftAt,
    );
    sql.exec(
      "UPDATE platform_servers SET deleted_at = ?, name = NULL, icon = NULL, summary = NULL, last_activity_at = NULL, updated_at = ? WHERE guild_id = ?",
      now,
      now,
      guildId,
    );
    kv.put(
      "guild-known",
      (kv.get<string[]>("guild-known") ?? []).filter((id) => id !== guildId),
    );
    audit(
      storage,
      now,
      BY_ITSELF,
      "deleted",
      guildId,
      JSON.stringify({ leftAt, tables, rows, files }),
    );
    return true;
  });
}

/** The bot came back before the store itself went: the server is not deleted after all. */
export function stopDeletion(
  storage: DurableObjectStorage,
  guildId: string,
  leftAt: number,
  now: number,
) {
  storage.transactionSync(() => {
    if (
      !storage.sql
        .exec(
          "UPDATE platform_deletions SET deleted_at = NULL WHERE guild_id = ? AND left_at = ? AND deleted_at IS NOT NULL RETURNING guild_id",
          guildId,
          leftAt,
        )
        .toArray().length
    )
      return;
    storage.sql.exec(
      "UPDATE platform_servers SET deleted_at = NULL, updated_at = ? WHERE guild_id = ?",
      now,
      guildId,
    );
    audit(storage, now, BY_ITSELF, "deletion-stopped", guildId, null);
  });
}

/** An operator keeps a server's records past the 90 days, with a reason, or lets go of them. False for a server that is not known or already deleted. */
export function holdDeletion(
  storage: DurableObjectStorage,
  entry: { guildId: string; operatorId: string; reason: string | null },
  now: number,
) {
  const { guildId, operatorId, reason } = entry;
  return storage.transactionSync(() => {
    if (
      !storage.sql
        .exec(
          `UPDATE platform_servers SET deletion_hold_at = ?, deletion_hold_by = ?, deletion_hold_reason = ?, deletion_waiting_at = NULL
           WHERE guild_id = ? AND deleted_at IS NULL RETURNING guild_id`,
          reason === null ? null : now,
          reason === null ? null : operatorId,
          reason,
          guildId,
        )
        .toArray().length
    )
      return false;
    audit(
      storage,
      now,
      operatorId,
      reason === null ? "deletion-release" : "deletion-hold",
      guildId,
      reason,
    );
    return true;
  });
}

/** An open report, as the operator's inbox reads it. */
export type PlatformReport = {
  id: string;
  kind: "user" | "content";
  subject: string;
  context: string;
  details: string;
  submittedAt: number;
  discordId: string;
};

/** A deletion request still to be answered for. */
export type PlatformDeletion = {
  id: number;
  accountId: string;
  discordId: string;
  requestedAt: number;
  /** The account is gone, so the request may be marked fulfilled. */
  removed: boolean;
  /** Who asked, while the account is there. */
  name: string | null;
  avatar: string | null;
};
