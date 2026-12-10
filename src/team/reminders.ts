import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
} from "@discordjs/builders";
import { REMINDER_LEVELS, type ReminderLevel } from "../copy";
import { richMessage } from "../discord-layout";
import { modalValue, privateMessage } from "../discord-ui";
import { componentEmoji, textEmoji } from "../emojis";
import { InputError } from "../errors";
import type { TeamContext } from "./discord";
import { personOf } from "./positions";

type Sql = Pick<SqlStorage, "exec">;

/** Saves a player's level; the one write for Discord and any web control. */
export function saveReminderLevel(
  sql: Sql,
  discordId: string,
  value: unknown,
): ReminderLevel {
  const level = REMINDER_LEVELS.find((l) => l.value === value);
  if (!level) throw new InputError("Choose a reminder level.");
  if (!personOf(sql, discordId)) throw new InputError("Profile not found.");
  sql.exec(
    "UPDATE profiles SET reminders = ? WHERE discord_id = ?",
    level.value,
    discordId,
  );
  return level.value;
}

/** A player's level; everyone starts on All. */
export function reminderLevel(sql: Sql, personId: string): ReminderLevel {
  const row = sql
    .exec<{ reminders: string | null }>(
      "SELECT reminders FROM profiles WHERE person_id = ?",
      personId,
    )
    .toArray()[0];
  return (
    REMINDER_LEVELS.find((l) => l.value === row?.reminders)?.value ?? "all"
  );
}

/** The levels in a select, each with what it sends in its description. */
export function remindersModal(submitId: string, current: ReminderLevel) {
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(submitId)
      .setTitle("Reminders")
      .addLabelComponents(
        new LabelBuilder()
          .setLabel("Game reminders")
          .setStringSelectMenuComponent(
            new StringSelectMenuBuilder()
              .setCustomId("level")
              .setRequired(true)
              .addOptions(
                REMINDER_LEVELS.map((level) => ({
                  label: level.label,
                  value: level.value,
                  description: level.description,
                  emoji: level.emoji && componentEmoji(level.emoji),
                  default: level.value === current,
                })),
              ),
          ),
      )
      .toJSON(),
  };
}

/** The guild of a Direct-message control; "" for the server's own `tm:me` control. */
const guildOf = (context: TeamContext) => {
  const id = context.i.data?.custom_id ?? "";
  return id.startsWith("tm:me:") ? "" : (id.split(":")[2] ?? "");
};
/** In a DM the ids name the guild; on the server (no guild) they are the member's own controls. */
export const reminderIds = (guildId: string) =>
  guildId
    ? {
        open: `tm:dm:${guildId}:-:reminders`,
        submit: `tm:dm:${guildId}:-:reminders-submit`,
      }
    : { open: "tm:me:-:reminders", submit: "tm:me:-:reminders-submit" };

/** `tm:dm:<guildId>:-:reminders` opens the chooser at the player's level. */
export function dmReminders(context: TeamContext) {
  const { core, actor } = context;
  const sql = core.storage.sql;
  const person = personOf(sql, actor.id);
  if (!person) throw new InputError("Profile not found.");
  return remindersModal(
    reminderIds(guildOf(context)).submit,
    reminderLevel(sql, person),
  );
}

/** `tm:dm:<guildId>:-:reminders-submit` saves the level and answers privately; the DM it came from stays as it was. */
export function dmRemindersSubmit(context: TeamContext) {
  const { core, i, actor } = context;
  const saved = saveReminderLevel(
    core.storage.sql,
    actor.id,
    modalValue(i, "level")?.values?.[0],
  );
  const level = REMINDER_LEVELS.find((l) => l.value === saved);
  if (!level) throw new InputError("Choose a reminder level.");
  return privateMessage(
    richMessage(
      "Reminders saved",
      [
        `${level.emoji ? `${textEmoji(level.emoji)} ` : ""}${level.label} · ${level.description}`,
      ],
      [
        {
          type: 1,
          components: [
            {
              type: 2,
              style: 2,
              label: "Reminders",
              custom_id: reminderIds(guildOf(context)).open,
            },
          ],
        },
      ],
    ),
  );
}
