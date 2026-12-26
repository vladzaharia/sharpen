import { DUTY_NAMES, lockerRoomName, matchupName } from "../copy";
import { scheduleRange } from "../core/calendar-range";
import { gameDateTime } from "../core/game-clock";
import { resultWords } from "../core/results";
import { localDate } from "../local-time";
import {
  gameRow,
  gamesOf,
  type PlayerCtx,
  playerTeams,
  rowFacts,
} from "../player/games";
import { iceView } from "../player/ice";
import { sharpeningView } from "../player/sharpening";
import { dutiesHeldBy } from "../team/duties";
import { eventsFor } from "../team/game-extras";
import { gamedayAccess, gamedayTeams } from "../team/gameday";
import { publishedLineup, publishedLineups } from "../team/gameday-home";
import { sessionConfig } from "../team/offer-store";
import { playerPrefs } from "../team/player-prefs";
import { teamRoom } from "../team/rink/room";
import { boundSets, listRules, rulesReady } from "../team/rules/store";
import { acceptedSpot } from "../team/sub-seat";
import { seated, seatIn } from "../team/waitlist";
import { assignedRole, benchSheets, captainTask, rollCounts } from "./bench";
import {
  type Agenda,
  type Commitment,
  type DeviceApp,
  deviceScope,
  gameKey,
  deviceKey as key,
  PLAN_LIMIT,
  type PlanKind,
  type Roll,
  replyKey,
  ruleKey,
  shortText,
  startsIn,
  TEAM_WRAP_MS,
  type TeamTask,
} from "./model";
import { limits } from "./planner";
import { deviceTraining } from "./training";

// The foreground read has no access to this player's travel preferences.
// Bound the lookback here and let the planner apply the exact return time.
const maxReturnSeconds =
  (Math.max(limits.skater, limits.goalie) + limits.parking + limits.returning) *
  60;

/** Server-side trip inputs for a single activity. Times are epoch seconds.
 * The venue is for the local comparison with the enrolled trip. */
export type ActivityGame = {
  start: number;
  end: number;
  zone: string;
  practice: boolean;
  final: boolean;
  place: string;
  dressMinutes?: number;
  roll?: Roll;
  teamTask?: TeamTask;
  hasLineup?: true;
  /** A player's own facts for the card. Never a person's name. */
  facts?: ActivityFacts;
};

export type ActivityFacts = {
  /** Added to the push alone, once the rink differs from the start. */
  rink?: string;
  opponent?: string;
  jersey?: string;
  room?: string;
  beer?: true;
  result?: string;
};

/** Recheck the current member and game on each update. Never resolve a
 * device plan ID, a different game on the team or a whole calendar here. */
export function activityGame(
  ctx: PlayerCtx,
  app: DeviceApp,
  gameId: string,
): ActivityGame | null {
  const { sql, personId, now } = ctx;
  if (
    !ctx.teamOn ||
    !personId ||
    !gameId ||
    (app !== "player" && app !== "gameday")
  )
    return null;
  const game = sql
    .exec<{
      team_id: string;
      starts_at: number;
      ends_at: number;
      time_zone: string;
      kind: string;
      status: "scheduled" | "final";
      rink: string;
      dress_minutes: number | null;
      roll_call_confirmed_at: number | null;
      opponent: string;
      jersey: string | null;
      goals_for: number | null;
      goals_against: number | null;
      result: string | null;
      decided_in: string | null;
    }>(
      `SELECT g.team_id, g.starts_at, g.ends_at, g.time_zone, g.kind, g.status,
       g.rink, g.dress_minutes, g.roll_call_confirmed_at, g.opponent, g.jersey,
       g.goals_for, g.goals_against, g.result, g.decided_in
     FROM games g JOIN teams t ON t.id = g.team_id
     WHERE g.id = ? AND g.archived_at IS NULL AND t.archived_at IS NULL
       AND g.time_issue IS NULL AND g.ends_at > ?
       AND (g.status = 'scheduled' OR (g.status = 'final' AND g.starts_at <= ?))
       AND (? = 'gameday' OR NOT EXISTS (
         SELECT 1 FROM attendance m WHERE m.game_id = g.id AND m.person_id = ?
         AND m.status IN ('no_show','excused')))`,
      gameId,
      now - (app === "gameday" ? TEAM_WRAP_MS / 1000 : maxReturnSeconds),
      now,
      app,
      personId,
    )
    .toArray()[0];
  if (!game) return null;
  const { team_id: teamId, starts_at: start, ends_at: end } = game;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    end <= start ||
    end - start > 7 * 86400
  )
    return null;
  const final = game.status === "final";
  let roll: Roll | undefined;
  let teamTask: TeamTask | undefined;
  let hasLineup = false;
  if (app === "gameday") {
    const seat = gamedayAccess(sql, { rank: ctx.rank }, teamId);
    if (seat !== "captain" && seat !== "alternate") return null;
    teamTask = captainTask(
      sql,
      gameId,
      game.roll_call_confirmed_at,
      final || now >= end,
    );
    // Skip the publication and attendance reads outside the team window.
    if (!final && now < end && start - now <= 3 * 3600) {
      const publication = publishedLineup(sql, gameId);
      if (teamTask === "bench" || now >= start) {
        hasLineup = Boolean(
          publication?.at &&
            publication.lines.some(
              (line) =>
                line.kind !== "scratch" &&
                line.kind !== "unplaced" &&
                line.slots.length,
            ),
        );
      }
      if (game.roll_call_confirmed_at === null)
        roll = rollCounts(
          sql,
          gameId,
          teamId,
          true,
          game.kind === "practice",
          publication,
        );
    }
  } else {
    // A former member's RSVP grants no access. An accepted sub can still
    // follow the scheduled game, with the same return boundary as Stride.
    if (
      !ctx.rank(teamId) &&
      (final ||
        (end <= now &&
          localDate(start, ctx.zone) !== localDate(now, ctx.zone)) ||
        !acceptedSpot(sql, gameId, personId))
    )
      return null;
    if (!seated(sql, gameId).has(personId)) return null;
  }
  return {
    start,
    end,
    zone: game.time_zone,
    practice: game.kind === "practice",
    final,
    place: shortText(game.rink, 500),
    ...(game.dress_minutes !== null && { dressMinutes: game.dress_minutes }),
    ...(roll && { roll }),
    ...(teamTask && { teamTask }),
    ...(hasLineup && { hasLineup: true as const }),
    ...(app === "player" && {
      facts: activityFacts(ctx, gameId, teamId, personId, game, final),
    }),
  };
}

const NUMBERED_ROOM =
  /^(?:Locker rooms? )?(?:\d{1,2}|[A-Z])(?: ?& ?(?:\d{1,2}|[A-Z]))?$/;

// The same rows the reader's game page shows them: the locker room and their
// duty go to members of the team only, never to a sub from outside.
function activityFacts(
  ctx: PlayerCtx,
  gameId: string,
  teamId: string,
  personId: string,
  game: {
    kind: string;
    opponent: string;
    jersey: string | null;
    goals_for: number | null;
    goals_against: number | null;
    result: string | null;
    decided_in: string | null;
  },
  final: boolean,
): ActivityFacts {
  const { sql, now } = ctx;
  const member = Boolean(ctx.rank(teamId));
  // A room can be typed freely; only a numbered or lettered one leaves in a
  // push, so that it never carries a person's name or an address.
  const room =
    member && !final && lockerRoomName(teamRoom(sql, gameId, now)?.label ?? "");
  const beer =
    member &&
    dutiesHeldBy(sql, [{ id: gameId, team_id: teamId }], personId)
      .get(gameId)
      ?.some(({ duty }) => duty === "beer");
  return {
    ...(game.kind !== "practice" &&
      game.opponent.trim() && { opponent: shortText(game.opponent, 64) }),
    ...(game.jersey && { jersey: shortText(game.jersey, 64) }),
    ...(room && NUMBERED_ROOM.test(room) && { room }),
    ...(beer && { beer: true as const }),
    ...(final &&
      game.goals_for !== null &&
      game.goals_against !== null && {
        result: resultWords(game.goals_for, game.goals_against, {
          result: game.result,
          decidedIn: game.decided_in,
        }),
      }),
  };
}

function games(
  ctx: PlayerCtx,
  teams: Agenda["teams"],
  scope: string,
  rally: boolean,
  start: number,
  end: number,
) {
  const { sql, personId, now } = ctx;
  // Rally gets only teams where this member holds an active leadership seat.
  // A player returning in Stride also needs their own confirmed place below.
  const rows = gamesOf(
    ctx,
    { teams, includeSubAsks: rally ? false : "accepted" },
    `games.starts_at < ? AND games.time_issue IS NULL AND (
       (games.starts_at >= ? AND games.status IN ('scheduled','postponed','cancelled'))
       OR (games.status = 'scheduled' AND games.ends_at > ?)
       OR (games.status IN ('scheduled','final') AND games.starts_at BETWEEN ? AND ?
         AND games.ends_at > ? AND (? = 1 OR EXISTS (SELECT 1 FROM availability a
           WHERE a.game_id = games.id AND a.person_id = ? AND a.status = 'in')))
     )
     ORDER BY games.starts_at, games.id LIMIT ?`,
    end,
    start,
    now,
    start - 86400,
    now,
    now - (rally ? TEAM_WRAP_MS / 1000 : maxReturnSeconds),
    Number(rally),
    personId ?? "",
    PLAN_LIMIT + 1,
  );
  // Some existing row projections use one bind per game. Stay within SQLite's parameter budget.
  const views = [];
  for (let i = 0; i < rows.length; i += 50) {
    const batch = rows.slice(i, i + 50);
    const facts = rowFacts(ctx, batch);
    for (const row of batch)
      views.push({
        row,
        game: gameRow(ctx, row, facts),
        guest: facts.answers.get(row.id)?.guest === 1,
        slot: facts.spots.get(row.id)?.slot,
        duties: !rally && !row.guest ? facts.duties.get(row.id) : undefined,
      });
  }
  // The player's display state changes at puck drop. A scheduled game still
  // needs its published lines on the captain's phone until the game ends.
  const publications = rally
    ? publishedLineups(
        sql,
        rows
          .filter((game) => game.status === "scheduled" && game.ends_at > now)
          .map((game) => game.id),
      )
    : undefined;
  const published = publications && benchSheets(sql, publications);
  const next = new Set<string>();
  const entries: Commitment[] = [];
  for (const { row, game, guest, slot, duties } of views) {
    if (game.guest && game.guest.state !== "accepted") continue;
    const { id, teamId, teamName, startsAt, endsAt } = game;
    const cancelled = game.state === "cancelled" || game.state === "postponed";
    const upcoming = !cancelled && game.state !== "final" && endsAt > now;
    // Accepting a sub ask grants game access. Only a current seat confirms
    // the trip, including after a date change or suspension.
    const mine =
      !rally &&
      !cancelled &&
      !!personId &&
      game.mine?.status === "in" &&
      !game.waitlist &&
      !game.reconfirm &&
      seated(sql, id).has(personId);
    const returnOnly =
      game.state === "final" || (startsAt < start && endsAt <= now);
    if (returnOnly && !rally && (!mine || game.guest || game.mark)) continue;
    // Only a member's game row carries a room. Device plans need the label
    // alone and must never fall back to an older locker in the staff schedule.
    const room = upcoming && !returnOnly && !game.guest && game.room?.label;
    const reply =
      !rally &&
      personId &&
      !game.guest &&
      !cancelled &&
      startsAt > now &&
      (!game.mine || game.reconfirm)
        ? replyKey(scope, game)
        : undefined;
    const counts =
      rally && upcoming && (!next.has(teamId) || startsAt - now <= 86400);
    const task =
      rally && !cancelled && endsAt + TEAM_WRAP_MS / 1000 > now
        ? captainTask(sql, id, row.roll_call_confirmed_at, !upcoming)
        : undefined;
    if (upcoming) next.add(teamId);
    entries.push({
      teamId,
      gameId: id,
      ...(returnOnly && { returnOnly }),
      dressMinutes: row.dress_minutes ?? undefined,
      ...(!rally && {
        role:
          assignedRole(slot) ??
          (personId ? seatIn(sql, row, personId, guest) : "skater"),
      }),
      declined: !rally && !game.reconfirm && game.mine?.status === "out",
      plan: {
        id: gameKey(id),
        kind: game.kind === "practice" ? "practice" : "game",
        title: shortText(matchupName(teamName, game)),
        team: shortText(teamName),
        ...(upcoming &&
          game.kind !== "practice" &&
          game.opponent.trim() && {
            opponent: shortText(game.opponent, 64),
          }),
        place: shortText(row.rink, 500),
        start: startsAt * 1000,
        end: endsAt * 1000,
        zone: game.timeZone,
        confirmed: !cancelled && (rally || mine),
        cancelled,
        ...(rally && !cancelled && { captain: true }),
        ...(task && { teamTask: task }),
        ...(game.state === "final" && { final: true }),
        ...(!returnOnly && row.jersey && { jersey: shortText(row.jersey) }),
        ...(room && { room: shortText(room) }),
        ...(!rally &&
          !returnOnly &&
          game.spot && { spot: shortText(game.spot) }),
        ...(!returnOnly &&
          duties?.length && {
            // Keep existing completions for the first assignment. A handoff
            // creates a new task even if the same player gets it back.
            dutyIds: duties.map(({ duty, version, setAt }) =>
              version <= 1
                ? key(scope, id, duty)
                : key(scope, id, duty, version, setAt),
            ),
            duties: duties.map(({ duty }) => DUTY_NAMES[duty]),
          }),
        ...(reply && { reply }),
        ...(upcoming && published?.get(id)),
        ...(counts && {
          roll: rollCounts(
            sql,
            id,
            teamId,
            row.roll_call_confirmed_at === null && startsAt - now <= 3 * 3600,
            game.kind === "practice",
            publications?.get(id),
          ),
        }),
      },
    });
  }
  return entries;
}

function addIce(
  ctx: PlayerCtx,
  params: { from: string; to: string },
  entries: Commitment[],
  incomplete: Set<PlanKind>,
) {
  const ice = iceView(ctx, params);
  // Missing data after a rink import failure is not a cancellation.
  if (
    ice.status === "unavailable" ||
    ice.arenas.some((a) =>
      a.listings.some((l) => l.weeks.some((w) => w.stale || !w.through)),
    )
  )
    incomplete.add("ice");
  for (const s of ice.sessions) {
    if (!s.mine) continue;
    entries.push({
      role: s.as ?? s.defaultAs,
      plan: {
        id: `ice-${key(s.rinkId, s.key)}`,
        kind: "ice",
        title: shortText(s.title),
        place: shortText(
          [s.rinkName, s.surface].filter(Boolean).join(" · "),
          500,
        ),
        start: s.startsAt * 1000,
        end: s.endsAt * 1000,
        zone: ice.iceTimeZone ?? ctx.zone,
        confirmed: true,
        cancelled: false,
      },
    });
  }
}

function addBookings(
  ctx: PlayerCtx,
  entries: Commitment[],
  start: number,
  end: number,
) {
  const { sql } = ctx;
  const related = new Map(
    entries.filter((e) => e.gameId).map((e) => [e.gameId, e.plan]),
  );
  for (const r of sharpeningView(ctx).reservations) {
    if (!startsIn(r.at, start, end)) continue;
    const slot = sessionConfig(sql, r.sessionId)?.slotMinutes ?? 5;
    const offer =
      ctx.teamOn &&
      sql
        .exec<{ game_id: string }>(
          "SELECT game_id FROM sharpen_offers WHERE session_id = ? AND user_id = ? AND outcome = 'reserved' ORDER BY decided_at DESC LIMIT 1",
          r.sessionId,
          ctx.actorId,
        )
        .toArray()[0];
    const gameId =
      offer && related.has(offer.game_id) ? offer.game_id : undefined;
    entries.push({
      gameId,
      plan: {
        id: `cut-${key(r.sessionId)}`,
        kind: "sharpening",
        title: shortText(
          ["Skate drop-off", r.description].filter(Boolean).join(" · "),
        ),
        place: gameId ? (related.get(gameId)?.place ?? "") : "",
        start: r.at * 1000,
        end: (r.at + slot * 60) * 1000,
        zone: ctx.zone,
        confirmed: true,
        cancelled: false,
      },
    });
  }
}

/** Read a single consistent, signed-in view. All membership checks happen in the club's Workshop. */
export function deviceAgenda(
  viewer: PlayerCtx,
  app: DeviceApp,
  guild: string,
  at: number,
): Agenda | null {
  // A rank can require a league roster lookup. Share it across seats, games
  // and training for this synchronous read only, never across refreshes.
  const ranks = new Map<string, ReturnType<PlayerCtx["rank"]>>();
  const ctx: PlayerCtx = {
    ...viewer,
    rank(id) {
      if (!ranks.has(id)) ranks.set(id, viewer.rank(id));
      return ranks.get(id) ?? null;
    },
  };
  const rally = app === "gameday";
  const scope = deviceScope(guild, ctx.actorId);
  const today = gameDateTime(ctx.now, ctx.zone).toPlainDate();
  const { from, to, start, end } = scheduleRange(ctx, {
    from: today.toString(),
    to: today.add({ days: 55 }).toString(),
  });
  const captains =
    rally && ctx.teamOn
      ? new Set(gamedayTeams(ctx.sql, { rank: ctx.rank }, "seats"))
      : null;
  if (rally && !captains?.size) return null;
  const teams = ctx.teamOn
    ? playerTeams(ctx).filter((team) => !captains || captains.has(team.id))
    : [];
  const entries = ctx.teamOn ? games(ctx, teams, scope, rally, start, end) : [];
  const incomplete = new Set<PlanKind>();
  if (ctx.teamOn) {
    for (const e of eventsFor(ctx.sql, teams, start, end, ctx)) {
      entries.push({
        teamId: e.teamId,
        gameId: e.gameId ?? undefined,
        declined: !rally && e.myAnswer === "out",
        plan: {
          id: `event-${key(e.id)}`,
          kind: "event",
          title: shortText(e.title),
          team: e.teamName && shortText(e.teamName),
          place: shortText(e.place, 500),
          start: e.startsAt * 1000,
          end: e.endsAt * 1000,
          zone: e.timeZone ?? ctx.zone,
          confirmed: !e.cancelled && (rally || e.myAnswer === "in"),
          cancelled: e.cancelled,
        },
      });
    }
  }
  if (!rally) {
    if (ctx.sharpeningOn) addBookings(ctx, entries, start, end);
    addIce(ctx, { from, to }, entries, incomplete);
  }
  entries.sort(
    (a, b) => a.plan.start - b.plan.start || a.plan.id.localeCompare(b.plan.id),
  );
  if (entries.length > PLAN_LIMIT) {
    for (const { plan } of entries.splice(PLAN_LIMIT))
      incomplete.add(plan.kind);
    incomplete.add("busy");
  }
  // Index titles and citations only. A disabled or revised book must drop
  // out on the next live read. Neither a rule body nor a player is indexed.
  const rules =
    ctx.teamOn && rulesReady(ctx.sql)
      ? listRules(ctx.sql, boundSets(ctx.sql), "reference")
          .slice(0, 320)
          .map((rule) => {
            const id = ruleKey(rule);
            const query = new URLSearchParams({ guild });
            if (rally && teams[0]) query.set("team", teams[0].id);
            query.set("rule", id);
            const path = rally
              ? "/apps/gameday/team/rules"
              : "/apps/player/rules";
            return {
              id,
              title: shortText(
                [rule.citation, rule.title].filter(Boolean).join(" · "),
                200,
              ),
              path: `${path}?${query}`,
            };
          })
      : [];
  const available =
    !rally &&
    ctx.teamOn &&
    ctx.personId &&
    playerPrefs(ctx.sql, ctx.personId, ctx.now).subAvailableUntil;
  const training = deviceTraining(ctx, guild, app, teams);
  return {
    app,
    guild,
    ...(available && { subAvailableUntil: available * 1000 }),
    scope,
    rules,
    ...(training.length && { training }),
    at,
    zone: ctx.zone,
    from: start * 1000,
    to: end * 1000,
    expires: at + 36 * 3600 * 1000,
    teams,
    entries,
    ...(incomplete.size && { incomplete: [...incomplete] }),
  };
}
