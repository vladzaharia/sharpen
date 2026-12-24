import { Temporal } from "@js-temporal/polyfill";

/**
 * The oldest build of each app that may still be used, kept in the `member-directory` singleton
 * beside the operators' audit. A change and its history row are written together.
 */
export const APP_IDS = ["Stride", "Rally"] as const;
export const SYSTEM_IDS = ["iOS", "Android"] as const;
export type AppId = (typeof APP_IDS)[number];
export type SystemId = (typeof SYSTEM_IDS)[number];
/** Released builds number from here up; a build from Xcode says 1. */
export const FIRST_RELEASE = 1001;

/** An oldest build, and the day it starts in America/Los_Angeles; no day means at once. */
export type Minimum = { build: number; day: string | null };
export type AppMinimum = Minimum & { app: AppId; system: SystemId };
export type AppVersion = {
  app: AppId;
  system: SystemId;
  minimum: Minimum | null;
  /** The newest build known to exist; no minimum may be above it. */
  newest: number | null;
  /** When the platform administrator was last seen with the newest iOS build. */
  seenAt: number | null;
};

export const isBuild = (value: unknown): value is number =>
  Number.isSafeInteger(value) &&
  (value as number) > 0 &&
  (value as number) < 1_000_000_000;

export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value))
    return false;
  try {
    Temporal.PlainDate.from(value, { overflow: "reject" });
    return true;
  } catch {
    return false;
  }
}

/** The instant a day starts in America/Los_Angeles, whose midnight is never skipped or repeated. */
export const startOfDay = (day: string) =>
  Temporal.PlainDate.from(day).toZonedDateTime("America/Los_Angeles")
    .epochMilliseconds;

export const minimumRows = (storage: DurableObjectStorage) =>
  storage.sql
    .exec<AppMinimum>("SELECT app, system, build, day FROM app_minimums")
    .toArray();

export const seenBuilds = (storage: DurableObjectStorage) =>
  storage.sql
    .exec<{ app: AppId; build: number; seen_at: number }>(
      "SELECT app, build, seen_at FROM app_seen_builds",
    )
    .toArray();

const seenBuild = (storage: DurableObjectStorage, app: AppId) =>
  seenBuilds(storage).find((row) => row.app === app)?.build ?? null;

function audit(
  storage: DurableObjectStorage,
  operatorId: string,
  action: "app-minimum" | "app-newest",
  detail: AppChange,
  now: number,
) {
  storage.sql.exec(
    "INSERT INTO platform_audit (at, operator_id, action, guild_id, detail) VALUES (?, ?, ?, '', ?)",
    now,
    operatorId,
    action,
    JSON.stringify(detail),
  );
}

/** What a history row about an app says. */
export type AppChange = {
  app: AppId;
  system: SystemId;
  from: Minimum | null;
  to: Minimum | null;
};

const same = (a: Minimum | null, b: Minimum | null) =>
  a?.build === b?.build && a?.day === b?.day;

export type SetMinimum = {
  operatorId: string;
  app: AppId;
  system: SystemId;
  /** Null removes the minimum. */
  to: Minimum | null;
  /** What the page showed when the change was made. */
  seen: Minimum | null;
  /** The newest Android build in our own release feed; iOS is read from what was seen. */
  released: number | null;
};

export function setMinimum(
  storage: DurableObjectStorage,
  { operatorId, app, system, to, seen, released }: SetMinimum,
  now: number,
): "saved" | "changed" | "unknown" | "too-new" {
  return storage.transactionSync(() => {
    const row = minimumRows(storage).find(
      (item) => item.app === app && item.system === system,
    );
    const from = row ? { build: row.build, day: row.day } : null;
    if (!same(from, seen)) return "changed";
    if (same(from, to)) return "saved";
    if (to) {
      const newest = system === "iOS" ? seenBuild(storage, app) : released;
      if (newest === null) return "unknown";
      if (to.build > newest) return "too-new";
      storage.sql.exec(
        `INSERT INTO app_minimums (app, system, build, day) VALUES (?, ?, ?, ?)
         ON CONFLICT(app, system) DO UPDATE SET build = excluded.build, day = excluded.day`,
        app,
        system,
        to.build,
        to.day,
      );
    } else
      storage.sql.exec(
        "DELETE FROM app_minimums WHERE app = ? AND system = ?",
        app,
        system,
      );
    audit(storage, operatorId, "app-minimum", { app, system, from, to }, now);
    return "saved";
  });
}

/** The platform administrator was seen with an iOS build. Only a higher one is written. */
export function seeBuild(
  storage: DurableObjectStorage,
  app: AppId,
  build: number,
  now: number,
) {
  storage.sql.exec(
    `INSERT INTO app_seen_builds (app, build, seen_at) VALUES (?, ?, ?)
     ON CONFLICT(app) DO UPDATE SET build = excluded.build, seen_at = excluded.seen_at
     WHERE excluded.build > app_seen_builds.build`,
    app,
    build,
    now,
  );
}

/** The newest iOS build put right by hand. */
export function correctBuild(
  storage: DurableObjectStorage,
  entry: {
    operatorId: string;
    app: AppId;
    build: number;
    seen: number | null;
  },
  now: number,
): "saved" | "changed" {
  return storage.transactionSync(() => {
    const from = seenBuild(storage, entry.app);
    if (from !== entry.seen) return "changed";
    if (from === entry.build) return "saved";
    storage.sql.exec(
      `INSERT INTO app_seen_builds (app, build, seen_at) VALUES (?, ?, ?)
       ON CONFLICT(app) DO UPDATE SET build = excluded.build, seen_at = excluded.seen_at`,
      entry.app,
      entry.build,
      now,
    );
    audit(
      storage,
      entry.operatorId,
      "app-newest",
      {
        app: entry.app,
        system: "iOS",
        from: from === null ? null : { build: from, day: null },
        to: { build: entry.build, day: null },
      },
      now,
    );
    return "saved";
  });
}
