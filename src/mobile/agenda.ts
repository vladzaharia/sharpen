import { DUTY_NAMES, matchupName } from "../copy";
import { scheduleRange } from "../core/calendar-range";
import { gameDateTime } from "../core/game-clock";
import {
  gameRow,
  gamesOf,
  type PlayerCtx,
  playerTeams,
  rowFacts,
} from "../player/games";
import { iceView } from "../player/ice";
import { sharpeningView } from "../player/sharpening";
import { eventsFor } from "../team/game-extras";
import { gamedayTeams } from "../team/gameday";
import { publishedLineups } from "../team/gameday-home";
import { sessionConfig } from "../team/offer-store";
import { playerPrefs } from "../team/player-prefs";
import { boundSets, listRules, rulesReady } from "../team/rules/store";
import { seated, seatIn } from "../team/waitlist";
import { assignedRole, benchSheets, rollCounts } from "./bench";
import {
  type Agenda,
  type Commitment,
  type DeviceApp,
  deviceScope,
  gameKey,
  deviceKey as key,
  PLAN_LIMIT,
  type PlanKind,
  replyKey,
  ruleKey,
  shortText,
  startsIn,
} from "./model";
import { limits } from "./planner";

// The foreground read has no access to this player's travel preferences.
// Bound the lookback here and let the planner apply the exact return time.
const maxReturnSeconds =
  (Math.max(limits.skater, limits.goalie) + limits.parking + limits.returning) *
  60;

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
    now - maxReturnSeconds,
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
    if (upcoming) next.add(teamId);
    entries.push({
      teamId,
      gameId: id,
      ...(returnOnly && { returnOnly }),
      dressMinutes: row.dress_minutes ?? undefined,
      role:
        assignedRole(slot) ??
        (personId ? seatIn(sql, row, personId, guest) : "skater"),
      declined: !rally && !game.reconfirm && game.mine?.status === "out",
      plan: {
        id: gameKey(id),
        kind: game.kind === "practice" ? "practice" : "game",
        title: shortText(matchupName(teamName, game)),
        team: shortText(teamName),
        place: shortText(row.rink, 500),
        start: startsAt * 1000,
        end: endsAt * 1000,
        zone: game.timeZone,
        confirmed: !cancelled && (rally || mine),
        cancelled,
        ...(rally && !cancelled && { captain: true }),
        ...(game.state === "final" && { final: true }),
        ...(!returnOnly && row.jersey && { jersey: shortText(row.jersey) }),
        ...(!returnOnly &&
          row.locker_room && { room: shortText(row.locker_room) }),
        ...(!returnOnly && game.spot && { spot: shortText(game.spot) }),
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
            now,
            startsAt,
            endsAt,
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
  ctx: PlayerCtx,
  app: DeviceApp,
  guild: string,
  at: number,
): Agenda | null {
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
  if (ctx.sharpeningOn) addBookings(ctx, entries, start, end);
  addIce(ctx, { from, to }, entries, incomplete);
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
  return {
    app,
    guild,
    ...(available && { subAvailableUntil: available * 1000 }),
    scope,
    rules,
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
