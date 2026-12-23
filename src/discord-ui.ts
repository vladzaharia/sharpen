import {
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
} from "@discordjs/builders";
import { PASSES_PER_BLADE } from "./copy";
import { refused } from "./discord/refusals";
import { hollowRingEmoji } from "./emojis";

export { richMessage } from "./discord-layout";

import { F, form } from "./discord/parts";
import { commonHollowIds, HOLLOW_CATALOG, type HollowStock } from "./hollows";
import { outgoing } from "./pictures/spec";
import type {
  Interaction,
  Message,
  MessageRows,
  ModalComponent,
} from "./protocol";
import type { Settings } from "./settings";

/**
 * Where a private answer goes: into the private message that was pressed when the press `i` is given, else into one
 * of its own. A picture cannot go with the answer itself, so it follows through `queue`, which a message
 * that has one needs.
 */
export function privateMessage<M extends Message>(
  message: M & (M extends { pictures: object } ? never : unknown),
  i?: Interaction,
): { type: number; data: Message & { flags: number } };
export function privateMessage(
  message: Message,
  i: Interaction,
  queue: (message: Message) => object,
): object;
export function privateMessage(
  message: Message,
  i?: Interaction,
  queue?: (message: Message) => object,
): object {
  if (message.pictures && queue) return queue(message);
  const shown = outgoing(message, false);
  return {
    type: i && onPrivate(i) ? 7 : 4,
    data: { ...shown, flags: (shown.flags ?? 0) | 64 },
  };
}
/** A press on a private message, which can be redrawn where it stands. */
export const onPrivate = (i: Interaction) =>
  (i.type === 3 || i.type === 5) && ((i.message?.flags ?? 0) & 64) !== 0;
/** A refusal in the words of the rule that made it; `refuse` where the reason has a name. */
export const privateReply = (
  content: string,
  rows: MessageRows = [],
  body?: string,
) => privateMessage(refused(content, rows, body));
/** "Now", "2 days before", "A week before": when a session is posted, in words. */
export const postWhen = (days: number) =>
  days === 0
    ? "Now"
    : days === 7
      ? "A week before"
      : `${days} ${days === 1 ? "day" : "days"} before`;

export function sessionModal(settings: Settings, channelId?: string) {
  const usual = settings.announcementDaysBefore;
  return form(
    `sharpen:create${channelId ? `:${channelId}` : ""}`,
    "Create session",
    [
      F.write("date", "Date", { must: true, max: 20 }),
      F.write("time", "Time", { must: true, max: 10 }),
      F.write("description", "Game, team or class", { must: true, max: 200 }),
      F.write("slots", "Slots", {
        must: true,
        max: 2,
        value: String(Math.min(8, settings.maxSlots)),
      }),
      F.select(
        "post_days_before",
        "Post it in the channel",
        [...new Set([0, 2, 7, usual])]
          .sort((a, b) => a - b)
          .map((days) => ({
            label: postWhen(days),
            value: String(days),
            on: days === usual,
          })),
      ),
    ],
  );
}

function _cycleField(cycles: number) {
  return new LabelBuilder()
    .setLabel(PASSES_PER_BLADE)
    .setStringSelectMenuComponent(
      new StringSelectMenuBuilder()
        .setCustomId("cycles")
        .setRequired(true)
        .addOptions(
          Array.from({ length: 20 }, (_, i) => ({
            label: String(i + 1),
            value: String(i + 1),
            default: i + 1 === cycles,
          })),
        ),
    );
}

// Keep older controls valid on servers that have never changed pools.
export const equipmentTarget = (id: string, epoch: number) =>
  epoch ? `${id}:e${epoch}` : id;

export const ringTarget = (ring: HollowStock, epoch: number) =>
  equipmentTarget(`${ring.id}:${ring.generation}`, epoch);

/** Which hollows the shop has. */
export function hollowModal(
  customId: string,
  title: string,
  stock: HollowStock[],
) {
  const common = commonHollowIds(stock);
  const options = [...HOLLOW_CATALOG].sort(
    (a, b) => Number(common.includes(b.id)) - Number(common.includes(a.id)),
  );
  const select = new StringSelectMenuBuilder()
    .setCustomId("hollow")
    .setMinValues(0)
    .setMaxValues(options.length)
    .setRequired(false)
    .addOptions(
      options.map((h) => ({
        label: h.label,
        value: h.id,
        emoji: hollowRingEmoji(h.id),
        default: stock.some((s) => s.id === h.id && s.enabled),
      })),
    );
  const modal = new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title)
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Available hollows")
        .setStringSelectMenuComponent(select),
    );
  return { type: 9, data: modal.toJSON() };
}
export function modalValue(
  interaction: Interaction,
  id: string,
): ModalComponent | undefined {
  const search = (items: ModalComponent[]): ModalComponent | undefined => {
    for (const item of items) {
      if (item.custom_id === id) return item;
      const found = search(
        item.component ? [item.component] : (item.components ?? []),
      );
      if (found) return found;
    }
    return undefined;
  };
  return search(interaction.data?.components ?? []);
}
