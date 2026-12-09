import { Temporal } from "@js-temporal/polyfill";
import { WALK_IN } from "../copy";
import { workEndsAt } from "../session-state";
import type { Actor, Settings } from "../settings";
import { effectiveRank } from "../team/ranks";
import type { Access } from "./access";

export type AppId = "sharpening" | "gameday";
export type AppTeam = { id: string; name: string; logo: string | null };
/** What a server grants one person in one app. */
export type AppGrant = {
  teams?: AppTeam[];
  /** The one line the launcher shows under the app's name. */
  context: string;
  /** A game or session is on today in this server. */
  today: boolean;
};
/** Everything an app may read to decide, from the live actor. */
export interface AppContext {
  sql: SqlStorage;
  settings: Settings;
  actor: Actor;
  access: Access;
  /** Ids of the modules that are on in this server. */
  modules: ReadonlySet<string>;
  /** Epoch seconds. */
  now: number;
}
export interface AppDefinition {
  id: AppId;
  name: string;
  route: string;
  /** How the Activity opens it: in its frame, or in the browser. */
  embedded: "frame" | "browser";
  allowed(context: AppContext): AppGrant | null;
}

const clock = (seconds: number, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).format(seconds * 1000);

/** The first session today whose work window has not closed. */
function sessionToday({ sql, settings, now }: AppContext) {
  const day = Temporal.Instant.fromEpochMilliseconds(now * 1000)
    .toZonedDateTimeISO(settings.timeZone)
    .startOfDay();
  const from = Math.floor(day.epochMilliseconds / 1000);
  const until = Math.floor(day.add({ days: 1 }).epochMilliseconds / 1000);
  return sql
    .exec<{ startsAt: number; capacity: number | null; slot: number | null }>(
      `SELECT json_extract(config, '$.startsAt') AS startsAt, json_extract(config, '$.capacity') AS capacity,
        json_extract(config, '$.slotMinutes') AS slot FROM sessions
        WHERE json_extract(config, '$.startsAt') >= ? AND json_extract(config, '$.startsAt') < ?
        AND COALESCE(json_extract(config, '$.cancelled'), 0) = 0 ORDER BY startsAt`,
      from,
      until,
    )
    .toArray()
    .find(
      (row) =>
        workEndsAt({
          startsAt: row.startsAt,
          capacity: row.capacity ?? undefined,
          slotMinutes: row.slot ?? undefined,
        }) > now,
    );
}

/** Teams on which the person is a Captain or an Alternate. */
function ranked(context: AppContext): AppTeam[] {
  const { sql, settings, actor } = context;
  const person = sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM profiles WHERE discord_id = ?",
      actor.id,
    )
    .toArray()[0]?.person_id;
  if (!person) return [];
  return sql
    .exec<{
      id: string;
      name: string;
      logo_emoji_id: string | null;
    }>(
      "SELECT id, name, logo_emoji_id FROM teams WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE",
    )
    .toArray()
    .filter((team) => {
      const rank = effectiveRank(sql, settings, person, team.id, actor.roles);
      return rank === "captain" || rank === "alternate";
    })
    .map((team) => ({
      id: team.id,
      name: team.name,
      logo: team.logo_emoji_id ? `/team-logos/${team.logo_emoji_id}.png` : null,
    }));
}

/** Sharpening and Game Day, in the order the launcher lists them. */
export const APPS: AppDefinition[] = [
  {
    id: "gameday",
    name: "Game Day",
    route: "/apps/gameday",
    embedded: "frame",
    // Administrators and managers without a Captain or Alternate rank get none.
    allowed(context) {
      if (!context.modules.has("team")) return null;
      const teams = ranked(context);
      if (!teams.length) return null;
      return {
        teams,
        context: teams.map((team) => team.name).join(" · "),
        today: false,
      };
    },
  },
  {
    id: "sharpening",
    name: "Sharpening",
    route: "/apps/sharpening",
    embedded: "browser",
    allowed(context) {
      if (!context.access.sharpener) return null;
      const session = sessionToday(context);
      return {
        context: session
          ? `Session ${clock(session.startsAt, context.settings.timeZone)}`
          : WALK_IN,
        today: Boolean(session),
      };
    },
  },
];

export type AppGrants = {
  /** Holds a tier that opens the dashboard. */
  dashboard: boolean;
  apps: { id: AppId; grant: AppGrant }[];
};

export function appGrants(context: AppContext): AppGrants {
  const apps: AppGrants["apps"] = [];
  for (const app of APPS) {
    let grant: AppGrant | null = null;
    try {
      grant = app.allowed(context);
    } catch (error) {
      // One app failing never hides the others.
      console.error(
        JSON.stringify({
          event: "app_allowed_failed",
          app: app.id,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
    if (grant) apps.push({ id: app.id, grant });
  }
  return { dashboard: context.access.tier !== "member", apps };
}
