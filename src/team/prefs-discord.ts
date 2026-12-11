import {
  ContainerBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
} from "@discordjs/builders";
import { DUTY_NAMES, DUTY_ON_WORDS } from "../copy";
import { runMutation } from "../core/ledger";
import {
  COMPONENTS_V2,
  escapeMarkdown,
  keepOrder,
  messageRows,
} from "../discord-layout";
import { privateMessage, privateReply } from "../discord-ui";
import { componentEmoji } from "../emojis";
import { InputError } from "../errors";
import { type Message, type MessageRows, noMentions } from "../protocol";
import type { TeamContext, TeamHandler } from "./discord";
import { refusalRows } from "./dm";
import { DUTIES, type Duty, dutyOptIns, saveDutyOptIns } from "./duties";
import { standing } from "./game-discord";

/**
 * The player's own choices that the Player app's Settings also offers: the duties they are in the rotation for, on
 * each team. Both surfaces call `saveDutyOptIns` and read `dutyOptIns`.
 */

type Seat = NonNullable<ReturnType<typeof standing>>;

/** The id of one of these controls: `tm:me:<subject>:<action>` in a server, `tm:dm:<guildId>:<subject>:<action>` in a DM. */
const idOf = (context: TeamContext, subject: string, action: string) =>
  context.dm
    ? `tm:dm:${context.i.data?.custom_id?.split(":")[2] ?? ""}:${subject}:${action}`
    : `tm:me:${subject}:${action}`;

const nowSeconds = () => Math.floor(Date.now() / 1000);

const refuse = (context: TeamContext, title: string) =>
  privateReply(title, refusalRows(context.dm));

/** The player's own seat; null when they have no profile. */
const seatOf = (context: TeamContext): Seat | null =>
  standing(context, context.actor) ?? null;

/** The teams the player is on, by name. */
const teamsOf = (context: TeamContext, seat: Seat) =>
  context.core.storage.sql
    .exec<{ id: string; name: string }>(
      "SELECT id, name FROM teams WHERE archived_at IS NULL ORDER BY name",
    )
    .toArray()
    .filter((team) => seat.who.rank(team.id));

/** A message of one title, its lines and a block per select: text, then the select under it. */
function selects(
  title: string,
  lines: string[],
  blocks: { text?: string; select: StringSelectMenuBuilder }[],
): Message {
  const container = new ContainerBuilder().setAccentColor(0x28a07c);
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent([`## ${title}`, ...lines].join("\n")),
  );
  for (const block of blocks) {
    if (block.text)
      container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(block.text),
      );
    const rows: MessageRows = keepOrder([
      { type: 1, components: [block.select.toJSON()] },
    ] as MessageRows);
    for (const row of messageRows(rows)) container.addActionRowComponents(row);
  }
  return {
    flags: COMPONENTS_V2,
    components: [container.toJSON()],
    allowed_mentions: noMentions,
  };
}

/** One select per team, each option a duty with its emoji, starting on the duties saved. */
function dutiesMessage(
  context: TeamContext,
  seat: Seat,
  title: string,
): Message {
  const sql = context.core.storage.sql;
  const held = new Map(
    dutyOptIns(sql, seat.personId).map((row) => [row.teamId, row.duties]),
  );
  return selects(
    title,
    [DUTY_ON_WORDS],
    teamsOf(context, seat)
      .slice(0, 5)
      .map((team) => ({
        text: `**${escapeMarkdown(team.name)}**`,
        select: new StringSelectMenuBuilder()
          .setCustomId(idOf(context, team.id, "duties-save"))
          .setPlaceholder("No duties")
          .setMinValues(0)
          .setMaxValues(DUTIES.length)
          .addOptions(
            DUTIES.map((duty) => ({
              label: DUTY_NAMES[duty],
              value: duty,
              emoji: componentEmoji(`duty_${duty}`),
              default: held.get(team.id)?.includes(duty) ?? false,
            })),
          ),
      })),
  );
}

/** `duties` opens the player's duty choices, one select per team. */
function openDuties(context: TeamContext) {
  const seat = seatOf(context);
  if (!seat) return refuse(context, "Profile not found");
  if (!teamsOf(context, seat).length)
    return refuse(context, "Not on a team yet");
  return privateMessage(dutiesMessage(context, seat, "Duties"));
}

/** `<teamId>:duties-save`: replaces the duties the player is in the rotation for on that team; the message shows what was saved. */
function saveDuties(context: TeamContext) {
  const { core, i, target } = context;
  return runMutation(core.storage, "mutations", `tm-int:${i.id}`, () => {
    const seat = seatOf(context);
    if (!seat) return refuse(context, "Profile not found");
    if (!seat.who.rank(target.subject))
      return refuse(context, "Not on this team");
    const values = (i.data as { values?: string[] } | undefined)?.values ?? [];
    try {
      saveDutyOptIns(
        core.storage.sql,
        seat.personId,
        target.subject,
        values as Duty[],
        nowSeconds(),
      );
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return refuse(context, error.message.replace(/\.$/, ""));
    }
    return {
      type: 7,
      data: dutiesMessage(context, seat, "Duties saved"),
    };
  });
}

export const PREFS_HANDLERS: Partial<Record<string, TeamHandler>> = {
  duties: openDuties,
  "duties-save": saveDuties,
};
