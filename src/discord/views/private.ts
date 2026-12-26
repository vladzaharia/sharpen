/** What the private views share: their custom ids, the four-button row, who is looking and how a day reads. */

import { Temporal } from "@js-temporal/polyfill";
import {
  clock as clockOf,
  dayAndTime,
  shortDay,
  weekdayOf,
} from "../../core/game-clock";
import { escapeMarkdown } from "../../discord-layout";
import type { Message } from "../../protocol";
import { type CardGame, GAME_SQL, rankRoles, versus } from "../../team/card";
import type { TeamContext } from "../../team/discord-controls";
import { gameWho } from "../../team/games";
import {
  answersOf,
  meId,
  SKIP_GAMES,
  upcomingGames,
} from "../../team/my-games";
import { personOf } from "../../team/positions";
import { lineupSettings } from "../../team/smartmatch/method";
import { type Buttons, press, tabs } from "../parts";

const ZONE = "America/Los_Angeles";

export const guildOf = (context: TeamContext) =>
  context.dm ? (context.i.data?.custom_id?.split(":")[2] ?? "") : "";
/** A control of the private place, in a server or in a direct message. */
export const idOf = (context: TeamContext, action: string, subject = "-") =>
  meId({ dm: context.dm, guildId: guildOf(context) }, subject, action);

/** What an `idOf` control carried as its subject; a DM's id marks it with "mg:". */
export const subjectOf = (context: TeamContext) =>
  context.target.subject.replace(/^mg:/, "");

export type Tab = "next" | "calendar" | "everything";
const ACTION: Record<string, string> = {
  next: "next",
  calendar: "calendar",
  training: "train",
  hone: "train",
  all: "everything",
};
/** The presser's teams that have Hone+. */
export function plusTeams({ core, access, actor }: TeamContext) {
  const sql = core.storage.sql;
  const { rank } = gameWho(sql, rankRoles(core), access, actor);
  return new Set(
    sql
      .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
      .toArray()
      .map((team) => team.id)
      .filter((id) => rank(id) && lineupSettings(sql, id).honePlusEnabled),
  );
}

/** The row under a page: `on` names the page when it is one of the four. */
export const four = (context: TeamContext, on?: Tab): Buttons =>
  tabs(
    on === "everything" ? "all" : on,
    (tab) => idOf(context, ACTION[tab] ?? tab),
    plusTeams(context).size > 0,
  );
/** The row of a view one level down. */
export const under = (context: TeamContext, back: Tab): Buttons => {
  return [
    press("back", idOf(context, "back", back)),
    press("next", idOf(context, "next")),
  ];
};

export const answerTo = (context: TeamContext, message: Message) => {
  if (!context.core.respond) throw new Error("No way to answer privately");
  return context.core.respond(message);
};

/** The presser's upcoming games and answers; no person or no team means none. */
export function seat(context: TeamContext, most: number = SKIP_GAMES) {
  const { core, access, actor } = context;
  const sql = core.storage.sql;
  const personId = personOf(sql, actor.id);
  if (!personId) return undefined;
  const { rank } = gameWho(sql, rankRoles(core), access, actor);
  const onTeam = sql
    .exec<{ id: string }>("SELECT id FROM teams WHERE archived_at IS NULL")
    .toArray()
    .some((team) => rank(team.id));
  if (!onTeam) return undefined;
  const now = Math.floor(Date.now() / 1000);
  const games = upcomingGames(sql, rank, now, most);
  // A game under way, until the final: nothing to answer, still his night.
  const live = sql
    .exec<CardGame>(
      `${GAME_SQL} WHERE games.status = 'scheduled' AND games.archived_at IS NULL AND teams.archived_at IS NULL AND games.starts_at <= ? AND games.ends_at > ? ORDER BY games.starts_at DESC, games.id`,
      now,
      now,
    )
    .toArray()
    .find((game) => rank(game.team_id));
  return {
    personId,
    now,
    games,
    live,
    played: justPlayed(sql, rank, now),
    answers: answersOf(sql, personId, live ? [live, ...games] : games),
    who: {
      personId,
      rank,
      onTeam: () => false,
    },
  };
}
export type Seat = NonNullable<ReturnType<typeof seat>>;

/** Their newest game that is over, until the end of the day after it. */
function justPlayed(
  sql: SqlStorage,
  rank: (teamId: string) => unknown,
  now: number,
) {
  return sql
    .exec<CardGame>(
      `${GAME_SQL} WHERE games.status IN ('scheduled', 'final', 'forfeit') AND games.archived_at IS NULL AND teams.archived_at IS NULL AND games.starts_at <= ? AND games.starts_at > ? AND (games.ends_at <= ? OR games.status <> 'scheduled') ORDER BY games.starts_at DESC, games.id`,
      now,
      now - 3 * 86400,
      now,
    )
    .toArray()
    .find(
      (game) =>
        rank(game.team_id) &&
        Temporal.PlainDate.compare(
          local(now, game.time_zone).toPlainDate(),
          local(game.starts_at, game.time_zone).toPlainDate().add({ days: 1 }),
        ) <= 0,
    );
}

export const local = (at: number, zone = ZONE) =>
  Temporal.Instant.fromEpochMilliseconds(at * 1000).toZonedDateTimeISO(zone);
/** "Thu 17" */
export const day = (game: CardGame) => shortDay(game.starts_at, game.time_zone);
export const weekday = (game: CardGame) =>
  weekdayOf(local(game.starts_at, game.time_zone));
export const clock = (game: CardGame) =>
  clockOf(game.starts_at, game.time_zone, "context");
/** "9:30 PM vs Northshore" */
export const what = (game: CardGame) =>
  `${clock(game)}${game.opponent ? " " : ", "}${escapeMarkdown(versus(game))}`;
/** "Thu Dec 17, 9:30 PM" */
export const typed = (game: CardGame) =>
  dayAndTime(game.starts_at, Date.now() / 1000, game.time_zone, "context");
export const jersey = (game: CardGame) =>
  game.jersey === "dark"
    ? "Dark jersey"
    : game.jersey === "light"
      ? "Light jersey"
      : "";
