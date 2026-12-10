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
  "retry-posts",
  "retry-notices",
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

/** A guild as Discord lists it, already cleaned. */
export type ListedGuild = {
  id: string;
  name: string | null;
  icon: string | null;
};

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
           removed_at = NULL, updated_at = excluded.updated_at`,
        guild.id,
        guild.name,
        guild.icon,
        now,
        gen,
        now,
      );
  });
}

/** The last page came back: the pass is complete, and a server it did not list is removed. Only called for a whole pass. */
export function finishGeneration(
  storage: DurableObjectStorage,
  gen: number,
  now: number,
) {
  storage.transactionSync(() => {
    storage.sql.exec(
      "UPDATE platform_sync SET finished_at = ? WHERE gen = ? AND finished_at IS NULL",
      now,
      gen,
    );
    storage.sql.exec(
      "UPDATE platform_servers SET removed_at = ?, updated_at = ? WHERE removed_at IS NULL AND COALESCE(last_seen_gen, 0) < ? AND installed_at <= (SELECT started_at FROM platform_sync WHERE gen = ?)",
      now,
      now,
      gen,
      gen,
    );
  });
}

/** A server's heartbeat. The row is made if the passes have not listed the server yet; the removal mark is only the passes' to change. */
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
       last_activity_at = excluded.last_activity_at, summary = excluded.summary, updated_at = excluded.updated_at`,
    guildId,
    now,
    summary.lastInteractionAt,
    JSON.stringify(summary),
    now,
  );
}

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
