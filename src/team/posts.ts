import { Temporal } from "@js-temporal/polyfill";
import { enqueueNotice } from "../core/delivery";
import type { Core, Post, PostKind } from "../core/module";
import { moduleOn, modulesOf } from "../core/module-registry";
import { quietSpan } from "../core/quiet-hours";
import { resultWords } from "../core/results";
import { teamPostChannel } from "../core/slots";
import { gamePicture, movedPicture } from "../pictures/game";
import { orWords } from "../pictures/post";
import { runningLateOpen } from "../player/games";
import type { AllowedMentions, Message } from "../protocol";
import { DEFAULT_TIMEZONE } from "../zones";
import { currentCa } from "./alerts";
import { standIn } from "./captain/handover-store";
import {
  type CardGame,
  lineupLines,
  markPerson,
  publishedShown,
  versus,
} from "./card";
import { cardPostId } from "./card-post";
import { resultGame } from "./result";
import { readRoster } from "./roster";
import { gameSettings } from "./settings";
import { deletedTwice } from "./ticket/answers";
import { calledOffTicket } from "./ticket/changed";
import { finalTicket } from "./ticket/final";
import {
  mergeUnsent,
  NIGHT_STATES,
  nightTicket,
  splitTicket,
  weekLine,
} from "./ticket/night";
import {
  forgetPost,
  isForum,
  isForumPost,
  keptPost,
  renameDue,
  type Tag,
} from "./ticket/room";
import {
  editedUntil,
  isFull,
  isNight,
  ticketEdges,
  ticketFacts,
  ticketState,
} from "./ticket/state";
import { clock, dayClock, gameDayFrom, sameEvening } from "./ticket/times";
import { weekTicket } from "./ticket/week";
import { quietAdjust } from "./timing";
import { whoIsIn } from "./whos-in";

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

/** The card goes up in the morning, never at the hour the game is played. */
const OPEN_HOUR = 9;

/** When the card opens: 9:00 AM open_days before the game, but not before the team's previous game ended (8.4). */
function openAt(
  sql: Pick<SqlStorage, "exec">,
  game: GameTimes,
  timeZone: string,
): number {
  const days = gameSettings(sql, game.team_id).open_days;
  const morning = Temporal.Instant.fromEpochMilliseconds(game.starts_at * 1000)
    .toZonedDateTimeISO(timeZone)
    .subtract({ days })
    .with({ hour: OPEN_HOUR, minute: 0, second: 0 });
  return Math.max(
    morning.epochMilliseconds / 1000,
    previousEnd(sql, game) ?? 0,
  );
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
    Math.max(openAt(sql, game, time.timeZone), notBefore),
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
 * Unpublished cards follow their team's resolved channel: a team that sets,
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
         AND p.id = 'game:' || g.id || ':card'`,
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

/** The ticket's facts; lines that went out in quiet hours count from their end, when the new ticket may go. */
function factsOf(
  core: Core,
  game: Parameters<typeof ticketFacts>[1],
  now?: number,
) {
  const facts = ticketFacts(core.storage.sql, game, now);
  const quiet = quietTimes(core);
  const { linesOut, startsAt, timeZone } = facts;
  // Within half a day of the game nothing waits (`waitsUntil`).
  if (!quiet || linesOut === null || startsAt - linesOut <= 12 * 3600)
    return facts;
  const { quietStart, quietEnd } = quiet.team;
  const morning = quietSpan(linesOut, timeZone, quietStart, quietEnd)?.end;
  return morning ? { ...facts, linesOut: morning } : facts;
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
    const opens = openAt(core.storage.sql, game, time.timeZone);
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

/** A game's card sent now instead of when it opens. False when the game has no card to send. */
export function postGameNow(core: Core, gameId: string, now: number): boolean {
  const game = candidates(core, now).find((one) => one.id === gameId);
  if (!game?.channel_id) return false;
  const { sql } = core.storage;
  sql.exec(
    "INSERT OR IGNORE INTO posts (id, kind, channel_id, expires_at, publish_at, next_attempt, module, subject) VALUES (?, ?, ?, ?, ?, 0, ?, ?)",
    cardPostId(game.id),
    KIND,
    game.channel_id,
    game.starts_at * 1000,
    now * 1000,
    TEAM_KEY,
    game.id,
  );
  return (
    sql.exec(
      "UPDATE posts SET active = 1, publish_at = ?, next_attempt = 0, channel_id = ?, revision = revision + 1 WHERE id = ? AND message_id IS NULL AND last_error IS NULL",
      now * 1000,
      game.channel_id,
      cardPostId(game.id),
    ).rowsWritten > 0
  );
}

/** Epoch ms of the next planning: when the earliest unplanned card comes within the horizon; none when teams are not on. */
export function nextPlanning(core: Core, now: number): number[] {
  const time = quietTimes(core);
  if (!time) return [];
  let next = Infinity;
  for (const game of candidates(core, now)) {
    if (game.planned || !game.channel_id) continue;
    // A card already within the horizon is due now, never in the past.
    next = Math.min(
      next,
      Math.max(now, openAt(core.storage.sql, game, time.timeZone) - HORIZON),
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

/** A practice is silent: it rings no role. */
const teamRoleIds = (core: Core, game: CardGame) =>
  game.kind !== "practice" &&
  gameSettings(core.storage.sql, game.team_id).ping_role
    ? core.storage.sql
        .exec<{ role_id: string }>(
          "SELECT role_id FROM team_roles WHERE team_id = ?",
          game.team_id,
        )
        .toArray()
        .map((row) => row.role_id)
    : [];

/** The ticket of a game as it is now, in whatever state that is; null for a game nobody can answer or read about. */
export function gameTicket(
  core: Core,
  game: CardGame,
  now: number,
  /** The message is new, so it names the roles it rings. */
  ring = false,
): Message | null {
  const { sql } = core.storage;
  const facts = factsOf(core, game, now);
  const state = ticketState(facts, now);
  if (state === "cancelled" || state === "postponed")
    return calledOffTicket(core, game, now);
  if (state === "final" || state === "sheet") return finalTicket(core, game);
  if (isNight(facts, now) && NIGHT_STATES.has(state))
    return nightTicket(core, game, facts, state, now);
  const roster = readRoster(sql, game.id);
  return weekTicket({
    game,
    state,
    full: isFull(facts),
    was: facts.moved?.from,
    rinkWas: facts.rinkWas === game.rink ? undefined : facts.rinkWas,
    who: whoIsIn(sql, game.id, ""),
    lines:
      roster?.state === "published"
        ? lineupLines(publishedShown(roster), markPerson(core, game.team_id))
        : undefined,
    face: orWords(() =>
      state === "moved_time" &&
      sameEvening(
        facts.moved?.from ?? game.starts_at,
        game.starts_at,
        game.time_zone,
      )
        ? movedPicture(core, game)
        : state === "moved_rink" && game.rink.trim()
          ? movedPicture(core, game, game.rink.trim())
          : gamePicture(core, game),
    ),
    first: !sql
      .exec(
        "SELECT 1 FROM posts p JOIN games g ON p.id = 'game:' || g.id || ':card' WHERE p.kind = ? AND g.team_id = ? AND p.id <> ? AND p.rowid < COALESCE((SELECT rowid FROM posts WHERE id = ?), 9e18) LIMIT 1",
        KIND,
        game.team_id,
        cardPostId(game.id),
        cardPostId(game.id),
      )
      .toArray().length,
    roles: ring ? teamRoleIds(core, game) : [],
  });
}

/** The Who's in card (design 8.5): one message per game, edited in place by every answer. */
export const gameCard: PostKind = {
  ring(core, post) {
    if (
      core.storage.sql
        .exec(
          "SELECT 1 FROM posts w JOIN posts c ON c.subject = w.subject WHERE w.kind = 'game-week' AND c.id = ?",
          post.id,
        )
        .toArray().length
    )
      return "ticket.night";
    if (post.generation) return "ticket.again";
    return gameOf(core, post)?.kind === "practice"
      ? "ticket.practice"
      : "ticket.announced";
  },
  startsAt: (core, post) => gameOf(core, post)?.starts_at,
  face(core, post) {
    const game = gameOf(core, post);
    if (!game) return null;
    const now = Date.now() / 1000;
    const facts = factsOf(core, game);
    const result = resultGame(core.storage.sql, game.id);
    const played =
      result &&
      (result.status === "final" || result.status === "forfeit") &&
      result.goals_for !== null &&
      result.goals_against !== null
        ? result
        : null;
    // A team's name is written plain: a post's name takes no markup and rings nobody.
    const them = versus(game);
    let name: string | null;
    const tags: Tag[] = [];
    if (played) {
      const ours = played.goals_for as number;
      const theirs = played.goals_against as number;
      name = `${resultWords(ours, theirs, { status: played.status, decidedIn: played.decided_in })} ${them}`;
      if (ours !== theirs) tags.push(ours > theirs ? "won" : "lost");
    } else if (game.status !== "scheduled" || now >= game.ends_at) name = null;
    else {
      const room = facts.room.trim();
      name =
        room && isNight(facts, now)
          ? `${/^\d/.test(room) ? `Room ${room}` : room}, ${clock(game.starts_at, game.time_zone)} ${them}`
          : `${dayClock(game.starts_at, game.time_zone)} ${them}`;
      if (facts.needs.goalies > 0 && !facts.goalies.in) tags.push("goalie");
    }
    return { name: name ? cutName(name) : null, tags };
  },
  render(core, post) {
    const game = gameOf(core, post);
    const now = Date.now() / 1000;
    // Two weeks after the game its message stays as it is, and its buttons still answer.
    return game && now < editedUntil({ endsAt: game.ends_at })
      ? gameTicket(core, game, now, !post.message_id)
      : null;
  },
  phase(core, post) {
    const game = gameOf(core, post);
    if (!game) return "gone";
    const now = Date.now() / 1000;
    if (now >= editedUntil({ endsAt: game.ends_at })) return "kept";
    const facts = factsOf(core, game);
    const night = isNight(facts, now);
    // The night's ticket carries the day's word, which midnight changes.
    const early =
      night && now < gameDayFrom(facts.startsAt, facts.timeZone)
        ? ":tomorrow"
        : "";
    // and Running late, which the game day opens.
    const late = night && runningLateOpen(game, now) ? ":late" : "";
    // A forum post's name that had to wait is due.
    const due = isForumPost(post) && renameDue(core.storage, post.channel_id);
    const rename = due && due <= Date.now() ? ":rename" : "";
    return `${ticketState(facts, now)}${early}${late}${night ? ":night" : ""}${rename}`;
  },
  edges(core, post) {
    const game = gameOf(core, post);
    const due = isForumPost(post) && renameDue(core.storage, post.channel_id);
    return game
      ? [
          ...ticketEdges(factsOf(core, game), Date.now() / 1000).map(
            (at) => at * 1000,
          ),
          ...(due ? [due] : []),
        ]
      : [];
  },
  mentions(core, post): AllowedMentions {
    const game = gameOf(core, post);
    const roles = game ? teamRoleIds(core, game) : [];
    return roles.length ? { parse: [], roles } : { parse: [] };
  },
  deletedTwice(core, post) {
    const game = gameOf(core, post);
    const guildId = core.storage.kv.get<string>("guild-id");
    if (!game || !guildId) return;
    const { sql } = core.storage;
    const at = Date.now();
    const counted = sql
      .exec<{ status: string; n: number }>(
        "SELECT status, COUNT(*) AS n FROM availability WHERE game_id = ? GROUP BY status ORDER BY CASE status WHEN 'in' THEN 0 WHEN 'maybe' THEN 1 ELSE 2 END",
        game.id,
      )
      .toArray()
      .map((row) => `${row.n} ${row.status}`)
      .join(", ");
    const seats = currentCa(core, game.team_id);
    const now = Math.floor(at / 1000);
    // A stand-in's and the Captain's own are both queued: goneReady decides as it is sent.
    for (const discord_id of new Set(
      seats
        .filter((one) => one.rank === "captain")
        .flatMap((one) => [
          one.discordId,
          standIn(sql, game.team_id, one, seats, now).discordId,
        ]),
    ))
      enqueueNotice(core.storage, {
        id: `game:${game.id}:gone:${post.generation}:${discord_id}`,
        userId: discord_id,
        ring: "captain.gone",
        startsAt: game.starts_at,
        module: TEAM_KEY,
        at,
        message: deletedTwice(
          game,
          counted,
          `tm:dm:${guildId}:${game.id}:post-again`,
        ),
      });
  },
};

/** `game:<gameId>:gone:<generation>:<discordId>`, taken apart. */
function goneCopy(core: Core, noticeId: string) {
  const parts = noticeId.split(":");
  const userId = parts.pop() as string;
  const stem = parts.join(":");
  const gameId = stem.slice("game:".length, stem.lastIndexOf(":gone:"));
  const team = core.storage.sql
    .exec<{ team_id: string }>("SELECT team_id FROM games WHERE id = ?", gameId)
    .toArray()[0];
  const seats = team ? currentCa(core, team.team_id) : [];
  const now = Math.floor(Date.now() / 1000);
  return {
    stem,
    seats,
    me: seats.find((seat) => seat.discordId === userId),
    to: (seat: (typeof seats)[number]) =>
      standIn(core.storage.sql, team?.team_id as string, seat, seats, now),
  };
}

/** The Captain's copy waits while the stand-in's is queued, and goes if that one never does. */
export function goneReady(
  core: Core,
  noticeId: string,
): "send" | "drop" | "wait" {
  const { sql } = core.storage;
  const { stem, me, to } = goneCopy(core, noticeId);
  if (
    !me ||
    !sql.exec("SELECT 1 FROM notices WHERE id = ?", noticeId).toArray()[0]
  )
    return "drop";
  const theirs = sql
    .exec<{ at: number }>(
      "SELECT next_attempt AS at FROM notices WHERE id = ? AND id != ?",
      `${stem}:${to(me).discordId}`,
      noticeId,
    )
    .toArray()[0];
  if (!theirs) return "send";
  sql.exec(
    "UPDATE notices SET next_attempt = ? WHERE id = ?",
    Math.max(theirs.at, Date.now()) + 60_000,
    noticeId,
  );
  return "wait";
}

/** The stand-in's copy went out: those kept for it are not needed. */
export function goneSent(core: Core, noticeId: string) {
  const { stem, seats, me, to } = goneCopy(core, noticeId);
  for (const seat of seats)
    if (seat !== me && to(seat) === me)
      core.storage.sql.exec(
        "DELETE FROM notices WHERE id = ?",
        `${stem}:${seat.discordId}`,
      );
}

export const gameWeek = weekLine(
  (core, post) => gameOf(core, post),
  (core, game) => factsOf(core, game),
  (game) => editedUntil({ endsAt: game.ends_at }),
);

/** Sends again, as tonight's, each ticket whose night has come; runs before the posts of a pass are chosen. */
export function nightfall(core: Core, now: number) {
  for (const post of core.storage.sql
    .exec<Post>(
      "SELECT * FROM posts WHERE module = 'team' AND kind = ? AND active = 1 AND message_id IS NOT NULL AND published_phase NOT LIKE '%:night'",
      KIND,
    )
    .toArray()) {
    const game = gameOf(core, post);
    // A forum post is the night's own place already: it is never split from a week line.
    if (game && !isForumPost(post))
      splitTicket(core, game, factsOf(core, game), now);
  }
  mergeUnsent(core);
}

/** Puts a ticket that was deleted twice back in its channel. One that stands is left alone. */
export const postAgain = (sql: Pick<SqlStorage, "exec">, gameId: string) =>
  sql.exec(
    "UPDATE posts SET active = 1, lost = 0, message_id = NULL, generation = generation + 1, published_revision = -1, attempts = 0, next_attempt = 0, last_error = NULL WHERE id = ? AND active = 0 AND lost > 1",
    cardPostId(gameId),
  ).rowsWritten > 0;

/** A post's name and tags in a forum: its own, else those of the game it is about. */
export function forumFace(
  core: Pick<Core, "storage">,
  kind: PostKind,
  post: Post,
) {
  const face = kind.face
    ? kind.face(core, post)
    : post.subject
      ? gameCard.face?.(core, { ...post, id: cardPostId(post.subject) })
      : null;
  return { name: face?.name ?? "Game", tags: face?.tags ?? [] };
}

/** Where a forum post's game is posted now. */
export function forumHome(core: Core, post: Post): string {
  const game = gameOf(core, post);
  return (
    (game && teamPostChannel(core, game.team_id)?.channelId) ??
    keptPost(core.storage, post.channel_id)?.forum ??
    post.channel_id
  );
}

/**
 * Moves a team post before it is sent where a forum asks for it, and says whether it did; the next pass sends.
 * A ticket whose channel is another one now is posted there. What else a game says goes into the game's post.
 */
export function forumMove(core: Core, post: Post): boolean {
  if (post.module !== "team") return false;
  const { sql } = core.storage;
  if (isForumPost(post)) {
    const kept = keptPost(core.storage, post.channel_id);
    if (post.kind !== KIND || !kept) return false;
    const home = forumHome(core, post);
    if (home === kept.forum) return false;
    sql.exec(
      "UPDATE posts SET channel_id = ?, message_id = NULL, generation = generation + 1, published_revision = -1, sent_hash = NULL, send_channel = NULL, attempts = 0, next_attempt = 0 WHERE id = ?",
      home,
      post.id,
    );
    forgetPost(core.storage, post.channel_id);
    return true;
  }
  if (post.kind === KIND || post.message_id || !post.subject) return false;
  if (!isForum(core.storage, post.channel_id)) return false;
  const card = sql
    .exec<{ channel_id: string; message_id: string | null }>(
      "SELECT channel_id, message_id FROM posts WHERE id = ? AND active = 1",
      cardPostId(post.subject),
    )
    .toArray()[0];
  if (!card) return false;
  if (
    isForumPost(card) &&
    keptPost(core.storage, card.channel_id)?.forum === post.channel_id
  )
    sql.exec(
      "UPDATE posts SET channel_id = ? WHERE id = ?",
      card.channel_id,
      post.id,
    );
  // The game's post is about to open: wait for it.
  else if (!card.message_id && card.channel_id === post.channel_id)
    sql.exec(
      "UPDATE posts SET next_attempt = ? WHERE id = ?",
      Date.now() + 60_000,
      post.id,
    );
  else return false;
  return true;
}

/** A post's name is at most 100 long; a sign made of several code units goes whole or not at all. */
function cutName(name: string) {
  let cut = "";
  for (const { segment } of new Intl.Segmenter().segment(name)) {
    if (cut.length + segment.length > 100) break;
    cut += segment;
  }
  return cut.trimEnd();
}
