import { lockerRoomName } from "../copy";
import { escapeMarkdown } from "../discord-layout";
import { textEmoji } from "../emojis";

/** Only the known parts of a game's location. Discord decorates and escapes them. */
export function placeLine(
  game: {
    rink: string;
    locker_room?: string | null;
  },
  format: "discord" | "plain" = "discord",
): string {
  const part = (key: "rink" | "locker", text: string) =>
    !text || format === "plain"
      ? text
      : `${textEmoji(key)} ${escapeMarkdown(text)}`;
  return [
    part("rink", game.rink.trim()),
    part(
      "locker",
      game.locker_room?.trim() ? lockerRoomName(game.locker_room) : "",
    ),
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
