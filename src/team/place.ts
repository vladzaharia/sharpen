import { lockerRoomName } from "../copy";
import { escapeMarkdown } from "../discord-layout";
import { textEmoji } from "../emojis";

/** Where a game is played for a Discord message: the rink and the locker room, each with its emoji, only for what is known. Empty when neither is. */
export function placeLine(game: {
  rink: string;
  locker_room?: string | null;
}): string {
  return [
    game.rink.trim()
      ? `${textEmoji("rink")} ${escapeMarkdown(game.rink.trim())}`
      : "",
    game.locker_room?.trim()
      ? `${textEmoji("locker")} ${escapeMarkdown(lockerRoomName(game.locker_room))}`
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Home or away and the jerseys: only what is set. */
export function gameKitLine(game: {
  home: number | null;
  jersey: string | null;
}): string {
  const parts = [
    game.home === 1
      ? `${textEmoji("game_home")} Home`
      : game.home === 0
        ? `${textEmoji("game_away")} Away`
        : "",
    game.jersey === "dark"
      ? `${textEmoji("jersey_dark")} Dark jerseys`
      : game.jersey === "light"
        ? `${textEmoji("jersey_light")} Light jerseys`
        : "",
  ].filter(Boolean);
  return parts.join(" · ");
}
