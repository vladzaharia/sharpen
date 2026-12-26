import {
  ButtonBuilder,
  LabelBuilder,
  ModalBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { REQUEST_OUT_OF_DATE, ROOM_MAX } from "../../copy";
import { dayAndTime } from "../../core/game-clock";
import { runMutation } from "../../core/ledger";
import { rowsOfFour, ticket } from "../../discord/parts";
import { escapeMarkdown } from "../../discord-layout";
import { privateMessage, privateReply } from "../../discord-ui";
import { textEmoji } from "../../emojis";
import { InputError } from "../../errors";
import { isSnowflake } from "../../protocol";
import { sha256Hex } from "../../sha256";
import { type CardGame, GAME_SQL, gameName } from "../card";
import type { TeamContext, TeamHandler } from "../discord";
import { dmGuild, refusalRows } from "../dm";
import { standing } from "../game-discord";
import { gameKitLine } from "../place";
import { reportRoom, teamRoom } from "./room";
import {
  checkIn,
  privatePlaceLine,
  roomButtons,
  roomControl,
} from "./room-controls";

const fingerprint = (...parts: unknown[]) =>
  sha256Hex(new TextEncoder().encode(JSON.stringify(parts)));

function read(context: TeamContext) {
  const { i, dm, core, actor, target } = context;
  const guild = dm ? dmGuild(i) : i.guild_id;
  if (
    !isSnowflake(guild) ||
    guild !== core.storage.kv.get("guild-id") ||
    (!dm && target.arg !== guild)
  )
    return;
  const sql = core.storage.sql;
  const now = Math.floor(Date.now() / 1000);
  const game = sql
    .exec<CardGame>(
      `${GAME_SQL} WHERE games.id=? AND games.status='scheduled' AND games.ends_at>?
      AND games.archived_at IS NULL AND teams.archived_at IS NULL`,
      target.subject,
      now,
    )
    .toArray()[0];
  const seat = standing(context, actor);
  if (!game?.rink.trim() || !seat?.who.rank(game.team_id)) return;
  const room = teamRoom(sql, game.id, now);
  if (!room) return;
  const control = (action: string) => roomControl(game.id, guild, dm, action);
  // The field ID carries the exact assignment viewed by this member. The DM
  // routing ID stays short enough for a game UUID and Discord's guild ID.
  const fieldId = `room:${fingerprint(guild, dm, actor.id, seat.personId, game.team_id, game.id, room.revision)}`;
  return { context, game, room, seat, guild, fieldId, control, now };
}
type View = NonNullable<ReturnType<typeof read>>;

function panel(s: View, outcome?: string) {
  const {
    context: { i, dm },
    game,
    guild,
    room,
  } = s;
  const button = (id: string, label: string) =>
    new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(2).toJSON();
  const reply = ticket({
    say: gameName(game),
    facts: [
      `${textEmoji("game")} Game ${dayAndTime(game.starts_at, s.now, game.time_zone)}`,
      privatePlaceLine(game, room),
      gameKitLine(game),
      outcome ? escapeMarkdown(outcome) : "",
    ].filter(Boolean),
    above: rowsOfFour([
      {
        type: 1,
        components: [
          ...roomButtons(game, room, guild, dm),
          button(s.control("room-refresh"), "Refresh"),
          dm
            ? button(`tm:dm:${guild}:-:my-games`, "My games")
            : button(`tm:me:${game.team_id}:team`, "Back to team"),
        ],
      },
    ]),
  });
  // An original game-day DM keeps its lineup, attendance and reminder controls.
  // Its delivery record drives the same edit as every other teammate's DM.
  return privateMessage(reply, i);
}

function compose(s: View) {
  const input = new TextInputBuilder()
    .setCustomId(s.fieldId)
    .setStyle(1)
    .setRequired(true)
    .setMinLength(1)
    .setMaxLength(ROOM_MAX);
  if (s.room.label && s.room.label.length <= ROOM_MAX)
    input.setValue(s.room.label);
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(s.control("room-save"))
      .setTitle(s.room.label ? "Update the room" : "Share the room")
      .addTextDisplayComponents(
        new TextDisplayBuilder().setContent(
          `${gameName(s.game)} · ${dayAndTime(s.game.starts_at, s.now, s.game.time_zone)}\n${escapeMarkdown(checkIn(s.game))}`,
        ),
      )
      .addLabelComponents(
        new LabelBuilder()
          .setLabel("Room number or name")
          .setDescription("Everyone who can read the team's channel sees it")
          .setTextInputComponent(input),
      )
      .toJSON(),
  };
}

function save(s: View) {
  const {
    context: { i, actor, core },
    room,
    game,
    seat,
    now,
  } = s;
  const field = i.data?.components?.[0]?.component;
  const value = field?.value;
  if (
    i.data?.components?.length !== 1 ||
    field?.type !== 4 ||
    typeof value !== "string"
  )
    throw new InputError("Enter a room number or name.");
  const intent = fingerprint(
    actor.id,
    i.data?.custom_id,
    field.custom_id,
    value,
  );
  // Persist a receipt only. Replays must use today's permission and current
  // source, even when the same number has since been posted by the rink.
  const receipt = runMutation(
    core.storage,
    "mutations",
    `tm-room:${i.id}`,
    () => {
      if (field.custom_id !== s.fieldId)
        throw new InputError("The room changed. Check the latest assignment.");
      reportRoom(
        core.storage.sql,
        game.id,
        seat.personId,
        value,
        room.revision,
        now,
        actor.roles,
      );
      return intent;
    },
  );
  if (receipt !== intent) throw new InputError(REQUEST_OUT_OF_DATE);
}

const route: TeamHandler = (context) => {
  const { i, target, dm } = context;
  const refuse = () => privateReply("Game unavailable", refusalRows(dm));
  const submit = target.action === "room-save";
  if (i.type !== (submit ? 5 : 3)) return refuse();
  if (
    !dm &&
    target.action !== "rink-room" &&
    !((i.message?.flags ?? 0) & 64) &&
    !(submit && !i.message)
  )
    return refuse();
  const current = read(context);
  if (!current) return refuse();
  if (current.room.canReport && target.action === "share-room")
    return compose(current);
  if (!submit || !current.room.canReport) return panel(current);
  try {
    save(current);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return panel(current, error.message);
  }
  const updated = read(context);
  return updated ? panel(updated) : refuse();
};

export const ROOM_HANDLERS: Partial<Record<string, TeamHandler>> = {
  "rink-room": route,
  "room-refresh": route,
  "share-room": route,
  "room-save": route,
};
