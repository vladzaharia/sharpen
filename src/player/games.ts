import { Temporal } from "@js-temporal/polyfill";
import { ALL_SEASONS, lockerRoomName, NO_SHOW } from "../copy";
import type { Core } from "../core/module";
import { InputError } from "../errors";
import { numberOf } from "../people/facts";
import {
  type AnswerRow,
  isLate,
  leavesEarly,
  seated,
} from "../team/availability";
import {
  type CardGame,
  GAME_SQL,
  MOVED_SECONDS,
  opponentLogoPath,
  versus,
} from "../team/card";
import { cardPostId } from "../team/card-post";
import { spotLine } from "../team/dm-messages";
import {
  type Duty,
  dutiesHeldBy,
  dutiesOn,
  dutyVersion,
  gameDuties,
} from "../team/duties";
import { playerGameExtras } from "../team/game-extras";
import { gamedayAccess } from "../team/gameday";
import { teamMembership } from "../team/league/matching";
import { isSkaterSlot } from "../team/lineup-slots";
import { answersOf, clashingGames, outOtherLabel } from "../team/my-games";
import { placeLine } from "../team/place";
import { skaterRanksByPerson } from "../team/positions";
import {
  effectiveRank,
  isOnTeam,
  type Rank,
  type RankRoles,
} from "../team/ranks";
import { mvpNames, resultSummary, scoreWords } from "../team/result";
import { scheduleRooms, type TeamRoom, teamRooms } from "../team/rink/room";
import {
  type PublishedSlot,
  publishedSpots,
  readRoster,
  type Spot,
  slotKind,
  slotLine,
  slotOrder,
  slotPosition,
} from "../team/roster";
import { goalSeason, goalsView } from "../team/season-goals-store";
import { seasonName } from "../team/season-label";
import { usesPositions } from "../team/smartmatch/method";
import { standing } from "../team/standing";
import {
  currentSeason,
  type GameLine,
  type GameStats,
  gameLines,
  gameStats,
  leaders,
} from "../team/stats";
import { fixtureHome, teamMarks } from "../team/team-marks";
import { lateFrom } from "../team/ticket/times";
import { ASK_STOP_BEFORE } from "../team/timing";
import { benchCount, waitingFor, waitlistPlace } from "../team/waitlist";
import { people, playerName, whoIsIn } from "../team/whos-in";
import { opponentLines } from "./opponent";
import { openOffers } from "./sharpening";
import type {
  GameDayFlag,
  GameState,
  Hero,
  HeroStage,
  LineupSlot,
  MyAnswer,
  PlayerAsk,
  PlayerGame,
  PlayerGameRow,
  PlayerGames,
  PlayerGuest,
  PlayerTeam,
  SkipGame,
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
  /** A manager or administrator, who may open any team's goals as Rally lets them change them. */
  manager?: boolean;
  /** Which roles make a Captain or Alternate, for the letters on Leaders; unset shows none. */
  ranks?: RankRoles;
  now: number;
  /** The server's time zone, for lines with no game of their own. */
  zone: string;
  /** The viewer's Discord roles and the server's id, for the sharpening read; unset reads as no roles. */
  roles?: readonly string[];
  guildId?: string | null;
  /** The channels the viewer can see; unset reads as none. Sharpening lists only sessions posted in these. */
  viewable?: ReadonlySet<string>;
  /** False while the Sharpening module is off; unset reads as on. */
  sharpeningOn?: boolean;
  /** False while the Team module is off; unset reads as on. */
  teamOn?: boolean;
  /** False when the Ice times module did not start or was switched off. */
  iceOn?: boolean;
  /** A review session, which can open nobody's messages. */
  review?: boolean;
};

export const DAY = 86400;

/** A game with no score yet is still being played, for this long after its end. */
const RESULT_WAIT = 3 * 3600;
const WEEK_DAYS = 7;
const DIVIDER_DAYS = 30;
/** Games past this many are not read for one screen. */
const LIMIT = 60;
/** Bound values per query stay under the 100 cap. */
const ID_BATCH = 90;

type GameRecord = CardGame & {
  roll_call_confirmed_at: number | null;
  goals_for: number | null;
  goals_against: number | null;
  decided_in: string | null;
  result: string | null;
  result_source: string | null;
  time_zone: string;
  opponent_team_id?: string | null;
};

type Row = GameRecord & { guest?: PlayerGuest };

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
  if (now >= lateFrom(row.starts_at, zone))
    return { stage: "day", until: null };
  return { stage: days <= WEEK_DAYS ? "week" : "far", until: null };
}

/** Game day: the one rule for when a player can say they are running late. */
export const runningLateOpen = (
  row: Pick<Row, "status" | "starts_at" | "ends_at" | "time_zone">,
  now: number,
) => heroStage(row, now)?.stage === "day" && row.starts_at > now;

function myAnswer(row: AnswerRow): MyAnswer {
  return {
    status: row.status,
    late: isLate(row.timing),
    runningLate: isLate(row.timing)
      ? {
          at: row.running_late_at ?? row.set_at,
          minutes: row.running_late_minutes,
        }
      : null,
    leavesEarly: leavesEarly(row.timing),
    note: row.note,
    away: row.source === "away",
    version: row.version,
    ...(row.status === "in" && row.wait_seq === null && row.moved_up_at
      ? { movedUpAt: row.moved_up_at }
      : {}),
  };
}

/** What one list of games needs from the database for this viewer, read once per kind for all the games. */
type RowFacts = {
  rooms: ReturnType<typeof teamRooms>;
  scheduled: ReturnType<typeof scheduleRooms>;
  answers: Map<string, AnswerRow>;
  duties: ReturnType<typeof dutiesHeldBy>;
  spots: Map<string, Spot>;
  mvps: ReturnType<typeof mvpNames>;
  noShows: Set<string>;
  /** Games where roll call has me. */
  here: Set<string>;
  clashes: Map<string, CardGame>;
  app: AppFacts;
};

const confirmedIn = (answer?: AnswerRow) =>
  answer?.status === "in" && !answer.reconfirm && answer.wait_seq === null;

/** The reads behind `gameRow`, one query per kind over every game listed. */
export function rowFacts(ctx: PlayerCtx, rows: readonly Row[]): RowFacts {
  const { sql, personId, now } = ctx;
  const ids = rows.map((row) => row.id);
  const finalIds = rows
    .filter((row) => !row.guest && stateOf(row, now) === "final")
    .map((row) => row.id);
  const members = new Set(
    [...new Set(rows.map((row) => row.team_id))].filter(
      (team) => personId && ctx.rank(team),
    ),
  );
  const privateIds: string[] = [],
    publicIds: string[] = [];
  for (const row of rows) {
    if (!row.guest && members.has(row.team_id)) privateIds.push(row.id);
    else publicIds.push(row.id);
  }
  const none = {
    rooms: teamRooms(sql, privateIds, now),
    scheduled: scheduleRooms(sql, publicIds),
    answers: new Map(),
    duties: new Map(),
    spots: new Map(),
    mvps: mvpNames(sql, finalIds),
    noShows: new Set<string>(),
    here: new Set<string>(),
    clashes: new Map<string, CardGame>(),
    app: appFacts(ctx, rows, finalIds),
  };
  if (!personId || rows.length === 0) return none;
  const answers = answersOf(sql, personId, rows);
  const ahead = rows.filter((row) => stateOf(row, now) === "scheduled");
  const marks = (list: readonly unknown[]) => list.map(() => "?").join(",");
  const spots = publishedSpots(
    sql,
    ids.filter((id) => confirmedIn(answers.get(id))),
    personId,
  );
  if (spots.size)
    for (const id of standing(sql, personId).covered) spots.delete(id);
  return {
    ...none,
    answers,
    duties: dutiesHeldBy(sql, rows, personId),
    spots,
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
    here: new Set(
      ahead.length === 0
        ? []
        : sql
            .exec<{ game_id: string }>(
              `SELECT game_id FROM attendance WHERE person_id = ? AND status IN ('here','late') AND game_id IN (${marks(ahead)})`,
              personId,
              ...ahead.map(({ id }) => id),
            )
            .toArray()
            .map((r) => r.game_id),
    ),
    clashes: clashingGames(sql, personId, ahead, now, ctx.rank),
  };
}

/** Device replies bind to the exact place the player saw, including any current room. */
export function playerPlace(
  game: CardGame,
  room?: TeamRoom,
  scheduled?: string | null,
) {
  return placeLine(
    { rink: game.rink, locker_room: room ? room.label : scheduled },
    "plain",
  );
}

/** One game as a row for this viewer; the same words as Discord wherever Discord has them. */
export function gameRow(
  ctx: PlayerCtx,
  row: Row,
  facts: RowFacts = rowFacts(ctx, [row]),
): PlayerGameRow {
  const { sql, personId, now } = ctx;
  const mine = facts.answers.get(row.id);
  const guest = row.guest;
  const room = facts.rooms.get(row.id);
  const reconfirm = mine?.reconfirm === 1 && !guest;
  // Only a player whose own answer holds a place on the waitlist is looked up further.
  const place =
    mine?.wait_seq != null ? waitlistFor(sql, row.id, personId) : null;
  const duties = guest
    ? []
    : (facts.duties.get(row.id) ?? []).map(({ duty }) => duty);
  const spot = facts.spots.get(row.id);
  const state = stateOf(row, now);
  const words = scoreWords(row);
  const clashing =
    !guest && personId && state === "scheduled" && mine?.status !== "out"
      ? facts.clashes.get(row.id)
      : undefined;
  return {
    id: row.id,
    teamId: row.team_id,
    teamName: row.team_name,
    opponent: row.opponent,
    opponentLogo: opponentLogoPath(ctx.core, row),
    kind: row.kind,
    home: fixtureHome(row),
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
    ...(guest ? { guest } : {}),
    reconfirm,
    rink: row.rink,
    // A guest is told the jersey while they are asked, so they know what to bring.
    ...((!guest || guest.state === "asked") &&
      (row.jersey === "dark" || row.jersey === "light") && {
        jersey: row.jersey,
      }),
    ...(room && { room }),
    place: playerPlace(row, room, facts.scheduled.get(row.id)),
    // The player still needs their own answer and version to confirm or change it.
    // Attendance and lineup reads independently exclude unconfirmed answers.
    mine: mine ? myAnswer(mine) : null,
    waitlist: place,
    duties,
    spot:
      spot === undefined ||
      (guest?.state === "accepted" &&
        (!spot || slotKind(spot.slot) === "unplaced"))
        ? null
        : spotLine(spot, false, "plain"),
    clash: clashing !== undefined,
    clashWith: clashing
      ? {
          id: clashing.id,
          name: `${clashing.team_name} ${versus(clashing)}`,
          startsAt: clashing.starts_at,
          out: outOtherLabel(clashing, row),
        }
      : null,
    result:
      state === "final"
        ? {
            score: words?.text ?? null,
            unofficial: words?.unofficial ?? false,
            goalsFor: row.goals_for,
            goalsAgainst: row.goals_against,
            decidedIn: row.decided_in,
            forfeit: row.status === "forfeit",
            mvp: guest ? null : (facts.mvps.get(row.id)?.name ?? null),
            mvpPersonId: guest
              ? null
              : (facts.mvps.get(row.id)?.personId ?? null),
          }
        : null,
    mark: state === "final" && facts.noShows.has(row.id) ? NO_SHOW : null,
    ...(state === "scheduled" && facts.here.has(row.id) && { here: true }),
    ...appFields(row, facts.app),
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

export function gameRows(ctx: PlayerCtx, rows: Row[]): PlayerGameRow[] {
  const facts = rowFacts(ctx, rows);
  return rows.map((r) => gameRow(ctx, r, facts));
}

/** A skipped candidate is also "expired", but has never been invited. A lapsed
 * invitation is useful only while the ask remains open. An unanswered invitation
 * retains the existing counts-only detail after closure. */
const invited = `FROM sub_asks a JOIN sub_ask_people p ON p.ask_id = a.id
  WHERE p.person_id = ? AND p.asked_at IS NOT NULL AND
    (p.state='accepted' OR NOT EXISTS (
      SELECT 1 FROM profiles f,profiles r,person_blocks b
      WHERE f.person_id=a.started_by AND r.person_id=p.person_id AND
        ((b.owner=f.discord_id AND b.target=r.discord_id) OR
         (b.owner=r.discord_id AND b.target=f.discord_id)))) AND
    (p.state IN ('asked','accepted') OR (p.state = 'expired' AND a.state = 'asking'))`;

/** What someone asked to sub calls whoever asks; nothing when they have no name. */
function firstName(sql: Sql, personId: string) {
  const name = playerName(sql, personId);
  return name !== "Player" ? name.split(" ")[0] : undefined;
}

/**
 * The line or pair the asked seat is on, from the lineup the players were told and never a draft. Only when every open
 * place the player could fill is on the same one.
 */
function openLine(
  ctx: PlayerCtx,
  game: GameRecord,
  seat: "skater" | "goalie",
  position: string | null,
) {
  if (seat !== "skater" || game.status !== "scheduled") return undefined;
  const roster = readRoster(ctx.sql, game.id);
  if (roster?.state !== "published" || !roster.publishedSlots) return undefined;
  const playing = seated(ctx.sql, game.id);
  const lines = new Set(
    [
      ...roster.publishedOpen,
      ...roster.publishedSlots
        .filter((s) => !playing.has(s.personId))
        .map((s) => s.slot),
    ]
      .filter(
        (slot) =>
          isSkaterSlot(slot) ||
          (position
            ? slotPosition(slot) === position
            : ["C", "W", "D"].includes(slotPosition(slot))),
      )
      .map((slot) => `${slotKind(slot)} ${slotLine(slot)}`),
  );
  return lines.size === 1 ? [...lines][0] : undefined;
}

/** Read only this player's seats for the games in this response. An accepted seat
 * wins over any earlier ask for the same game. No candidates' details leave SQL. */
function guestSeats(ctx: PlayerCtx, rows: GameRecord[]) {
  const seats = new Map<string, PlayerGuest>();
  if (!ctx.personId || !rows.length) return seats;
  const games = new Map(rows.map((row) => [row.id, row]));
  const asks = ctx.sql.exec<{
    game_id: string;
    ask_id: string;
    kind: "skater" | "goalie";
    position: string | null;
    status: string;
    state: string;
    until: number | null;
    open: number;
    started_by: string;
  }>(
    `SELECT a.game_id, a.id AS ask_id, a.kind, a.position, a.state AS status, p.state, p.until, a.started_by,
    EXISTS (SELECT 1 FROM sub_ask_people q WHERE q.ask_id = a.id AND
      (q.state = 'waiting' OR (q.state = 'asked' AND (q.until IS NULL OR q.until > ?)))) AS open
    ${invited} AND a.game_id IN (SELECT value FROM json_each(?))
    ORDER BY p.state = 'accepted' DESC, a.state = 'asking' DESC, a.started_at DESC, a.id DESC`,
    ctx.now,
    ctx.personId,
    JSON.stringify([...games.keys()]),
  );
  for (const ask of asks) {
    const game = games.get(ask.game_id);
    if (!game || seats.has(game.id)) continue;
    const seat = { seat: ask.kind, position: ask.position };
    if (ask.state === "accepted") {
      seats.set(game.id, { state: "accepted", ...seat, askId: ask.ask_id });
      continue;
    }
    const closesAt = game.starts_at - ASK_STOP_BEFORE;
    if (
      ask.status !== "asking" ||
      game.status !== "scheduled" ||
      ctx.now >= closesAt ||
      !ask.open
    ) {
      if (ask.state === "asked") seats.set(game.id, { state: "closed" });
      continue;
    }
    const turnEnded =
      ask.state === "expired" || (ask.until !== null && ask.until <= ctx.now);
    seats.set(game.id, {
      state: "asked",
      ...seat,
      askId: ask.ask_id,
      turnEnded,
      closesAt,
      line: openLine(ctx, game, seat.seat, seat.position),
      asker: firstName(ctx.sql, ask.started_by),
      counts: benchCount(ctx.sql, game.id),
      until: turnEnded ? closesAt : Math.min(ask.until ?? closesAt, closesAt),
    });
  }
  return seats;
}

/** Apply the viewer's team and invitation scope before sorting and limiting the list. */
export function gamesOf(
  ctx: PlayerCtx,
  scope: {
    teams: readonly PlayerTeam[];
    includeSubAsks?: boolean | "accepted";
  },
  where: string,
  ...args: (string | number)[]
): Row[] {
  const teams = new Set(scope.teams.map((team) => team.id));
  const sub = scope.includeSubAsks && ctx.personId;
  const accepted =
    scope.includeSubAsks === "accepted" ? " AND p.state = 'accepted'" : "";
  const asks = sub
    ? ` OR games.id IN (SELECT a.game_id ${invited}${accepted})`
    : "";
  const rows = ctx.sql
    .exec<GameRecord>(
      `${GAME_SQL} WHERE games.archived_at IS NULL AND teams.archived_at IS NULL
       AND (games.team_id IN (SELECT value FROM json_each(?))${asks}) AND ${where}`,
      JSON.stringify([...teams]),
      ...(sub ? [sub] : []),
      ...args,
    )
    .toArray();
  if (!sub) return rows;
  const guests = guestSeats(ctx, rows);
  return rows.flatMap((row) => {
    const guest = guests.get(row.id);
    // A person added to the team after being invited can still answer the ask.
    if (
      teams.has(row.team_id) &&
      (guest?.state !== "asked" || scope.includeSubAsks === "accepted")
    )
      return [row];
    return guest ? [{ ...row, guest }] : [];
  });
}

export const invitationFor = (game: PlayerGameRow): PlayerAsk | null =>
  game.guest?.state === "asked" ? { ...game.guest, game } : null;

/** Include every open invitation in Home, even beyond the ordinary week of games. */
export function myAsks(ctx: PlayerCtx): PlayerAsk[] {
  if (!ctx.personId) return [];
  const rows = gamesOf(
    ctx,
    { teams: [], includeSubAsks: true },
    "games.status = 'scheduled' AND games.starts_at > ? ORDER BY games.starts_at, games.id",
    ctx.now + ASK_STOP_BEFORE,
  );
  return gameRows(
    ctx,
    rows.filter((row) => row.guest?.state === "asked"),
  )
    .flatMap((game) => invitationFor(game) ?? [])
    .sort((a, b) => a.until - b.until);
}

const countsOf = (ctx: PlayerCtx, row: Row, stage: HeroStage) =>
  stage === "far" || stage === "final" ? null : benchCount(ctx.sql, row.id);

function detailRow(ctx: PlayerCtx, row: Row) {
  const facts = rowFacts(ctx, [row]);
  const game = gameRow(ctx, row, facts);
  const label = game.room ? game.room.label : facts.scheduled.get(game.id);
  return { game, lockerRoom: lockerRoomName(label ?? "") || null };
}

function heroOf(ctx: PlayerCtx, row: Row): Hero | null {
  const found = heroStage(row, ctx.now);
  if (!found) return null;
  const { game, lockerRoom } = detailRow(ctx, row);
  return {
    stage: found.stage,
    ...playerGameExtras(ctx.sql, ctx, row.id),
    game,
    counts: countsOf(ctx, row, found.stage),
    lockerRoom,
    jersey: (row.jersey as "dark" | "light" | null) ?? null,
    until: found.until,
    lineup:
      row.guest || notOnTeam(ctx, row.team_id)
        ? null
        : lineupFor(ctx, row, playerSlots(ctx, row)),
  };
}

/** A game today takes priority over the previous night's lingering score. */
export function heroFor(
  ctx: PlayerCtx,
  teams: readonly PlayerTeam[],
): Hero | null {
  const candidates = gamesOf(
    ctx,
    { teams, includeSubAsks: "accepted" },
    "games.starts_at > ? AND games.status IN ('scheduled','final','forfeit') ORDER BY games.starts_at, games.id LIMIT ?",
    ctx.now - 2 * DAY,
    LIMIT,
  );
  let first: Row | undefined;
  const today: Row[] = [];
  for (const row of candidates) {
    if (today[0] && row.starts_at !== today[0].starts_at) break;
    const stage = heroStage(row, ctx.now)?.stage;
    if (!stage) continue;
    first ??= row;
    if (stage === "day" || stage === "started") today.push(row);
    if (stage === "week" || stage === "far") break;
  }
  // Only simultaneous game-day starts need a tie-break. Preserve ID order
  // between two confirmed seats or when neither game has one.
  if (today.length > 1 && ctx.personId) {
    const answers = answersOf(ctx.sql, ctx.personId, today);
    const seat = today.find(
      (row) =>
        row.guest?.state === "accepted" || confirmedIn(answers.get(row.id)),
    );
    if (seat) return heroOf(ctx, seat);
  }
  const selected = today[0] ?? first;
  return selected ? heroOf(ctx, selected) : null;
}

// Player app fields

/** The game's season in the form stats use: "provider:league:season". */
const SEASON_OF =
  " AND (games.provider || ':' || games.league_ref || ':' || games.season_ref) = ?";

/** Each team's games of the season it plays now, and those outside a league since it began. */
const THIS_SEASON = ` AND NOT EXISTS (SELECT 1 FROM json_each(?) now
  WHERE now.value->>'team' = games.team_id AND (games.starts_at < now.value->>'since'
    OR games.provider || ':' || games.league_ref || ':' || games.season_ref != now.value->>'season'))`;

/** The season of each team's latest league game, as `currentSeason` has it, and when it began. */
const thisSeasons = (sql: PlayerCtx["sql"]) =>
  sql
    .exec<{ team: string; season: string; since: number }>(
      `WITH named AS (SELECT team_id, starts_at, provider || ':' || league_ref || ':' || season_ref AS season FROM games),
         latest AS (SELECT team_id, season, MAX(starts_at) FROM named WHERE season IS NOT NULL GROUP BY team_id)
       SELECT latest.team_id AS team, latest.season, MIN(named.starts_at) AS since
       FROM latest JOIN named ON named.team_id = latest.team_id AND named.season = latest.season
       GROUP BY latest.team_id`,
    )
    .toArray();

type AppFacts = {
  teams: Map<string, { logo: string | null; color: string }>;
  dutyCounts: Map<string, { covered: number; total: number }>;
  lines: Map<string, GameLine>;
};

/** What the extra row fields need, one query per kind over every game listed. */
function appFacts(
  ctx: PlayerCtx,
  rows: readonly Row[],
  finalIds: readonly string[],
): AppFacts {
  const { sql, personId, now } = ctx;
  const marks = (list: readonly string[]) => list.map(() => "?").join(",");
  const out: AppFacts = {
    teams: teamMarks(
      sql,
      rows.flatMap((row) => [row.team_id, row.opponent_team_id]),
    ),
    dutyCounts: new Map(),
    lines: new Map(),
  };
  if (rows.length === 0) return out;
  const open = rows.filter((r) => {
    const state = stateOf(r, now);
    return (
      (state === "scheduled" || state === "started") &&
      !r.guest &&
      ctx.rank(r.team_id) !== null
    );
  });
  if (open.length) {
    const held = new Map<string, Set<string>>();
    const skipped = new Map<string, Set<string>>();
    for (const r of sql
      .exec<{ game_id: string; duty: string; skipped: number }>(
        `SELECT game_id, duty, skipped FROM game_duties WHERE (person_id IS NOT NULL OR skipped = 1) AND game_id IN (${marks(open.map((g) => g.id))})`,
        ...open.map((g) => g.id),
      )
      .toArray()) {
      const by = r.skipped ? skipped : held;
      by.set(r.game_id, (by.get(r.game_id) ?? new Set()).add(r.duty));
    }
    const on = new Map<string, Duty[]>();
    for (const r of open) {
      if (!on.has(r.team_id)) on.set(r.team_id, dutiesOn(sql, r.team_id));
      const duties = (on.get(r.team_id) as Duty[]).filter(
        (d) => !skipped.get(r.id)?.has(d),
      );
      if (duties.length)
        out.dutyCounts.set(r.id, {
          covered: duties.filter((d) => held.get(r.id)?.has(d)).length,
          total: duties.length,
        });
    }
  }
  if (personId && finalIds.length)
    out.lines = gameLines(sql, personId, finalIds);
  return out;
}

/** The extra fields of one game row. */
function appFields(row: Row, facts: AppFacts) {
  const us = facts.teams.get(row.team_id);
  const them = row.opponent_team_id
    ? facts.teams.get(row.opponent_team_id)
    : undefined;
  return {
    teamLogo: us?.logo ?? null,
    teamColor: us?.color ?? "",
    opponentTeamLogo: them?.logo ?? null,
    opponentColor: them?.color ?? null,
    dutyCount: facts.dutyCounts.get(row.id) ?? null,
    myLine: facts.lines.get(row.id) ?? null,
  };
}

/** The viewer is not on the team: asked to sub, so no names beyond counts. The same test as the Who's in card. */
const notOnTeam = (ctx: PlayerCtx, teamId: string) =>
  !!ctx.personId &&
  !teamMembership(ctx.sql, teamId).some(
    (m) => m.personId === ctx.personId && (m.discord || m.league || m.manual),
  );

/** Keep the published positions until the captain updates them. A current
 * answer can withdraw a player, but never reveal a staged replacement. */
function playerSlots(ctx: PlayerCtx, row: Row) {
  const roster = readRoster(ctx.sql, row.id);
  if (roster?.state !== "published" || !roster.publishedSlots) return null;
  if (row.status !== "scheduled") return roster.publishedSlots;
  const playing = seated(ctx.sql, row.id);
  return roster.publishedSlots.filter((slot) => playing.has(slot.personId));
}

/** My line or pair and the goalie from the lineup the players were told; never a draft. */
function lineupFor(
  ctx: PlayerCtx,
  row: Row,
  filled: PublishedSlot[] | null,
): Hero["lineup"] {
  if (!filled || !ctx.personId || row.status !== "scheduled") return null;
  const mine = filled.find((s) => s.personId === ctx.personId);
  if (!mine) return null;
  const kind = slotKind(mine.slot);
  if (kind !== "line" && kind !== "pair" && kind !== "goal") return null;
  const names = people(ctx.sql, row.team_id);
  const n = slotLine(mine.slot);
  const mates =
    kind === "goal"
      ? []
      : filled
          .filter(
            (s) =>
              s.personId !== ctx.personId &&
              slotKind(s.slot) === kind &&
              slotLine(s.slot) === n,
          )
          .sort((a, b) => slotOrder(a.slot, b.slot))
          .map((s) => ({
            slot: s.slot,
            personId: s.personId,
            name: names.get(s.personId)?.name ?? "Player",
            numeral: names.get(s.personId)?.number ?? "",
            position:
              slotPosition(s.slot) === "X" ? null : slotPosition(s.slot),
          }));
  const starter = filled.find((s) => s.slot === "G1");
  return {
    slot: mine.slot,
    label: `${kind === "line" ? "L" : kind === "pair" ? "D" : "G"}${n}`,
    mates,
    goalie: starter
      ? {
          personId: starter.personId,
          name: names.get(starter.personId)?.name ?? "Player",
          numeral: names.get(starter.personId)?.number ?? "",
        }
      : null,
  };
}

/** Leaders with each player's jersey number and whether the row is the reader. */
function leadersWithPeople(
  ctx: PlayerCtx,
  teamId: string,
  found: ReturnType<typeof leaders>,
) {
  const names = people(ctx.sql, teamId);
  // Only somebody still on the team wears its letter.
  const letter = (personId: string): { letter?: "C" | "A" } => {
    const { ranks, sql } = ctx;
    if (!ranks || !isOnTeam(sql, ranks, personId, teamId)) return {};
    const rank = effectiveRank(sql, ranks, personId, teamId);
    if (rank === "captain") return { letter: "C" };
    return rank === "alternate" ? { letter: "A" } : {};
  };
  const extra = (personId: string) => ({
    numeral: names.get(personId)?.number ?? "",
    mine: personId === ctx.personId,
  });
  return {
    points: found.points.map((p) => ({
      ...p,
      ...extra(p.personId),
      ...letter(p.personId),
    })),
    goalies: found.goalies.map((g) => ({ ...g, ...extra(g.personId) })),
  };
}

/** The seasons stats are kept for on these teams, newest first. */
export function seasonsFor(ctx: PlayerCtx, teamIds: string[]) {
  if (teamIds.length === 0) return [];
  const seen = new Set<string>();
  const seasons = ctx.sql
    .exec<{
      provider: string;
      league_ref: string;
      season_ref: string;
      name: string;
      first_game_at: number | null;
      source_name: string;
    }>(
      `SELECT DISTINCT ls.provider, ls.league_ref, ls.season_ref, ls.name, ls.source_name, ls.first_game_at
       FROM team_league_links l JOIN league_seasons ls ON ls.provider = l.provider AND ls.league_ref = l.league_ref AND ls.season_ref = l.season_ref
       WHERE ls.started_at IS NOT NULL AND l.team_id IN (${teamIds.map(() => "?").join(",")})
       ORDER BY COALESCE(ls.first_game_at, ls.started_at) DESC, ls.season_ref DESC`,
      ...teamIds,
    )
    .toArray()
    .flatMap((r) => {
      const id = `${r.provider}:${r.league_ref}:${r.season_ref}`;
      if (seen.has(id)) return [];
      seen.add(id);
      return [{ id, name: seasonName(r) }];
    });
  return seasons;
}

/** The season a newcomer joins: the newest linked one that is not over, begun or not. */
export function joiningSeason(ctx: PlayerCtx, teamIds: string[]) {
  if (teamIds.length === 0) return;
  const newest = ctx.sql
    .exec<{
      provider: string;
      name: string;
      season_ref: string;
      first_game_at: number | null;
      last_game_at: number | null;
      source_name: string;
    }>(
      `SELECT ls.provider, ls.name, ls.season_ref, ls.source_name, ls.first_game_at, ls.last_game_at
       FROM team_league_links l JOIN league_seasons ls ON ls.provider = l.provider AND ls.league_ref = l.league_ref AND ls.season_ref = l.season_ref
       WHERE l.team_id IN (${teamIds.map(() => "?").join(",")}) AND ls.removed_at IS NULL AND ls.state != 'archived'
         AND (ls.last_game_at IS NULL OR ls.last_game_at >= ?)
       ORDER BY COALESCE(ls.first_game_at, ls.started_at, ls.discovered_at) DESC, ls.season_ref DESC LIMIT 1`,
      ...teamIds,
      ctx.now,
    )
    .toArray()[0];
  return newest && (seasonName(newest) || undefined);
}

export function playerTeams(
  ctx: Pick<PlayerCtx, "sql" | "rank">,
): PlayerTeam[] {
  return ctx.sql
    .exec<{ id: string; name: string }>(
      "SELECT id, name FROM teams WHERE archived_at IS NULL ORDER BY name",
    )
    .toArray()
    .flatMap((team) =>
      ctx.rank(team.id) ? [{ id: team.id, name: team.name }] : [],
    );
}

/** Keep the chooser and the write on the same authorized list, independent
 * of the page limit and of Discord's select-menu size. No guest access. */
export function skipChoices(
  ctx: Pick<PlayerCtx, "sql" | "personId" | "now">,
  teams: readonly PlayerTeam[],
): SkipGame[] {
  if (!ctx.personId || !teams.length) return [];
  const rows = ctx.sql
    .exec<
      Omit<SkipGame, "published" | "away"> & {
        status: string | null;
        source: string | null;
      }
    >(
      `SELECT g.id, g.team_id AS teamId, t.name AS teamName, g.kind, g.opponent,
      g.starts_at AS startsAt, g.time_zone AS timeZone,
      a.version, a.status, a.source
    FROM games g JOIN teams t ON t.id=g.team_id
    LEFT JOIN availability a ON a.game_id=g.id AND a.person_id=?
    WHERE g.team_id IN (SELECT value FROM json_each(?))
      AND g.status='scheduled' AND g.archived_at IS NULL AND t.archived_at IS NULL AND g.starts_at>?
    ORDER BY g.starts_at, g.id`,
      ctx.personId,
      JSON.stringify(teams.map((t) => t.id)),
      ctx.now,
    )
    .toArray();
  const ids = rows.filter((r) => r.status === "in").map((r) => r.id);
  const published = new Set<string>();
  for (let i = 0; i < ids.length; i += ID_BATCH) {
    for (const [id, spot] of publishedSpots(
      ctx.sql,
      ids.slice(i, i + ID_BATCH),
      ctx.personId,
    ))
      if (spot && slotKind(spot.slot) !== "scratch") published.add(id);
  }
  return rows.map(({ status, source, ...game }) => ({
    ...game,
    published: published.has(game.id),
    away: status === "out" && source === "away",
  }));
}

const SEGMENTS: readonly PlayerGames["segment"][] = [
  "upcoming",
  "results",
  "leaders",
  "goals",
];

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
  params: {
    team?: string;
    segment?: string;
    season?: string;
    surface?: string;
  },
): PlayerGames {
  const segment = (params.segment ?? "upcoming") as PlayerGames["segment"];
  if (!SEGMENTS.includes(segment)) throw new InputError("Choose a list.");
  const teams = playerTeams(ctx);
  const team = params.team
    ? teams.find((t) => t.id === params.team)
    : undefined;
  const writes = (id: string) => !!gamedayAccess(ctx.sql, ctx, id);
  // Who may write a team's goals may read them, on the team or not.
  const others = segment === "goals" && !!params.team && writes(params.team);
  if (params.team && !team && !others) throw new InputError("Team not found.");
  const base = {
    ...gameDayFlag(
      ctx,
      teams.map((t) => t.id),
    ),
    segment,
    now: ctx.now,
    teams,
    timeZone: ctx.zone,
    games: [] as PlayerGameRow[],
    divider: null as number | null,
    leaders: null as PlayerGames["leaders"],
    seasons: [] as { id: string; name: string }[],
    season: null as string | null,
  };
  const only = team ? " AND games.team_id = ?" : "";
  const args = team ? [team.id] : [];
  if (segment === "leaders") {
    const teamId = team?.id ?? teams[0]?.id;
    if (!teamId) return base;
    const seasons = seasonsFor(ctx, [teamId]);
    const selected = params.season || currentSeason(ctx.sql, teamId);
    const season =
      seasons.find((s) => s.id === selected)?.id ?? seasons[0]?.id ?? null;
    const found = leaders(ctx.sql, teamId, season ?? "");
    return {
      ...base,
      seasons,
      season,
      leaders: { teamId, ...leadersWithPeople(ctx, teamId, found) },
    };
  }
  if (segment === "goals") {
    const teamId = params.team ?? teams[0]?.id;
    if (!teamId) return base;
    const seasons = seasonsFor(ctx, [teamId]);
    const current = goalSeason(ctx.sql, teamId);
    const season = seasons.find((s) => s.id === params.season)?.id ?? current;
    return {
      ...base,
      seasons,
      season,
      goals: goalsView(ctx.sql, teamId, season, writes(teamId)),
    };
  }
  if (segment === "upcoming") {
    const rows = gamesOf(
      ctx,
      { teams, includeSubAsks: true },
      `((games.starts_at > ? AND games.status IN ('scheduled','postponed','cancelled'))
        OR (games.status = 'scheduled' AND games.ends_at > ?
          AND games.team_id IN (SELECT value FROM json_each(?)))
        OR (games.status = 'scheduled' AND MAX(games.starts_at, games.ends_at) + ? > ?
          AND games.id IN (SELECT a.game_id ${invited} AND p.state = 'accepted')))
        ${only} ORDER BY games.starts_at, games.id LIMIT ?`,
      ctx.now,
      ctx.now,
      JSON.stringify(teams.map((t) => t.id)),
      RESULT_WAIT,
      ctx.now,
      ctx.personId ?? "",
      ...args,
      LIMIT,
    );
    return {
      ...base,
      games: gameRows(ctx, rows),
      divider: dividerAt(ctx),
      skip: skipChoices(ctx, team ? [team] : teams),
    };
  }
  const seasons = seasonsFor(ctx, team ? [team.id] : teams.map((t) => t.id));
  const asked = seasons.find((s) => s.id === params.season)?.id;
  // Rally starts with every season and says so.
  const everything =
    params.season === ALL_SEASONS || params.surface === "gameday";
  const playing = asked || everything ? [] : thisSeasons(ctx.sql);
  // Teams in different leagues play this season under different names.
  const current = new Set(
    playing.flatMap((now) =>
      (team ? [team] : teams).some((t) => t.id === now.team)
        ? [now.season]
        : [],
    ),
  );
  const season =
    asked ?? (current.size === 1 ? ([...current][0] ?? null) : null);
  const rows = gamesOf(
    ctx,
    { teams, includeSubAsks: true },
    `(games.status IN ('final','forfeit')
      OR (games.status IN ('postponed','cancelled') AND games.starts_at < ?))${only}${asked ? SEASON_OF : everything ? "" : THIS_SEASON} ORDER BY games.starts_at DESC, games.id LIMIT ?`,
    ctx.now,
    ...args,
    ...(asked ? [asked] : everything ? [] : [JSON.stringify(playing)]),
    LIMIT,
  );
  return {
    ...base,
    seasons,
    season,
    games: gameRows(ctx, rows),
  };
}

/** The game screen; null when the game is not the viewer's to read. */
export function gameView(ctx: PlayerCtx, id: string): PlayerGame | null {
  const row = gamesOf(
    ctx,
    { teams: playerTeams(ctx), includeSubAsks: true },
    "games.id = ?",
    id,
  )[0];
  if (!row) return null;
  const { game: gameRowView, lockerRoom } = detailRow(ctx, row);
  const stage = heroStage(row, ctx.now)?.stage ?? stageAfter(row, ctx.now);
  const asks = invitationFor(gameRowView);
  const names = people(ctx.sql, row.team_id);
  const viewer = ctx.personId ?? "";
  const who = whoIsIn(ctx.sql, id, viewer, row.guest ? "counts" : undefined);
  const published = who.viewerIsSub ? null : playerSlots(ctx, row);
  const takes =
    viewer !== "" &&
    gameRowView.state === "scheduled" &&
    ctx.now < row.starts_at &&
    seated(ctx.sql, id).has(viewer);
  // Someone only asked to sub does not see who holds the duties.
  const duties = (who.viewerIsSub ? [] : gameDuties(ctx.sql, id)).map((d) => {
    const mine = viewer !== "" && d.personId === viewer;
    return {
      duty: d.duty,
      personId: d.personId,
      holder: d.personId ? (names.get(d.personId)?.name ?? "Player") : null,
      number: names.get(d.personId ?? "")?.number ?? "",
      mine,
      mayPass: mine && gameRowView.state === "scheduled",
      mayTake: takes && !d.personId,
      version: dutyVersion(ctx.sql, id, d.duty),
    };
  });
  const final = stateOf(row, ctx.now) === "final";
  const summary =
    final && !who.viewerIsSub ? resultSummary(ctx.sql, id, viewer) : null;
  const stats =
    final && !who.viewerIsSub
      ? gameStats(ctx.sql, id, viewer ? { ownPim: viewer } : {})
      : null;
  const mvpId = final && !who.viewerIsSub ? mvpPerson(ctx.sql, id) : null;
  const resultUrl =
    final && !who.viewerIsSub && ctx.rank(row.team_id) !== null
      ? resultMessage(ctx, id)
      : null;
  return {
    ...gameDayFlag(ctx, [row.team_id]),
    game:
      mvpId && gameRowView.result
        ? {
            ...gameRowView,
            result: {
              ...gameRowView.result,
              mvpPersonId: mvpId,
              mvpNumeral: numberOf(ctx.sql, mvpId, row.team_id) || null,
            },
          }
        : gameRowView,
    hero: {
      stage,
      ...playerGameExtras(ctx.sql, ctx, row.id),
      game: gameRowView,
      counts: countsOf(ctx, row, stage),
      lockerRoom,
      jersey: (row.jersey as "dark" | "light" | null) ?? null,
      until: heroStage(row, ctx.now)?.until ?? null,
      lineup: lineupFor(ctx, row, published),
    },
    whoIsIn: who,
    duties,
    sharpening:
      ctx.sharpeningOn === false ? null : (openOffers(ctx, id)[0] ?? null),
    statsFor: stats ? id : null,
    ask: asks,
    runningLate:
      !who.viewerIsSub &&
      !gameRowView.reconfirm &&
      runningLateOpen(row, ctx.now) &&
      gameRowView.mine?.status === "in",
    ...(resultUrl && { resultUrl }),
    lockerRoom,
    ...(gameRowView.room && { room: gameRowView.room }),
    jersey: (row.jersey as "dark" | "light" | null) ?? null,
    played: stats
      ? {
          ...playedExtras(
            ctx,
            stats,
            published
              ? !published.some((slot) => isSkaterSlot(slot.slot))
              : usesPositions(ctx.sql, row.team_id),
            row.team_id,
          ),
          goals: summary?.goals ?? [],
          goalRows: summary?.goalRows ?? [],
          against: summary?.against ?? [],
        }
      : null,
    lineup: published ? publishedLines(ctx, published, row.team_id) : null,
    rink: row.rink.trim(),
    opponent:
      who.viewerIsSub || ctx.rank(row.team_id) === null
        ? null
        : opponentLines(ctx, row),
    now: ctx.now,
  };
}

/** The game's message once it shows the result. It stays there after its post retires, so `active` is not asked. */
function resultMessage(ctx: PlayerCtx, gameId: string) {
  if (!ctx.guildId) return null;
  const post = ctx.sql
    .exec<{ channel_id: string; message_id: string }>(
      `SELECT channel_id, message_id FROM posts WHERE id = ? AND message_id IS NOT NULL AND lost < 2
       AND (published_phase LIKE 'final%' OR published_phase LIKE 'sheet%')`,
      cardPostId(gameId),
    )
    .toArray()[0];
  return post
    ? `https://discord.com/channels/${ctx.guildId}/${post.channel_id}/${post.message_id}`
    : null;
}

// Player app game fields
const mvpPerson = (sql: Sql, gameId: string) =>
  sql
    .exec<{ person_id: string | null }>(
      "SELECT person_id FROM game_awards WHERE game_id = ? AND award = 'mvp'",
      gameId,
    )
    .toArray()[0]?.person_id ?? null;

/** The published lineup as the players were told it; never a draft or staged changes. */
function publishedLines(
  ctx: PlayerCtx,
  slots: PublishedSlot[],
  teamId: string,
): PlayerGame["lineup"] {
  const names = people(ctx.sql, teamId);
  const placed = (slot: string, personId: string): LineupSlot => ({
    slot,
    personId,
    name: names.get(personId)?.name ?? "Player",
    numeral: names.get(personId)?.number || null,
    position: slotPosition(slot) === "X" ? null : slotPosition(slot),
    mine: personId === ctx.personId,
  });
  const filled = [...slots].sort((a, b) => slotOrder(a.slot, b.slot));
  const lines = new Map<string, LineupSlot[]>();
  for (const s of filled) {
    const kind = slotKind(s.slot);
    if (kind !== "line" && kind !== "pair") continue;
    const label = `${kind === "line" ? "L" : "D"}${slotLine(s.slot)}`;
    lines.set(label, [...(lines.get(label) ?? []), placed(s.slot, s.personId)]);
  }
  return {
    lines: [...lines].map(([label, slots]) => ({ label, slots })),
    goalies: filled
      .filter((s) => slotKind(s.slot) === "goal")
      .map((s) => placed(s.slot, s.personId)),
  };
}

/** Numeral and first position per person for the who-played rows. */
function playedExtras(
  ctx: PlayerCtx,
  played: GameStats,
  matchPositions: boolean,
  teamId: string,
) {
  const names = people(ctx.sql, teamId);
  const ranked = matchPositions ? skaterRanksByPerson(ctx.sql) : null;
  const numeral = (id: string | null) => (id && names.get(id)?.number) || null;
  return {
    goalies: played.goalies.map((p) => ({
      ...p,
      numeral: numeral(p.personId),
      position: "G",
    })),
    skaters: played.skaters.map((p) => ({
      ...p,
      numeral: numeral(p.personId),
      position: (p.personId && ranked?.get(p.personId)?.[0]) || null,
    })),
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
