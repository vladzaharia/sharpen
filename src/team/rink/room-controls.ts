import { ButtonBuilder } from "@discordjs/builders";
import { lockerRoomName } from "../../copy";
import { clock, gameDateTime, weekdayOf } from "../../core/game-clock";
import { gameRinkPath, rinkGuideFor } from "../../core/rink-guides";
import { press } from "../../discord/parts";
import { escapeMarkdown, webUrl } from "../../discord-layout";
import { textEmoji } from "../../emojis";
import { isSnowflake, type MessageRows } from "../../protocol";
import type { CardGame } from "../card";
import { placeLine } from "../place";
import { scheduleRoom, type TeamRoom } from "./room";

type Game = Pick<
  CardGame,
  "id" | "rink" | "locker_room" | "status" | "starts_at" | "time_zone"
>;

export const roomControl = (
  gameId: string,
  guild: string,
  dm: boolean,
  action: string,
) =>
  dm
    ? `tm:dm:${guild}:${gameId}:${action}`
    : `tm:game:${gameId}:${action}:${guild}`;

/** The shared entry never encodes a report, a reporter or whether the team has a room. */
export function roomEntry(game: Game, guild: string, dm = false) {
  if (!isSnowflake(guild) || game.status !== "scheduled" || !game.rink.trim())
    return [];
  return [
    new ButtonBuilder()
      .setStyle(2)
      .setLabel("Rink & room")
      .setCustomId(roomControl(game.id, guild, dm, "rink-room"))
      .toJSON(),
  ];
}

export const checkIn = (game: Game) =>
  rinkGuideFor(game.rink)?.checkIn ??
  `No room yet for ${weekdayOf(gameDateTime(game.starts_at, game.time_zone))} ${clock(game.starts_at, game.time_zone)}`;

/** Channel messages can show the current posting or schedule, never a private report. */
export function sharedPlaceLine(sql: Pick<SqlStorage, "exec">, game: Game) {
  return placeLine({
    rink: game.rink,
    locker_room: scheduleRoom(sql, game.id),
  });
}

/** The line saved with an editable DM includes the source. A posting can confirm the same number. */
export function privatePlaceLine(game: Game, room?: TeamRoom) {
  if (!room) return placeLine(game);
  const rink = placeLine({ rink: game.rink });
  if (!room.label)
    return room.canReport ? `${rink}\n${escapeMarkdown(checkIn(game))}` : rink;
  const source =
    room.source === "official"
      ? "Official"
      : room.source === "team"
        ? `Shared by ${escapeMarkdown(room.reportedBy || "a teammate")}`
        : "Team schedule";
  const label = escapeMarkdown(lockerRoomName(room.label));
  return [rink, `${textEmoji("locker")} **${label}** · ${source}`]
    .filter(Boolean)
    .join("\n");
}

/** For a player authorized on this team. A private link carries only the game and signed server. */
export function roomButtons(
  game: Game,
  room: TeamRoom,
  guild: string,
  dm: boolean,
): MessageRows[number]["components"] {
  const buttons: MessageRows[number]["components"] = [];
  if (room.canReport)
    buttons.push(
      new ButtonBuilder()
        .setStyle(2)
        .setCustomId(roomControl(game.id, guild, dm, "share-room"))
        .setLabel(room.label ? "Update room" : "Share room")
        .toJSON(),
    );
  if (rinkGuideFor(game.rink))
    buttons.push(press("guide", webUrl(gameRinkPath(game.id), guild)));
  return buttons;
}
