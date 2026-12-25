/** The ticket of a game that is off, the words of a change, and the one short line in the channel. */

import type { Core } from "../../core/module";
import { name, press, sentence, ticket } from "../../discord/parts";
import { offPicture } from "../../pictures/game";
import { orWords } from "../../pictures/post";
import type { Message } from "../../protocol";
import { type CardGame, gameExtrasRows, versus } from "../card";
import { meId } from "../my-games";
import { clock, eveningWord, sameDate, sameEvening, weekday } from "./times";
import { gameDay, gameWords } from "./week";

type Game = Pick<
  CardGame,
  "kind" | "opponent" | "starts_at" | "time_zone" | "rink" | "status"
>;

const them = (game: Game) =>
  game.opponent ? `vs ${name(game.opponent)}` : versus(game as CardGame);
const practice = (game: Game) => game.kind === "practice";

/** "Thu vs Northshore", "practice Tue" */
export const shortGame = (game: Game, starts = game.starts_at) => {
  const day = weekday(starts, game.time_zone);
  return practice(game) ? `practice ${day}` : `${day} ${them(game)}`;
};

/** The new start as far as it differs from the old one: the clock on the same date, else day and clock. */
export const movedTo = (game: Game, was: number | null | undefined) =>
  was && sameDate(was, game.starts_at, game.time_zone)
    ? clock(game.starts_at, game.time_zone)
    : gameDay(game);

export const offWord = (game: Game) =>
  game.status === "postponed" ? "postponed" : "cancelled";

const tonight = (game: Game, now: number) =>
  eveningWord(game.starts_at, game.time_zone, now) === "Tonight" &&
  sameEvening(now, game.starts_at, game.time_zone);

/** "tonight is cancelled, 9:30 PM vs Northshore", "Thu 9:30 PM vs Northshore is postponed" */
export const offWords = (game: Game, now: number) =>
  tonight(game, now)
    ? `tonight is ${offWord(game)}, ${clock(game.starts_at, game.time_zone)} ${them(game)}`
    : `${practice(game) ? `practice ${gameDay(game)}` : gameWords(game)} is ${offWord(game)}`;

const capital = (words: string) =>
  words.slice(0, 1).toUpperCase() + words.slice(1);

/** "Thu vs Northshore moved to 10:15 PM" */
export const movedWords = (
  game: Game,
  was: number | null | undefined,
  rinkWas?: string,
) =>
  `${shortGame(game, was ?? game.starts_at)} moved to ${rinkWas ? name(game.rink.trim()) : movedTo(game, was)}`;

/** The next game of the team, for the foot of a cancelled ticket. */
function nextAfter(core: Core, game: CardGame, now: number) {
  return core.storage.sql
    .exec<CardGame>(
      "SELECT * FROM games WHERE team_id = ? AND id <> ? AND status = 'scheduled' AND archived_at IS NULL AND starts_at > ? ORDER BY starts_at, id LIMIT 1",
      game.team_id,
      game.id,
      now,
    )
    .toArray()[0];
}

/** A called-off game has no game answers. Its team events can still be on. */
export function calledOffTicket(
  core: Core,
  game: CardGame,
  now = Math.floor(Date.now() / 1000),
): Message {
  const off = game.status === "postponed";
  const next = off ? undefined : nextAfter(core, game, now);
  const words = gameWords(game);
  const shown = ticket({
    face: orWords(() => offPicture(core, game)),
    say: off
      ? `Postponed: ${words}`
      : tonight(game, now)
        ? `Cancelled: tonight, ${clock(game.starts_at, game.time_zone)} ${them(game)}`
        : `Cancelled: ${practice(game) ? `practice ${gameDay(game)}` : words}`,
    note: off
      ? "The new date is not set. You are asked again when it is"
      : undefined,
    facts: [next && ["calendar", "Next game", gameWords(next)]],
    buttons: [
      [press("calendar", meId({ dm: false, guildId: "" }, "-", "calendar"))],
    ],
  });
  return {
    ...shown,
    components: [...(shown.components ?? []), ...gameExtrasRows(core, game.id)],
  };
}

/** The one line under the ticket for those whose direct messages are closed. */
export function changeLine(say: string, userIds: readonly string[]): Message {
  return {
    ...sentence({
      say: capital(say),
      more: [{ type: 10, content: userIds.map((id) => `<@${id}>`).join(" ") }],
      buttons: [
        press("calendar", meId({ dm: false, guildId: "" }, "-", "calendar")),
      ],
    }),
    allowed_mentions: { parse: [], users: [...userIds] },
  };
}
