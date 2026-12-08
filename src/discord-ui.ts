import {
  ActionRowBuilder,
  EmbedBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import {
  bookable,
  COMMON_HOLLOWS,
  HOLLOW_CATALOG,
  type HollowStock,
  hollowLabel,
} from "./hollows";
import type { Reservation, SessionConfig } from "./model";
import {
  type Interaction,
  type Message,
  type ModalComponent,
  noMentions,
} from "./protocol";

export function privateMessage(message: Message) {
  return { type: 4, data: { ...message, flags: 64 } };
}
export function textMessage(content: string): Message {
  return { content, components: [], allowed_mentions: noMentions };
}
export function richMessage(
  title: string,
  lines: string[],
  components: Message["components"] = [],
): Message {
  const visible: string[] = [];
  let length = 0;
  for (const line of lines) {
    if (length + line.length > 3800) break;
    visible.push(line);
    length += line.length + 1;
  }
  if (visible.length < lines.length)
    visible.push(`… ${lines.length - visible.length} more`);
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setColor(0x2b9e75)
    .setDescription(visible.join("\n") || "None yet.")
    .toJSON();
  return {
    embeds: [
      {
        ...embed,
        title,
        description: embed.description ?? "",
        color: embed.color ?? 0x2b9e75,
        fields: [],
      },
    ],
    components,
    allowed_mentions: noMentions,
  };
}
export function hollowModal(
  customId: string,
  title: string,
  stock: HollowStock[],
  mode: "book" | "request" | "configure",
) {
  const options =
    mode === "book"
      ? HOLLOW_CATALOG.filter((h) =>
          stock.some((s) => s.id === h.id && bookable(s)),
        )
      : mode === "request"
        ? HOLLOW_CATALOG.filter(
            (h) => !stock.some((s) => s.id === h.id && s.enabled),
          )
        : [...HOLLOW_CATALOG];
  options.sort(
    (a, b) =>
      Number(COMMON_HOLLOWS.includes(b.id)) -
      Number(COMMON_HOLLOWS.includes(a.id)),
  );
  if (!options.length)
    return privateMessage(
      textMessage(
        mode === "book"
          ? "No hollows are available for booking."
          : "All catalogue hollows are already available.",
      ),
    );
  const select = new StringSelectMenuBuilder()
    .setCustomId("hollow")
    .setMinValues(mode === "configure" ? 0 : 1)
    .setMaxValues(mode === "configure" ? options.length : 1)
    .setRequired(mode !== "configure")
    .addOptions(
      options.map((h) => ({
        label: h.label,
        description: COMMON_HOLLOWS.includes(h.id) ? "Common hollow" : h.kind,
        value: h.id,
        ...(mode === "configure"
          ? { default: stock.some((s) => s.id === h.id && s.enabled) }
          : {}),
      })),
    );
  const modal = new ModalBuilder()
    .setCustomId(customId)
    .setTitle(title)
    .addLabelComponents(
      new LabelBuilder()
        .setLabel(mode === "configure" ? "Available hollows" : "Hollow")
        .setStringSelectMenuComponent(select),
    );
  if (mode === "request")
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel("Future session or note (optional)")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("note")
            .setStyle(1)
            .setRequired(false)
            .setMaxLength(200),
        ),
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
export function managementMessage(
  config: SessionConfig,
  reservations: Reservation[],
  canComplete = true,
): Message {
  const pending = reservations.filter((r) => !r.completed_at);
  const components: NonNullable<Message["components"]> = [];
  if (pending.length && !config.cancelled && canComplete) {
    const select = new StringSelectMenuBuilder()
      .setCustomId(`sharpen:complete:${config.id}`)
      .setPlaceholder("Mark a sharpening complete")
      .addOptions(
        pending.map((r) => ({
          label: `Slot ${r.slot + 1} · ${hollowLabel(r.hollow_id ?? "")}`,
          value: String(r.slot),
        })),
      );
    components.push(
      new ActionRowBuilder<StringSelectMenuBuilder>()
        .addComponents(select)
        .toJSON(),
    );
  }
  if (!config.cancelled)
    components.push({
      type: 1,
      components: [
        {
          type: 2,
          style: 2,
          label: "Cancel Session",
          custom_id: `sharpen:close:${config.id}`,
        },
      ],
    });
  return richMessage(
    config.description,
    reservations.map(
      (r) =>
        `${r.slot + 1}. <@${r.user_id}> · ${hollowLabel(r.hollow_id ?? "")} · ${r.completed_at ? "Complete" : "Reserved"}`,
    ),
    components,
  );
}
export function renderPanel(stock: HollowStock[]): Message {
  return richMessage(
    "Skate sharpening · Sparx 3",
    stock.filter(bookable).map((h) => `**${hollowLabel(h.id)}**`),
    [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 1,
            label: "Request a Hollow",
            custom_id: "hollows:request",
          },
          {
            type: 2,
            style: 2,
            label: "Available Hollows",
            custom_id: "hollows:list",
          },
          {
            type: 2,
            style: 2,
            label: "My Requests",
            custom_id: "hollows:mine",
          },
        ],
      },
    ],
  );
}
export function completionModal(
  sessionId: string,
  slot: number,
  cyclesPerBlade: number,
) {
  const select = new StringSelectMenuBuilder()
    .setCustomId("cycles")
    .setRequired(true)
    .addOptions(
      Array.from({ length: 20 }, (_, i) => ({
        label: String(i + 1),
        value: String(i + 1),
        default: i + 1 === cyclesPerBlade,
      })),
    );
  const modal = new ModalBuilder()
    .setCustomId(`sharpen:finish:${sessionId}:${slot}`)
    .setTitle("Complete Sharpening")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Cycles per blade")
        .setStringSelectMenuComponent(select),
    );
  return { type: 9, data: modal.toJSON() };
}
