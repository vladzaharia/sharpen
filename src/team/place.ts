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
