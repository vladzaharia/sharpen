import type { Core, Post, PostKind } from "../core/module";
import { moduleOn, modulesOf } from "../core/module-registry";
import { teamPostChannel } from "../core/slots";
import { gamePicture, withPicture } from "../pictures/game";
import { orWords } from "../pictures/post";
import type { AllowedMentions } from "../protocol";
import { DEFAULT_TIMEZONE } from "../zones";
import {
  type CardGame,
  calledOffCard,
  cardMessage,
  MOVED_SECONDS,
} from "./card";
import { cardPostId } from "./card-post";
import { finalCard } from "./result";
import { gameSettings } from "./settings";
import { quietAdjust } from "./timing";

const DAY = 24 * 60 * 60;
/** A card is planned this long before it opens, like `session_series` (design 8.4). */
const HORIZON = 2 * DAY;
/** The latest a card may wait for quiet hours to end: an hour before the game. */
const LATEST_BEFORE = 60 * 60;
const TEAM_KEY = "team";
const KIND = "game-card";

export { cardPostId };

type Settings = {
  timeZone?: string;
  team?: { quietStart?: string; quietEnd?: string };
};
export const settingsOf = (core: Core) =>
  core.storage.kv.get<Settings>("settings");

type Candidate = {
  id: string;
  team_id: string;
  channel_id: string | null;
  starts_at: number;
  planned: number;
};

/** The one rule behind every notice of a team: a league game's season has been started (a manual game has none). Alias `g` is the game. */
const SEASON_STARTED = `(g.season_ref IS NULL OR EXISTS (
  SELECT 1 FROM league_seasons s
  WHERE s.provider = g.provider AND s.league_ref = g.league_ref AND s.season_ref = g.season_ref AND s.started_at IS NOT NULL AND s.removed_at IS NULL
    AND (s.restored_at IS NULL OR g.ends_at > s.restored_at)))`;

/** Whether a game's season has started: no card, nudge, game-day DM or alert goes out for it before. */
export function gameSeasonStarted(
  sql: Pick<SqlStorage, "exec">,
  gameId: string,
): boolean {
  return (
    sql
      .exec(
        `SELECT 1 FROM games g WHERE g.id = ? AND ${SEASON_STARTED}`,
        gameId,
      )
      .toArray().length > 0
  );
}

/** Whether a league season has started, by its ids. */
export function seasonStarted(
  sql: Pick<SqlStorage, "exec">,
  provider: string,
  league: string,
  season: string,
): boolean {
  return (
    sql
      .exec(
        "SELECT 1 FROM league_seasons WHERE provider = ? AND league_ref = ? AND season_ref = ? AND started_at IS NOT NULL AND removed_at IS NULL",
        provider,
        league,
        season,
      )
      .toArray().length > 0
  );
}

/**
 * Games that meet design 7.3 apart from the team switch and the channel: the season
 * started or the game is manual, it is scheduled, not archived, without
 * a time issue, and its team is not archived. Games already started are not candidates.
 */
export function candidates(core: Core, now: number): Candidate[] {
  return core.storage.sql
    .exec<Candidate>(
      `SELECT g.id, g.team_id, g.starts_at,
         EXISTS (SELECT 1 FROM posts WHERE posts.id = 'game:' || g.id || ':card') AS planned
       FROM games g JOIN teams t ON t.id = g.team_id
       WHERE g.status = 'scheduled' AND g.archived_at IS NULL AND g.time_issue IS NULL
         AND g.starts_at > ? AND t.archived_at IS NULL
         AND ${SEASON_STARTED}`,
      now,
    )
    .toArray()
    .map((game) => ({
      ...game,
      channel_id: teamPostChannel(core, game.team_id)?.channelId ?? null,
    }));
}

/** The end of the team's previous game that is not called off, the planner's rule. */
const previousEnd = (sql: Pick<SqlStorage, "exec">, game: GameTimes) =>
  sql
    .exec<{ ends_at: number | null }>(
      "SELECT MAX(ends_at) AS ends_at FROM games WHERE team_id = ? AND starts_at < ? AND status NOT IN ('cancelled', 'postponed')",
      game.team_id,
      game.starts_at,
    )
    .one().ends_at;

type GameTimes = { team_id: string; starts_at: number };
type QuietTimes = {
  timeZone: string;
  team: { quietStart: string; quietEnd: string };
};

/** When the card opens: open_days before the game, but not before the team's previous game ended (8.4). */
function openAt(sql: Pick<SqlStorage, "exec">, game: GameTimes): number {
  const days = gameSettings(sql, game.team_id).open_days;
  return Math.max(game.starts_at - days * DAY, previousEnd(sql, game) ?? 0);
}

/**
 * When a game's Who's in card goes out (8.4): the open time, quiet hours
 * included. The planner, the Game page and the Messages panel all call this;
 * `notBefore` is the planner's clock, so a card already open waits only for
 * quiet hours to end.
 */
export function cardOpensAt(
  sql: Pick<SqlStorage, "exec">,
  game: GameTimes,
  time: QuietTimes,
  notBefore = 0,
): number {
  return quietAdjust(
    Math.max(openAt(sql, game), notBefore),
    game.starts_at - LATEST_BEFORE,
    time.timeZone,
    time.team.quietStart,
    time.team.quietEnd,
  );
}

/** The zone and quiet hours of a server with Teams on; undefined while it is off. */
export function quietTimes(core: Core): QuietTimes | undefined {
  return moduleOn(modulesOf(core.storage), "team")
    ? storedQuietTimes(core)
    : undefined;
}

/** The stored zone and quiet hours, on or off: what turning Teams on will keep to. */
function storedQuietTimes(core: Core): QuietTimes {
  const settings = settingsOf(core);
  return {
    timeZone: settings?.timeZone ?? DEFAULT_TIMEZONE,
    team: {
      quietStart: settings?.team?.quietStart ?? "22:00",
      quietEnd: settings?.team?.quietEnd ?? "08:00",
    },
  };
}

/**
 * Unpublished card and result posts follow their team's resolved channel: a team that sets,
 * changes or clears its channel, or a server that changes its Game posts or Announcements
 * channel, moves only the posts of the teams that channel serves. A post goes through its
 * game to its team (posts have no team column). A team with nowhere to post has its unpublished
 * posts stopped; sent posts stay where they are.
 */
export function followChannels(core: Core) {
  const sql = core.storage.sql;
  // A server whose Teams module never created its tables has no game posts.
  if (
    !sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'games'").toArray()
      .length
  )
    return;
  const resolved = new Map<string, string | undefined>();
  const channelOf = (teamId: string) => {
    if (!resolved.has(teamId))
      resolved.set(teamId, teamPostChannel(core, teamId)?.channelId);
    return resolved.get(teamId);
  };
  for (const post of sql
    .exec<{ id: string; channel_id: string; team_id: string }>(
      `SELECT p.id, p.channel_id, g.team_id FROM posts p JOIN games g ON g.id = p.subject
       WHERE p.module = ? AND p.active = 1 AND p.message_id IS NULL
         AND (p.id = 'game:' || g.id || ':card' OR p.id = 'game:' || g.id || ':result')`,
      TEAM_KEY,
    )
    .toArray()) {
    const to = channelOf(post.team_id);
    if (to === post.channel_id) continue;
    if (to)
      sql.exec(
        "UPDATE posts SET channel_id = ?, revision = revision + 1 WHERE id = ?",
        to,
        post.id,
      );
    else sql.exec("UPDATE posts SET active = 0 WHERE id = ?", post.id);
  }
}

/**
 * Creates the card post of every eligible game whose open time is within two
 * days (design 7.3, 8.4). Safe to run again: a game with a post row is skipped,
 * and a row that was retired before it posted comes back only when nothing
 * failed. `now` is epoch seconds. Returns the number of rows created.
 */
export function planGamePosts(core: Core, now: number): number {
  followChannels(core);
  const time = quietTimes(core);
  if (!time) return 0;
  let created = 0;
  for (const game of candidates(core, now)) {
    if (!game.channel_id) continue;
    const opens = openAt(core.storage.sql, game);
    if (opens - now > HORIZON) continue;
    if (game.planned) {
      core.storage.sql.exec(
        "UPDATE posts SET active = 1, channel_id = ?, revision = revision + 1 WHERE id = ? AND active = 0 AND message_id IS NULL AND last_error IS NULL",
        game.channel_id,
        cardPostId(game.id),
      );
      continue;
    }
    const at = Math.max(cardOpensAt(core.storage.sql, game, time, now), now);
    core.storage.sql.exec(
      "INSERT OR IGNORE INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject) VALUES (?, ?, ?, ?, ?, 0, ?, ?)",
      cardPostId(game.id),
      KIND,
      game.channel_id,
      game.starts_at * 1000,
      at * 1000,
      TEAM_KEY,
      game.id,
    );
    created++;
  }
  return created;
}

/** Epoch ms of the next planning: when the earliest unplanned card comes within the horizon; none when teams are not on. */
export function nextPlanning(core: Core, now: number): number[] {
  if (!moduleOn(modulesOf(core.storage), "team")) return [];
  let next = Infinity;
  for (const game of candidates(core, now)) {
    if (game.planned || !game.channel_id) continue;
    // A card already within the horizon is due now, never in the past.
    next = Math.min(
      next,
      Math.max(now, openAt(core.storage.sql, game) - HORIZON),
    );
  }
  return Number.isFinite(next) ? [next * 1000] : [];
}

export type TurnOnCounts = {
  games: number;
  teams: number;
  posts: number;
  channels: number;
  /** Posts the planner sends the moment Teams is on. */
  now: number;
};

/** What Turn on Teams will start (design 7.2, step 5), counted from the planner's own rules. */
export function turnOnCounts(core: Core, now: number): TurnOnCounts {
  const all = candidates(core, now);
  const teams = new Set(all.map((game) => game.team_id));
  const posting = all.filter((game) => game.channel_id);
  const time = storedQuietTimes(core);
  const { sql } = core.storage;
  // A card planned before keeps its row: it goes again only while unsent.
  const held = new Set(
    sql
      .exec<{ id: string }>(
        "SELECT id FROM posts WHERE kind = ? AND (message_id IS NOT NULL OR last_error IS NOT NULL OR publish_at > ?)",
        KIND,
        now * 1000,
      )
      .toArray()
      .map((post) => post.id),
  );
  return {
    games: all.length,
    teams: teams.size,
    posts: posting.length,
    channels: new Set(posting.map((game) => game.channel_id)).size,
    now: posting.filter((game) =>
      game.planned
        ? !held.has(cardPostId(game.id))
        : cardOpensAt(sql, game, time, now) <= now,
    ).length,
  };
}

const gameOf = (core: Core, post: Post): CardGame | undefined =>
  core.storage.sql
    .exec<CardGame>(
      "SELECT games.*, teams.name AS team_name, teams.logo_emoji_id, teams.logo_emoji_name FROM games JOIN teams ON teams.id = games.team_id WHERE games.id = ?",
      post.id.split(":")[1] ?? "",
    )
    .toArray()[0];

/** When a posted card stops showing the Moved line (epoch seconds; 0 when it never moved). */
const movedLineUntil = (game: CardGame) =>
  game.moved_at && game.previous_starts_at ? game.moved_at + MOVED_SECONDS : 0;

const calledOff = (game: CardGame) =>
  game.status === "cancelled" || game.status === "postponed";

/** The Who's in card (design 8.5): one message per game, edited in place by every answer. */
export const gameCard: PostKind = {
  ring(core, post) {
    if (post.generation) return "ticket.again";
    return gameOf(core, post)?.kind === "practice"
      ? "ticket.practice"
      : "ticket.announced";
  },
  startsAt: (core, post) => gameOf(core, post)?.starts_at,
  render(core, post) {
    const game = gameOf(core, post);
    if (!game) return null;
    if (calledOff(game)) return calledOffCard(core, game);
    if (game.status === "final" || game.status === "forfeit")
      return finalCard(core, game);
    if (game.status !== "scheduled") return null;
    const card = cardMessage(core, game, Date.now() / 1000, { logo: false });
    return withPicture(
      card,
      orWords(() => gamePicture(core, game)),
    );
  },
  phase(core, post) {
    const game = gameOf(core, post);
    if (game && calledOff(game)) return "called-off";
    if (game && (game.status === "final" || game.status === "forfeit"))
      return "final";
    const now = Date.now() / 1000;
    const moved = game ? movedLineUntil(game) > now : false;
    return `${game && now >= game.starts_at ? "closed" : "open"}${moved ? ":moved" : ""}`;
  },
  edges(core, post) {
    const game = gameOf(core, post);
    if (!game || calledOff(game)) return [];
    const at = [game.starts_at, movedLineUntil(game)].map((s) => s * 1000);
    return at.filter((ms) => ms > Date.now());
  },
  mentions(core, post): AllowedMentions {
    const game = gameOf(core, post);
    const roles =
      game && gameSettings(core.storage.sql, game.team_id).ping_role
        ? core.storage.sql
            .exec<{ role_id: string }>(
              "SELECT role_id FROM team_roles WHERE team_id = ?",
              game.team_id,
            )
            .toArray()
            .map((row) => row.role_id)
        : [];
    return roles.length ? { parse: [], roles } : { parse: [] };
  },
};
