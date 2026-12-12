import { Temporal } from "@js-temporal/polyfill";
import { WALK_IN } from "../copy";
import {
  ownPlayerIdentity,
  type PlayerIdentity,
  registrationTeams,
  savedRegistration,
} from "../player/registration";
import { workEndsAt } from "../session-state";
import type { Actor, Settings } from "../settings";
import { effectiveRank } from "../team/ranks";
import type { Access } from "./access";
import { APP_NAMES, type AppId } from "./app-names";
import { teamLogoPath } from "./team-logos";

export type { AppId } from "./app-names";
export type AppTeam = { id: string; name: string; logo: string | null };
/** What a server grants one person in one app. */
export type AppGrant = {
  identity?: PlayerIdentity;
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
  /** Where sign-in lands a person with no other app. It does not count toward the one-app rule. */
  fallback?: true;
  /** How the app pins to a phone's home screen. `icons` is the base path of its PNGs. Absent for an app that is not installed on its own. */
  install?: {
    name: string;
    shortName: string;
    icons: string;
    themeColor: string;
    backgroundColor: string;
  };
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
      logo: teamLogoPath(team.logo_emoji_id),
    }));
}

/** Teams the person plays on. Empty while the team module has no tables or no profile. */
function playing(context: AppContext): AppTeam[] {
  const { sql, actor } = context;
  try {
    return sql
      .exec<{ id: string; name: string; logo_emoji_id: string | null }>(
        `SELECT teams.id, teams.name, teams.logo_emoji_id FROM teams
          JOIN team_players ON team_players.team_id = teams.id
          JOIN profiles ON profiles.person_id = team_players.person_id
          WHERE profiles.discord_id = ? AND teams.archived_at IS NULL
          ORDER BY teams.name COLLATE NOCASE`,
        actor.id,
      )
      .toArray()
      .map((team) => ({
        id: team.id,
        name: team.name,
        logo: teamLogoPath(team.logo_emoji_id),
      }));
  } catch {
    return [];
  }
}

const plural = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

/** The next game of these teams, as the launcher's one line, and whether a game is on today. */
function gameLine(
  { sql, settings, now }: AppContext,
  teams: AppTeam[],
): { context: string; today: boolean } {
  const names = teams.map((team) => team.name).join(" · ");
  const marks = teams.map(() => "?").join(",");
  const games = sql
    .exec<{ team: string; opponent: string; startsAt: number }>(
      `SELECT teams.name AS team, games.opponent AS opponent, games.starts_at AS startsAt
        FROM games JOIN teams ON teams.id = games.team_id
        WHERE games.team_id IN (${marks}) AND games.archived_at IS NULL
        AND games.status IN ('scheduled','postponed') AND games.ends_at >= ?
        ORDER BY games.starts_at, teams.name COLLATE NOCASE LIMIT 20`,
      ...teams.map((team) => team.id),
      now,
    )
    .toArray();
  const zone = settings.timeZone;
  const day = (seconds: number) =>
    Temporal.Instant.fromEpochMilliseconds(seconds * 1000)
      .toZonedDateTimeISO(zone)
      .toPlainDate();
  const today = day(now);
  const next = games[0];
  if (!next) return { context: names, today: false };
  const onToday = games.filter((game) => day(game.startsAt).equals(today));
  if (onToday.length > 1)
    return {
      context: `${[...new Set(onToday.map((game) => game.team))].join(" · ")} · ${plural(onToday.length, "game")} today`,
      today: true,
    };
  const date = day(next.startsAt);
  const hour = Temporal.Instant.fromEpochMilliseconds(
    next.startsAt * 1000,
  ).toZonedDateTimeISO(zone).hour;
  const when = date.equals(today)
    ? hour >= 17
      ? "Tonight"
      : "Today"
    : date.equals(today.add({ days: 1 }))
      ? "Tomorrow"
      : new Intl.DateTimeFormat("en-US", {
          timeZone: zone,
          weekday: "short",
          month: "short",
          day: "numeric",
        }).format(next.startsAt * 1000);
  return {
    context: `${next.team} vs ${next.opponent} · ${when} ${clock(next.startsAt, zone)}`,
    today: date.equals(today),
  };
}

/** The apps in launcher order. */
export const APPS: AppDefinition[] = [
  {
    id: "player",
    name: APP_NAMES.player,
    route: "/apps/player",
    install: {
      name: APP_NAMES.player,
      shortName: APP_NAMES.player,
      icons: "/app-icons/player",
      themeColor: "#0f161c",
      backgroundColor: "#0f161c",
    },
    embedded: "browser",
    fallback: true,
    // Every member of a server holds it, with or without a team.
    allowed(context) {
      const teams = playing(context);
      const game = teams.length
        ? gameLine(context, teams)
        : { context: "No games yet", today: false };
      const identity = ownPlayerIdentity(
        context.sql,
        context.actor,
        context.modules.has("team"),
      );
      return { ...game, ...(identity ? { identity } : {}) };
    },
  },
  {
    id: "gameday",
    name: APP_NAMES.gameday,
    route: "/apps/gameday",
    install: {
      name: APP_NAMES.gameday,
      shortName: APP_NAMES.gameday,
      icons: "/app-icons/gameday",
      themeColor: "#0f161c",
      backgroundColor: "#0f161c",
    },
    embedded: "frame",
    // Administrators and managers without a Captain or Alternate rank get none.
    allowed(context) {
      if (!context.modules.has("team")) return null;
      const teams = ranked(context);
      if (!teams.length) return null;
      return { teams, ...gameLine(context, teams) };
    },
  },
  {
    id: "sharpening",
    name: APP_NAMES.sharpening,
    route: "/apps/sharpening",
    install: {
      name: APP_NAMES.sharpening,
      shortName: APP_NAMES.sharpening,
      icons: "/app-icons/sharpening",
      themeColor: "#0f161c",
      backgroundColor: "#0f161c",
    },
    embedded: "browser",
    allowed(context) {
      if (!context.modules.has("sharpening") || !context.access.sharpener)
        return null;
      const session = sessionToday(context);
      return {
        context: session
          ? `Session ${clock(session.startsAt, context.settings.timeZone)}`
          : WALK_IN,
        today: Boolean(session),
      };
    },
  },
  {
    id: "dashboard",
    name: APP_NAMES.dashboard,
    route: "/dashboard",
    embedded: "browser",
    // Every tier above a plain member opens the dashboard, as the pages themselves admit.
    allowed({ access }) {
      if (access.tier === "member") return null;
      return {
        context: access.tier[0]?.toUpperCase() + access.tier.slice(1),
        today: false,
      };
    },
  },
];

export type AppGrants = {
  apps: { id: AppId; grant: AppGrant }[];
};

/** Staff apps share the member's team context. Managers without a roster can see the server's teams. */
function staffTeams({ sql, actor, access }: AppContext): AppTeam[] {
  const memberships = registrationTeams(
    sql,
    savedRegistration(sql, actor.id)?.person_id,
    actor.roles,
  );
  if (!memberships.length && !access.manager) return [];
  const ids = new Set(memberships.map((team) => team.id));
  return sql
    .exec<{ id: string; name: string; logo_emoji_id: string | null }>(
      "SELECT id, name, logo_emoji_id FROM teams WHERE archived_at IS NULL ORDER BY name, id",
    )
    .toArray()
    .filter((team) => !ids.size || ids.has(team.id))
    .map((team) => ({
      id: team.id,
      name: team.name,
      logo: teamLogoPath(team.logo_emoji_id),
    }));
}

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
  const staff = apps.filter(
    (app) => app.id === "dashboard" || app.id === "sharpening",
  );
  if (staff.length && context.modules.has("team")) {
    try {
      const teams = staffTeams(context);
      if (teams.length) for (const app of staff) app.grant.teams = teams;
    } catch (error) {
      // Missing team data must never revoke access to a staff app.
      console.error(
        JSON.stringify({ event: "staff_teams_failed", error: String(error) }),
      );
    }
  }
  return { apps };
}
