import { iceVariant } from "../copy";
import { PACKS } from "../stick-puck/packs";
import { eventsFor } from "../team/game-extras";
import {
  DAY,
  gameDayFlag,
  gameRow,
  gameRows,
  gamesOf,
  gamesView,
  gameView,
  heroFor,
  myAsks,
  type PlayerCtx,
  playerTeams,
} from "./games";
import { iceView } from "./ice";
import { meView, personView } from "./people";
import { rulesView } from "./rules";
import { defaultAs, iceOrOff, iceSession, scheduleView } from "./schedule";
import { openOffers, sharpeningView } from "./sharpening";
import type {
  HomeIce,
  PlayerHome,
  PlayerReply,
  PlayerView,
  StreamItem,
} from "./views";

const WEEK = 7 * DAY;

// Calendar is authoritative for availability. Keep the personal stream for
// actual commitments and never send attendees with an unpicked session.
function openings(
  ice: HomeIce[],
  hero: PlayerHome["hero"],
  stream: StreamItem[],
) {
  const busy: { startsAt: number; endsAt: number }[] = [];
  if (hero && hero.game.mine?.status !== "out") busy.push(hero.game);
  for (const item of stream) {
    if (item.kind === "ice") busy.push(item.session);
    else if (item.kind === "event") {
      if (item.event.myAnswer === "in" && !item.event.cancelled)
        busy.push(item.event);
    } else if (item.kind !== "ask" && item.game.mine?.status === "in") {
      busy.push(item.game);
    }
  }
  const next: HomeIce[] = [];
  for (const item of ice.sort((a, b) => a.startsAt - b.startsAt)) {
    if (busy.some((b) => item.startsAt < b.endsAt && item.endsAt > b.startsAt))
      continue;
    // A calendar can serve two distinct venues at the same street address.
    if (
      next.some(
        (n) =>
          n.startsAt === item.startsAt &&
          n.rinkId === item.rinkId &&
          n.rinkName === item.rinkName &&
          n.kind === item.kind &&
          n.group === item.group,
      )
    )
      continue;
    next.push(item);
    if (next.length === 3) break;
  }
  return next;
}

/** My next game, replies by deadline, other commitments, my last game and separate ice listings. */
export function homeView(ctx: PlayerCtx): PlayerHome {
  const { sql, now } = ctx;
  const teams = playerTeams(ctx);
  const teamIds = teams.map((team) => team.id);
  const hero = heroFor(ctx, teams);
  const stream: StreamItem[] = myAsks(ctx).map((ask) => ({
    kind: "ask",
    actBy: ask.until,
    ask,
  }));
  for (const game of gameRows(
    ctx,
    gamesOf(
      ctx,
      { teams, includeSubAsks: "accepted" },
      "games.starts_at > ? AND games.starts_at <= ? AND games.status = 'scheduled' ORDER BY games.starts_at, games.id",
      now,
      now + WEEK,
    ),
  )) {
    if (game.id === hero?.game.id) continue;
    stream.push(
      game.reconfirm
        ? { kind: "time-changed", actBy: game.startsAt, game }
        : !game.mine
          ? { kind: "unanswered", actBy: game.startsAt, game }
          : { kind: "game", actBy: null, startsAt: game.startsAt, game },
    );
  }
  const picks =
    ctx.iceOn === false
      ? null
      : iceOrOff(
          ctx.core,
          {
            start: now - DAY,
            end: now + WEEK + 1,
            userId: ctx.actorId,
          },
          now * 1000,
        );
  const options: HomeIce[] = [];
  if (picks?.area) {
    const role = defaultAs(ctx);
    for (const arena of picks.arenas)
      for (const s of arena.sessions) {
        if (s.endsAt <= now || s.startsAt > now + WEEK) continue;
        // Only skater spots determine "full". Calendar may still offer a goalie place.
        if (!s.mine && s.startsAt <= now) continue;
        const session = iceSession(arena, s, role, picks.area);
        if (!s.mine) {
          const {
            key,
            kind,
            kindName,
            rinkId,
            rinkName,
            surface,
            group,
            startsAt,
            endsAt,
          } = session;
          if (
            session.canGo &&
            (kind !== "drop-in" || session.goingAs.includes(role))
          ) {
            options.push({
              key,
              kind,
              kindName,
              rinkId,
              rinkName,
              surface,
              group: iceVariant(session.name, group) || null,
              startsAt,
              endsAt,
            });
          }
          continue;
        }
        const url = arena.urls[s.kind];
        stream.push({
          kind: "ice",
          actBy: null,
          startsAt: s.startsAt,
          session: {
            ...session,
            source: url
              ? {
                  url,
                  areaName: PACKS[picks.area].name,
                  timeZone: PACKS[picks.area].timeZone,
                }
              : undefined,
          },
        });
      }
  }
  for (const event of eventsFor(sql, teams, now, now + WEEK, ctx))
    stream.push({
      kind: "event",
      actBy: null,
      startsAt: event.startsAt,
      event,
    });
  const when = (item: StreamItem) =>
    item.actBy ?? ("startsAt" in item ? item.startsAt : 0);
  stream.sort(
    (a, b) =>
      Number(b.actBy !== null) - Number(a.actBy !== null) || when(a) - when(b),
  );
  const last = gamesOf(
    ctx,
    { teams },
    "games.status IN ('final','forfeit') AND games.starts_at <= ? ORDER BY games.starts_at DESC, games.id LIMIT 2",
    now,
  ).find((row) => row.id !== hero?.game.id);
  const availableIce = openings(options, hero, stream);
  return {
    ...gameDayFlag(ctx, teamIds),
    hero,
    stream,
    ...(availableIce.length && { availableIce }),
    lastGame: last ? gameRow(ctx, last) : null,
    sharpening: ctx.sharpeningOn === false ? [] : openOffers(ctx),
    teams,
    timeZone: ctx.zone,
    now,
  };
}

/** One read of the Player app; null when what it names is not the viewer's to read. */
export function playerRead(
  ctx: PlayerCtx,
  view: PlayerView,
  params: Record<string, string | undefined>,
): PlayerReply | null {
  switch (view) {
    case "home":
      return homeView(ctx);
    case "games":
      return gamesView(ctx, params);
    case "game":
      return gameView(ctx, params.id ?? "");
    case "person":
      return personView(ctx, params.id ?? "", params);
    case "me":
      return meView(ctx, params);
    case "ice":
      return iceView(ctx, params);
    case "schedule":
      return scheduleView(ctx, params);
    case "sharpening": {
      const view = sharpeningView(ctx);
      if (view.registered && ctx.personId && ctx.teamOn !== false) {
        // Use the same access as Home, including an accepted sub appearance.
        // An RSVP or an unresolved game sheet is not proof of skating.
        view.appearances = gamesOf(
          ctx,
          { teams: playerTeams(ctx), includeSubAsks: "accepted" },
          `games.ends_at <= ? AND games.status IN ('final','scheduled')
           AND games.id IN (SELECT game_id FROM attendance
             WHERE person_id = ? AND status IN ('here','late')
             AND (disagreement IS NULL OR resolved_at IS NOT NULL))
           ORDER BY games.starts_at DESC, games.id LIMIT 60`,
          ctx.now,
          ctx.personId,
        ).map((game) => ({
          gameId: game.id,
          at: game.starts_at,
          practice: game.kind === "practice",
        }));
      }
      return view;
    }
    case "rules":
      return rulesView(ctx, params);
    default:
      return null;
  }
}
