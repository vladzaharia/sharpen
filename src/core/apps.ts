import { WALK_IN } from "../copy";
import {
  ownPlayerIdentity,
  type PlayerIdentity,
  registrationTeams,
  savedRegistration,
} from "../player/registration";
import { workEndsAt } from "../session-state";
import type { Actor, Settings } from "../settings";
import { noReply } from "../team/availability";
import { type CardGame, gameName } from "../team/card";
import { cardOpensAt } from "../team/posts";
import { effectiveRank } from "../team/ranks";
import { type MarkRow, teamMark } from "../team/team-marks";
import { NAMED_PEOPLE, teamMemberIds } from "../team/whos-in";
import type { Access } from "./access";
import { installFor } from "./app-head";
import { APP_NAMES, type AppId } from "./app-names";
import { clock, gameDateTime, gameDay } from "./game-clock";

export type { AppId } from "./app-names";
export type AppTeam = ReturnType<typeof teamMark>;
/** What a server grants one person in one app. */
export type AppGrant = {
  identity?: PlayerIdentity;
  teams?: AppTeam[];
  /** The app row’s context, empty when no detail is known. */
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
  /** Only who holds what is wanted: the lines that cost their own reads are left out. */
  brief?: boolean;
  /** How many things the office's home lists under Needs attention for this person. */
  toFix?: number;
}
export interface AppDefinition {
  id: AppId;
  name: string;
  route: string;
  /** How the Activity opens it: in its frame, or in the browser. */
  embedded: "frame" | "browser";
  /** Where sign-in lands a person with no other app. It does not count toward the one-app rule. */
  fallback?: true;
  install: ReturnType<typeof installFor>;
  allowed(context: AppContext): AppGrant | null;
}

/** The first session from today on whose work window has not closed. */
function nextSession({ sql, settings, now }: AppContext) {
  const day = gameDateTime(now, settings.timeZone).startOfDay();
  return sql
    .exec<{
      id: string;
      startsAt: number;
      capacity: number | null;
      slot: number | null;
    }>(
      `SELECT id, json_extract(config, '$.startsAt') AS startsAt, json_extract(config, '$.capacity') AS capacity,
        json_extract(config, '$.slotMinutes') AS slot FROM sessions
        WHERE json_extract(config, '$.startsAt') >= ?
        AND COALESCE(json_extract(config, '$.cancelled'), 0) = 0 ORDER BY startsAt LIMIT 20`,
      Math.floor(day.epochMilliseconds / 1000),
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

/** The pairs still to sharpen at a session, and the booked players' first game later that day. */
function pairsBefore(
  { sql, settings, modules }: AppContext,
  session: { id: string; startsAt: number },
) {
  if (!modules.has("team")) return;
  const waiting = sql
    .exec<{ person: string | null }>(
      `SELECT profiles.person_id AS person FROM reservations
        LEFT JOIN profiles ON profiles.discord_id = reservations.user_id
        WHERE session_id = ? AND completed_at IS NULL`,
      session.id,
    )
    .toArray();
  const booked = new Set(waiting.map((row) => row.person));
  if (!booked.size) return;
  // Only the booked players' own teams: a sharpener never learns another team's opponent.
  const teams = sql
    .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
    .toArray()
    .filter(({ id }) =>
      teamMemberIds(sql, id).some((person) => booked.has(person)),
    );
  if (!teams.length) return;
  const game = sql
    .exec<CardGame & { starts_at: number }>(
      `SELECT games.*, teams.name AS team_name FROM games JOIN teams ON teams.id = games.team_id
        WHERE games.team_id IN (${teams.map(() => "?").join(",")}) AND games.archived_at IS NULL
        AND games.status = 'scheduled' AND games.starts_at >= ?
        ORDER BY games.starts_at, games.opponent LIMIT 1`,
      ...teams.map((team) => team.id),
      session.startsAt,
    )
    .toArray()[0];
  if (!game) return;
  const day = (seconds: number) =>
    gameDateTime(seconds, settings.timeZone).toPlainDate();
  if (!day(game.starts_at).equals(day(session.startsAt))) return;
  // A web line, so the name carries no Markdown escapes.
  const name = game.opponent || gameName(game, (text) => text);
  return `${plural(waiting.length, "pair")} before ${name}`;
}

/** Who still owes an answer on the first open card of the teams this person leads. */
function replyLine({ sql, settings, now }: AppContext, teams: AppTeam[]) {
  const time = {
    timeZone: settings.timeZone,
    team: {
      quietStart: settings.team?.quietStart ?? "22:00",
      quietEnd: settings.team?.quietEnd ?? "08:00",
    },
  };
  const game = sql
    .exec<{ id: string; team: string; startsAt: number }>(
      `SELECT id, team_id AS team, starts_at AS startsAt FROM games WHERE team_id IN (${teams.map(() => "?").join(",")})
        AND archived_at IS NULL AND status = 'scheduled' AND starts_at > ?
        ORDER BY starts_at LIMIT 20`,
      ...teams.map((team) => team.id),
      now,
    )
    .toArray()
    .find(
      (row) =>
        cardOpensAt(
          sql,
          { team_id: row.team, starts_at: row.startsAt },
          time,
        ) <= now,
    );
  if (!game) return;
  const silent = noReply(sql, game.id, teamMemberIds(sql, game.team));
  if (!silent[0]) return;
  const lead =
    teams.length > 1
      ? `${teams.find((team) => team.id === game.team)?.name} · `
      : "";
  if (silent.length > 1) return `${lead}${silent.length} have not replied`;
  const name = sql
    .exec<{ name: string }>(`${NAMED_PEOPLE} WHERE people.id = ?`, silent[0])
    .toArray()[0]?.name;
  return `${lead}${name?.split(" ")[0] || "Player"} has not replied`;
}

/** Use the same team access for the launcher and the app it opens. */
function ranked(context: AppContext, leadersOnly = true): AppTeam[] {
  const { sql, settings, actor } = context;
  const person = sql
    .exec<{ person_id: string }>(
      "SELECT person_id FROM profiles WHERE discord_id = ?",
      actor.id,
    )
    .toArray()[0]?.person_id;
  if (!person) return [];
  return sql
    .exec<MarkRow>(
      "SELECT id, name, logo_emoji_id, label_color, jerseys FROM teams WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE",
    )
    .toArray()
    .filter((team) => {
      const rank = effectiveRank(sql, settings, person, team.id, actor.roles);
      return leadersOnly
        ? rank === "captain" || rank === "alternate"
        : rank !== null;
    })
    .map(teamMark);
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
        AND games.status = 'scheduled' AND games.ends_at >= ?
        ORDER BY games.starts_at, teams.name COLLATE NOCASE LIMIT 20`,
      ...teams.map((team) => team.id),
      now,
    )
    .toArray();
  const next = games[0];
  if (!next) return { context: names, today: false };
  const zone = settings.timeZone;
  const day = (seconds: number) => gameDateTime(seconds, zone).toPlainDate();
  const today = day(now);
  const onToday = games.filter((game) => day(game.startsAt).equals(today));
  if (onToday.length > 1)
    return {
      context: `${[...new Set(onToday.map((game) => game.team))].join(" · ")} · ${plural(onToday.length, "game")} today`,
      today: true,
    };
  const when = gameDay(next.startsAt, now, zone, "context");
  return {
    context: `${next.team} vs ${next.opponent} · ${when} ${clock(next.startsAt, zone, "context")}`,
    today: day(next.startsAt).equals(today),
  };
}

/** The apps in launcher order. */
export const APPS: AppDefinition[] = [
  {
    id: "player",
    name: APP_NAMES.player,
    route: "/apps/player",
    install: installFor("player"),
    embedded: "browser",
    fallback: true,
    // Every member of a server holds it, with or without a team.
    allowed(context) {
      const teams = context.modules.has("team") ? ranked(context, false) : [];
      // An unranked player may still have a sub invitation or have accepted one.
      const game = teams.length
        ? gameLine(context, teams)
        : { context: "", today: false };
      const identity = ownPlayerIdentity(
        context.sql,
        context.actor,
        context.modules.has("team"),
        context.now,
      );
      return { ...game, ...(identity ? { identity } : {}) };
    },
  },
  {
    id: "gameday",
    name: APP_NAMES.gameday,
    route: "/apps/gameday",
    install: installFor("gameday"),
    embedded: "frame",
    // Administrators and managers without a Captain or Alternate rank get none.
    allowed(context) {
      if (!context.modules.has("team")) return null;
      const teams = ranked(context);
      if (!teams.length) return null;
      const line = gameLine(context, teams);
      return {
        teams,
        ...line,
        context:
          (context.brief ? undefined : replyLine(context, teams)) ??
          line.context,
      };
    },
  },
  {
    id: "sharpening",
    name: APP_NAMES.sharpening,
    route: "/apps/sharpening",
    install: installFor("sharpening"),
    embedded: "browser",
    allowed(context) {
      if (!context.modules.has("sharpening") || !context.access.sharpener)
        return null;
      const { timeZone } = context.settings;
      const day = (seconds: number) =>
        gameDateTime(seconds, timeZone).toPlainDate();
      const next = nextSession(context);
      const today = !!next && day(next.startsAt).equals(day(context.now));
      return {
        context:
          (next && !context.brief ? pairsBefore(context, next) : undefined) ??
          (today
            ? `Session ${clock(next.startsAt, timeZone, "context")}`
            : WALK_IN),
        today,
      };
    },
  },
  {
    id: "dashboard",
    name: APP_NAMES.dashboard,
    route: "/dashboard",
    install: installFor("dashboard"),
    embedded: "browser",
    // Every tier above a plain member opens the dashboard, as the pages themselves admit.
    allowed({ access, toFix }) {
      if (access.tier === "member") return null;
      return {
        context: toFix
          ? `${toFix} to fix`
          : access.tier[0]?.toUpperCase() + access.tier.slice(1),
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
    .exec<MarkRow>(
      "SELECT id, name, logo_emoji_id, label_color, jerseys FROM teams WHERE archived_at IS NULL ORDER BY name, id",
    )
    .toArray()
    .filter((team) => !ids.size || ids.has(team.id))
    .map(teamMark);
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
