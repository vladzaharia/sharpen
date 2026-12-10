import { Temporal } from "@js-temporal/polyfill";
import { lockerRoomName, NO_SHOW } from "../copy";
import type { Core } from "../core/module";
import { InputError } from "../errors";
import { type AnswerRow, isLate, leavesEarly } from "../team/availability";
import {
  type CardGame,
  GAME_SQL,
  MOVED_SECONDS,
  opponentLogoPath,
} from "../team/card";
import { spotLine } from "../team/dm-messages";
import { dutiesHeldBy, gameDuties } from "../team/duties";
import { answersOf, clashingGames } from "../team/my-games";
import { placeLine } from "../team/place";
import type { Rank } from "../team/ranks";
import {
  mvpNames,
  RESULT_WAIT,
  resultSummary,
  scoreWords,
} from "../team/result";
import { publishedSpots, type Spot } from "../team/roster";
import { gameStats, leaders } from "../team/stats";
import { benchCount, waitingFor, waitlistPlace } from "../team/waitlist";
import { people, whoIsIn } from "../team/whos-in";
import { openOffers } from "./sharpening";
import type {
  GameDayFlag,
  GameState,
  GamesSegment,
  Hero,
  HeroStage,
  MyAnswer,
  PlayerAsk,
  PlayerGame,
  PlayerGameRow,
  PlayerGames,
  PlayerTeam,
} from "./views";

type Sql = SqlStorage;

/** Who is asking and when: every read takes one. `rank` is the viewer's rank on a team, used only to set `gameDay`. */
export type PlayerCtx = {
  core: Core;
  /** The viewer's Discord id, the key Ice times picks are stored under. */
  actorId: string;
  actorName: string;
  sql: Sql;
  personId: string | undefined;
  rank: (teamId: string) => Rank | null;
  now: number;
  /** The server's time zone, for lines with no game of their own. */
  zone: string;
};

export const DAY = 86400;
const HERO_FROM_HOUR = 6;
const WEEK_DAYS = 7;
const DIVIDER_DAYS = 30;
/** Games past this many are not read for one screen. */
const LIMIT = 60;

type Row = CardGame & {
  goals_for: number | null;
  goals_against: number | null;
  decided_in: string | null;
  result_source: string | null;
  time_zone: string;
};

/** The one field a Captain or Alternate gets, once per payload; absent for everyone else. `teamIds` are the teams the payload is about. */
export const gameDayFlag = (
  ctx: Pick<PlayerCtx, "rank">,
  teamIds: string[],
): GameDayFlag =>
  teamIds.some((id) => {
    const rank = ctx.rank(id);
    return rank === "captain" || rank === "alternate";
  })
    ? { gameDay: true }
    : {};

const isFinal = (row: Pick<Row, "status">) =>
  row.status === "final" || row.status === "forfeit";

const stateOf = (row: Row, now: number): GameState =>
  isFinal(row)
    ? "final"
    : row.status === "cancelled"
      ? "cancelled"
      : row.status === "postponed"
        ? "postponed"
        : row.starts_at <= now
          ? "started"
          : "scheduled";

/** The hero stage of a game at `now`, in the game's own time zone; null when it is not the hero (anymore). */
export function heroStage(
  row: Pick<Row, "status" | "starts_at" | "ends_at" | "time_zone">,
  now: number,
): { stage: HeroStage; until: number | null } | null {
  const zone = row.time_zone;
  const start = Temporal.Instant.fromEpochMilliseconds(
    row.starts_at * 1000,
  ).toZonedDateTimeISO(zone);
  if (isFinal(row)) {
    const until = Math.floor(
      start
        .toPlainDate()
        .add({ days: 1 })
        .toZonedDateTime({ timeZone: zone, plainTime: "12:00" })
        .epochMilliseconds / 1000,
    );
    return now < until ? { stage: "final", until } : null;
  }
  if (row.status !== "scheduled") return null;
  if (now >= row.starts_at)
    return now < Math.max(row.ends_at, row.starts_at) + RESULT_WAIT
      ? { stage: "started", until: null }
      : null;
  const today = Temporal.Instant.fromEpochMilliseconds(
    now * 1000,
  ).toZonedDateTimeISO(zone);
  const days = today
    .toPlainDate()
    .until(start.toPlainDate(), { largestUnit: "days" }).days;
  if (days === 0 && today.hour >= HERO_FROM_HOUR)
    return { stage: "day", until: null };
  return { stage: days <= WEEK_DAYS ? "week" : "far", until: null };
}

function myAnswer(row: AnswerRow): MyAnswer {
  return {
    status: row.status,
    late: isLate(row.timing),
    leavesEarly: leavesEarly(row.timing),
    note: row.note,
    away: row.source === "away",
    version: row.version,
  };
}

/** What one list of games needs from the database for this viewer, read once per kind for all the games. */
type RowFacts = {
  answers: Map<string, AnswerRow>;
  duties: Map<string, string[]>;
  spots: Map<string, Spot>;
  mvps: Map<string, string>;
  noShows: Set<string>;
  clashes: Set<string>;
};

/** The reads behind `gameRow`, one query per kind over every game listed. */
export function rowFacts(ctx: PlayerCtx, rows: readonly Row[]): RowFacts {
  const { sql, personId, now } = ctx;
  const ids = rows.map((row) => row.id);
  const finals = rows.filter((row) => stateOf(row, now) === "final");
  const none = {
    answers: new Map(),
    duties: new Map(),
    spots: new Map(),
    mvps: mvpNames(
      sql,
      finals.map((row) => row.id),
    ),
    noShows: new Set<string>(),
    clashes: new Set<string>(),
  };
  if (!personId || rows.length === 0) return none;
  const answers = answersOf(sql, personId, rows);
  const marks = (list: readonly string[]) => list.map(() => "?").join(",");
  const finalIds = finals.map((row) => row.id);
  return {
    ...none,
    answers,
    duties: dutiesHeldBy(sql, rows, personId),
    spots: publishedSpots(
      sql,
      ids.filter((id) => answers.get(id)?.status === "in"),
      personId,
    ),
    noShows: new Set(
      finalIds.length === 0
        ? []
        : sql
            .exec<{ game_id: string }>(
              `SELECT t.game_id FROM attendance t JOIN availability a ON a.game_id = t.game_id AND a.person_id = t.person_id
               WHERE t.person_id = ? AND t.status = 'no_show' AND a.status = 'in' AND t.game_id IN (${marks(finalIds)})`,
              personId,
              ...finalIds,
            )
            .toArray()
            .map((r) => r.game_id),
    ),
    clashes: clashingGames(
      sql,
      personId,
      rows.filter((row) => stateOf(row, now) === "scheduled"),
      now,
      ctx.rank,
    ),
  };
}

/** One game as a row for this viewer; the same words as Discord wherever Discord has them. */
export function gameRow(
  ctx: PlayerCtx,
  row: Row,
  facts: RowFacts = rowFacts(ctx, [row]),
): PlayerGameRow {
  const { sql, personId, now } = ctx;
  const mine = facts.answers.get(row.id);
  const reconfirm = mine?.reconfirm === 1;
  // Only a player whose own answer holds a place on the waitlist is looked up further.
  const place =
    mine?.wait_seq != null ? waitlistFor(sql, row.id, personId) : null;
  const duties = facts.duties.get(row.id) ?? [];
  const spot =
    mine?.status === "in" && !reconfirm ? facts.spots.get(row.id) : undefined;
  const state = stateOf(row, now);
  const words = scoreWords(row);
  return {
    id: row.id,
    teamId: row.team_id,
    teamName: row.team_name,
    opponent: row.opponent,
    opponentLogo: opponentLogoPath(ctx.core, row),
    kind: row.kind,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    timeZone: row.time_zone,
    state,
    previousStartsAt:
      row.previous_starts_at &&
      row.moved_at &&
      now - row.moved_at < MOVED_SECONDS
        ? row.previous_starts_at
        : null,
    reconfirm,
    place: placeLine(row),
    mine: mine && !reconfirm ? myAnswer(mine) : null,
    waitlist: place,
    duties,
    spot: spot === undefined ? null : spotLine(spot),
    clash:
      !!personId &&
      state === "scheduled" &&
      mine?.status !== "out" &&
      facts.clashes.has(row.id),
    result:
      state === "final"
        ? {
            score: words?.text ?? null,
            unofficial: words?.unofficial ?? false,
            goalsFor: row.goals_for,
            goalsAgainst: row.goals_against,
            mvp: facts.mvps.get(row.id) ?? null,
          }
        : null,
    mark: state === "final" && facts.noShows.has(row.id) ? NO_SHOW : null,
  };
}

function waitlistFor(sql: Sql, gameId: string, personId: string | undefined) {
  if (!personId) return null;
  const place = waitlistPlace(sql, gameId, personId);
  if (place === null) return null;
  const seat = waitingFor(sql, gameId).find(
    (w) => w.personId === personId,
  )?.kind;
  return seat ? { place, seat } : null;
}

function listed(ctx: PlayerCtx, rows: Row[]): PlayerGameRow[] {
  const facts = rowFacts(ctx, rows);
  return rows.map((r) => gameRow(ctx, r, facts));
}

/** Every game the viewer may read: their teams', plus any they were asked to sub in. */
export function gamesOf(
  ctx: PlayerCtx,
  where: string,
  ...args: (string | number)[]
): Row[] {
  const asked = askedGames(ctx);
  return ctx.sql
    .exec<Row>(
      `${GAME_SQL} WHERE games.archived_at IS NULL AND teams.archived_at IS NULL AND ${where}`,
      ...args,
    )
    .toArray()
    .filter((g) => ctx.rank(g.team_id) !== null || asked.has(g.id));
}

/** The games the viewer was asked to sub in and has not answered. */
function askedGames(ctx: PlayerCtx): Set<string> {
  if (!ctx.personId) return new Set();
  return new Set(
    ctx.sql
      .exec<{ game_id: string }>(
        `SELECT sub_asks.game_id FROM sub_ask_people JOIN sub_asks ON sub_asks.id = sub_ask_people.ask_id
         WHERE sub_ask_people.person_id = ? AND sub_ask_people.state IN ('asked','accepted')`,
        ctx.personId,
      )
      .toArray()
      .map((r) => r.game_id),
  );
}

/** The viewer's own pending asks, soonest to run out first. */
export function myAsks(ctx: PlayerCtx): PlayerAsk[] {
  if (!ctx.personId) return [];
  return ctx.sql
    .exec<{
      ask_id: string;
      game_id: string;
      kind: "skater" | "goalie";
      position: string | null;
      until: number;
    }>(
      `SELECT sub_asks.id AS ask_id, sub_asks.game_id, sub_asks.kind, sub_asks.position, sub_ask_people.until
       FROM sub_ask_people JOIN sub_asks ON sub_asks.id = sub_ask_people.ask_id
       WHERE sub_ask_people.person_id = ? AND sub_ask_people.state = 'asked' AND sub_asks.state = 'asking'
         AND sub_ask_people.until > ?
       ORDER BY sub_ask_people.until, sub_asks.id`,
      ctx.personId,
      ctx.now,
    )
    .toArray()
    .flatMap((ask) => {
      const game = ctx.sql
        .exec<Row>(`${GAME_SQL} WHERE games.id = ?`, ask.game_id)
        .toArray()[0];
      if (!game || game.starts_at <= ctx.now) return [];
      return [
        {
          askId: ask.ask_id,
          game: gameRow(ctx, game),
          seat: ask.kind,
          position: ask.position,
          until: ask.until,
        },
      ];
    });
}

const countsOf = (ctx: PlayerCtx, row: Row, stage: HeroStage) =>
  stage === "far" || stage === "final" ? null : benchCount(ctx.sql, row.id);

function heroOf(ctx: PlayerCtx, row: Row): Hero | null {
  const found = heroStage(row, ctx.now);
  if (!found) return null;
  return {
    stage: found.stage,
    game: gameRow(ctx, row),
    counts: countsOf(ctx, row, found.stage),
    lockerRoom: row.locker_room?.trim()
      ? lockerRoomName(row.locker_room)
      : null,
    jersey: (row.jersey as "dark" | "light" | null) ?? null,
    until: found.until,
  };
}

/** The hero of my games: the soonest of everything still in its hero window. */
export function heroFor(ctx: PlayerCtx): Hero | null {
  const candidates = gamesOf(
    ctx,
    "games.starts_at > ? AND games.status IN ('scheduled','final','forfeit') ORDER BY games.starts_at, games.id LIMIT ?",
    ctx.now - 2 * DAY,
    LIMIT,
  ).filter((g) => ctx.rank(g.team_id) !== null);
  for (const row of candidates) {
    const hero = heroOf(ctx, row);
    if (hero) return hero;
  }
  return null;
}

export function playerTeams(ctx: PlayerCtx): PlayerTeam[] {
  return ctx.sql
    .exec<{ id: string; name: string }>(
      "SELECT id, name FROM teams WHERE archived_at IS NULL ORDER BY name",
    )
    .toArray()
    .flatMap((team) =>
      ctx.rank(team.id) ? [{ id: team.id, name: team.name }] : [],
    );
}

const SEGMENTS: readonly GamesSegment[] = ["upcoming", "results", "leaders"];

/** The season a team's newest game belongs to, as stats read it ("provider:league:season"). */
function currentSeason(sql: Sql, teamId: string): string {
  const row = sql
    .exec<{ provider: string; league_ref: string; season_ref: string }>(
      "SELECT provider, league_ref, season_ref FROM games WHERE team_id = ? AND provider IS NOT NULL AND league_ref IS NOT NULL AND season_ref IS NOT NULL ORDER BY starts_at DESC LIMIT 1",
      teamId,
    )
    .toArray()[0];
  return row ? `${row.provider}:${row.league_ref}:${row.season_ref}` : "";
}

/** Local midnight today in the team zone, plus the divider's days. */
function dividerAt(ctx: PlayerCtx): number {
  const today = Temporal.Instant.fromEpochMilliseconds(ctx.now * 1000)
    .toZonedDateTimeISO(ctx.zone)
    .toPlainDate();
  return Math.floor(
    today.add({ days: DIVIDER_DAYS }).toZonedDateTime(ctx.zone)
      .epochMilliseconds / 1000,
  );
}

export function gamesView(
  ctx: PlayerCtx,
  params: { team?: string; segment?: string; season?: string },
): PlayerGames {
  const segment = (params.segment ?? "upcoming") as GamesSegment;
  if (!SEGMENTS.includes(segment)) throw new InputError("Choose a list.");
  const teams = playerTeams(ctx);
  const team = params.team
    ? teams.find((t) => t.id === params.team)
    : undefined;
  if (params.team && !team) throw new InputError("Team not found.");
  const base = {
    ...gameDayFlag(
      ctx,
      teams.map((t) => t.id),
    ),
    segment,
    teams,
    timeZone: ctx.zone,
    games: [] as PlayerGameRow[],
    divider: null as number | null,
    leaders: null as PlayerGames["leaders"],
  };
  const only = team ? " AND games.team_id = ?" : "";
  const args = team ? [team.id] : [];
  if (segment === "leaders") {
    const teamId = team?.id ?? teams[0]?.id;
    if (!teamId) return base;
    const season = params.season ?? currentSeason(ctx.sql, teamId);
    const found = leaders(ctx.sql, teamId, season);
    return { ...base, leaders: { teamId, ...found } };
  }
  if (segment === "upcoming") {
    const rows = gamesOf(
      ctx,
      `games.starts_at > ? AND games.status IN ('scheduled','postponed','cancelled')${only} ORDER BY games.starts_at, games.id LIMIT ?`,
      ctx.now,
      ...args,
      LIMIT,
    );
    return {
      ...base,
      games: listed(ctx, rows),
      divider: dividerAt(ctx),
    };
  }
  const rows = gamesOf(
    ctx,
    `games.status IN ('final','forfeit')${only} ORDER BY games.starts_at DESC, games.id LIMIT ?`,
    ...args,
    LIMIT,
  );
  return { ...base, games: listed(ctx, rows) };
}

/** The game screen; null when the game is not the viewer's to read. */
export function gameView(ctx: PlayerCtx, id: string): PlayerGame | null {
  const row = gamesOf(ctx, "games.id = ?", id)[0];
  if (!row) return null;
  const gameRowView = gameRow(ctx, row);
  const stage = heroStage(row, ctx.now)?.stage ?? stageAfter(row, ctx.now);
  const asks = myAsks(ctx).find((a) => a.game.id === id) ?? null;
  const names = people(ctx.sql);
  const viewer = ctx.personId ?? "";
  const who = whoIsIn(ctx.sql, id, viewer);
  // Someone only asked to sub does not see who holds the duties.
  const duties = (who.viewerIsSub ? [] : gameDuties(ctx.sql, id)).map((d) => {
    const mine = viewer !== "" && d.personId === viewer;
    return {
      duty: d.duty,
      personId: d.personId,
      holder: d.personId ? (names.get(d.personId)?.name ?? "Player") : null,
      mine,
      mayPass: mine && gameRowView.state === "scheduled",
    };
  });
  const final = stateOf(row, ctx.now) === "final";
  const summary = final ? resultSummary(ctx.sql, id) : null;
  return {
    ...gameDayFlag(ctx, [row.team_id]),
    game: gameRowView,
    hero: {
      stage,
      game: gameRowView,
      counts: countsOf(ctx, row, stage),
      lockerRoom: row.locker_room?.trim()
        ? lockerRoomName(row.locker_room)
        : null,
      jersey: (row.jersey as "dark" | "light" | null) ?? null,
      until: heroStage(row, ctx.now)?.until ?? null,
    },
    whoIsIn: who,
    duties,
    sharpening: openOffers(ctx, id)[0] ?? null,
    statsFor: final ? id : null,
    ask: asks,
    runningLate:
      stage === "day" &&
      gameRowView.mine?.status === "in" &&
      row.starts_at > ctx.now,
    lockerRoom: row.locker_room?.trim()
      ? lockerRoomName(row.locker_room)
      : null,
    jersey: (row.jersey as "dark" | "light" | null) ?? null,
    played: final
      ? {
          ...gameStats(ctx.sql, id, viewer ? { ownPim: viewer } : {}),
          goals: summary?.goals ?? [],
        }
      : null,
  };
}

/** A game the hero no longer shows still has a stage for its own screen. */
function stageAfter(row: Row, now: number): HeroStage {
  if (isFinal(row)) return "final";
  if (now >= row.starts_at) return "started";
  const zone = row.time_zone;
  const days = Temporal.Instant.fromEpochMilliseconds(now * 1000)
    .toZonedDateTimeISO(zone)
    .toPlainDate()
    .until(
      Temporal.Instant.fromEpochMilliseconds(row.starts_at * 1000)
        .toZonedDateTimeISO(zone)
        .toPlainDate(),
      { largestUnit: "days" },
    ).days;
  return days <= WEEK_DAYS ? "week" : "far";
}
