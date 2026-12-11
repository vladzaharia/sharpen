import { Temporal } from "@js-temporal/polyfill";
import {
  DAY,
  gameDayFlag,
  gameRow,
  gamesOf,
  gamesView,
  gameView,
  heroFor,
  myAsks,
  type PlayerCtx,
  playerTeams,
} from "./games";
import { meView, personView } from "./people";
import { rulesView } from "./rules";
import {
  defaultAs,
  eventsFor,
  iceOrOff,
  iceSession,
  scheduleView,
} from "./schedule";
import { openOffers, sharpeningView } from "./sharpening";
import type { PlayerHome, PlayerReply, PlayerView, StreamItem } from "./views";

const WEEK = 7 * DAY;

/** Home: my next game, what needs me in the next seven days by deadline, then what is only news, then my last game. Mine only. */
export function homeView(ctx: PlayerCtx): PlayerHome {
  const { sql, now } = ctx;
  const hero = heroFor(ctx);
  const stream: StreamItem[] = myAsks(ctx).map((ask) => ({
    kind: "ask",
    actBy: ask.until,
    ask,
  }));
  const mine = (teamId: string) => ctx.rank(teamId) !== null;
  for (const row of gamesOf(
    ctx,
    "games.starts_at > ? AND games.starts_at <= ? AND games.status = 'scheduled' ORDER BY games.starts_at, games.id",
    now,
    now + WEEK,
  )) {
    if (!mine(row.team_id) || row.id === hero?.game.id) continue;
    const game = gameRow(ctx, row);
    stream.push(
      game.reconfirm
        ? { kind: "time-changed", actBy: row.starts_at, game }
        : !game.mine
          ? { kind: "unanswered", actBy: row.starts_at, game }
          : { kind: "game", actBy: null, startsAt: row.starts_at, game },
    );
  }
  const from = Temporal.Instant.fromEpochMilliseconds(now * 1000)
    .toZonedDateTimeISO(ctx.zone)
    .toPlainDate();
  const picks = iceOrOff(
    ctx.core,
    {
      from: from.toString(),
      to: from.add({ days: 8 }).toString(),
      mine: true,
      userId: ctx.actorId,
    },
    now * 1000,
  );
  for (const arena of picks.arenas)
    for (const s of arena.sessions)
      if (s.endsAt > now && s.startsAt <= now + WEEK)
        stream.push({
          kind: "ice",
          actBy: null,
          startsAt: s.startsAt,
          session: iceSession(arena, s, defaultAs(ctx)),
        });
  const teamIds = playerTeams(ctx).map((t) => t.id);
  for (const event of eventsFor(sql, teamIds, now, now + WEEK, {
    personId: ctx.personId,
    now,
  }))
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
    "games.status IN ('final','forfeit') AND games.starts_at <= ? ORDER BY games.starts_at DESC, games.id LIMIT 5",
    now,
  ).find((row) => mine(row.team_id) && row.id !== hero?.game.id);
  const teams = playerTeams(ctx);
  return {
    ...gameDayFlag(
      ctx,
      teams.map((t) => t.id),
    ),
    hero,
    stream,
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
    case "schedule":
      return scheduleView(ctx, params);
    case "sharpening":
      return sharpeningView(ctx);
    case "rules":
      return rulesView(ctx, params);
    default:
      return null;
  }
}
