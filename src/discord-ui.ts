import {
  ActionRowBuilder,
  ContainerBuilder,
  LabelBuilder,
  ModalBuilder,
  SectionBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  ThumbnailBuilder,
  UserSelectMenuBuilder,
} from "@discordjs/builders";
import {
  ADD_WALK_IN,
  CYCLES_LEFT,
  counted,
  cyclesLeft,
  PASSES_PER_BLADE,
  pairs,
  SHARPENER_NOTE,
  WALK_IN,
} from "./copy";
import { refused } from "./discord/refusals";
import {
  COMPONENTS_V2,
  escapeMarkdown,
  fitsMessage,
  messageRows,
  richMessage,
} from "./discord-layout";
import {
  componentEmoji,
  hollowRingEmoji,
  hollowSize,
  hollowWords,
  textEmoji,
} from "./emojis";

export { richMessage } from "./discord-layout";

import {
  bookable,
  commonHollowIds,
  FIRE_GUIDE_URL,
  HOLLOW_CATALOG,
  HOLLOW_GUIDE_URL,
  type HollowStock,
  hollowGuideLines,
  hollowImage,
  hollowLabel,
} from "./hollows";
import type { Reservation, SessionConfig, WalkIn } from "./model";
import { outgoing } from "./pictures/spec";
import {
  type Interaction,
  type Message,
  type MessageRows,
  type ModalComponent,
  noMentions,
} from "./protocol";
import { ringPercent, ringStatus } from "./ring-status";
import { sessionLifecycle, workOpen } from "./session-state";
import type { Settings } from "./settings";
import { waitingOrder } from "./sharpening/work";
import { zoneName } from "./zones";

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
export function sessionModal(settings: Settings, channelId?: string) {
  const input = (
    id: string,
    label: string,
    max: number,
    placeholder?: string,
  ) => {
    const text = new TextInputBuilder()
      .setCustomId(id)
      .setStyle(1)
      .setRequired(true)
      .setMinLength(1)
      .setMaxLength(max);
    if (placeholder) text.setPlaceholder(placeholder);
    return new LabelBuilder().setLabel(label).setTextInputComponent(text);
  };
  const slots = new StringSelectMenuBuilder()
    .setCustomId("slots")
    .setRequired(true)
    .addOptions(
      Array.from({ length: settings.maxSlots }, (_, index) => ({
        label: `${index + 1} ${index ? "slots" : "slot"}`,
        value: String(index + 1),
        default: index + 1 === Math.min(5, settings.maxSlots),
      })),
    );
  const announcement = new StringSelectMenuBuilder()
    .setCustomId("post_days_before")
    .setRequired(true)
    .addOptions(
      [...new Set([0, 1, 2, 3, 7, 14, 30, 60, settings.announcementDaysBefore])]
        .sort((a, b) => a - b)
        .map((days) => ({
          label:
            days === 0
              ? "Post now"
              : `${days} ${days === 1 ? "day" : "days"} before`,
          value: String(days),
          default: days === settings.announcementDaysBefore,
        })),
    );
  const modal = new ModalBuilder()
    .setCustomId(`sharpen:create${channelId ? `:${channelId}` : ""}`)
    .setTitle("Create session")
    .addLabelComponents(
      input("date", "Date", 10, "YYYY-MM-DD"),
      input("time", `Time (${zoneName(settings.timeZone)})`, 5, "18:30"),
      input("description", "Game, team, or class", 200),
      new LabelBuilder()
        .setLabel("Available slots")
        .setStringSelectMenuComponent(slots),
      new LabelBuilder()
        .setLabel("Announcement")
        .setStringSelectMenuComponent(announcement),
    );
  return { type: 9, data: modal.toJSON() };
}

function cycleField(cycles: number) {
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

export function usageModal(
  stock: HollowStock[],
  cycles: number,
  hollow?: string,
  epoch = 0,
) {
  const select = new StringSelectMenuBuilder()
    .setCustomId("hollow")
    .setRequired(true)
    .addOptions(
      [...HOLLOW_CATALOG]
        .sort(
          (a, b) =>
            Number(stock.some((s) => s.id === b.id && s.enabled)) -
            Number(stock.some((s) => s.id === a.id && s.enabled)),
        )
        .map((h) => ({
          label: h.label,
          value: h.id,
          default: h.id === hollow,
          emoji: hollowRingEmoji(h.id),
        })),
    );
  const modal = new ModalBuilder()
    .setCustomId(equipmentTarget("hollows:usage-submit", epoch))
    .setTitle("Log sharpening")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel("Hollow")
        .setStringSelectMenuComponent(select),
      new LabelBuilder()
        .setLabel("Pairs sharpened")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("uses")
            .setStyle(1)
            .setRequired(true)
            .setValue("1")
            .setMaxLength(5),
        ),
      cycleField(cycles),
    );
  return { type: 9, data: modal.toJSON() };
}

export const ringTarget = (ring: HollowStock, epoch: number) =>
  equipmentTarget(`${ring.id}:${ring.generation}`, epoch);

export function remainingModal(ring: HollowStock, epoch = 0) {
  const modal = new ModalBuilder()
    .setCustomId(`hollows:remaining-submit:${ringTarget(ring, epoch)}`)
    .setTitle("Set ring life")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel(`${CYCLES_LEFT} (0–${ring.cycle_capacity})`)
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("remaining")
            .setStyle(1)
            .setRequired(true)
            .setMaxLength(6)
            .setValue(
              String(Math.max(0, ring.cycle_capacity - ring.cycles_used)),
            ),
        ),
    );
  return { type: 9, data: modal.toJSON() };
}

export function ringMessage(
  stock: HollowStock[],
  ring: HollowStock,
  cycles: number,
  lowRingPercent: number,
  epoch = 0,
): Message {
  const remaining = Math.max(0, ring.cycle_capacity - ring.cycles_used);
  const percent = ringPercent(remaining, ring.cycle_capacity);
  const selector = new StringSelectMenuBuilder()
    .setCustomId("hollows:ring")
    .setPlaceholder("Choose a ring")
    .addOptions(
      HOLLOW_CATALOG.map((h) => ({
        label: h.label,
        value: h.id,
        default: ring.id === h.id,
        emoji: hollowRingEmoji(h.id),
        description: stock.some((s) => s.id === h.id && s.enabled)
          ? undefined
          : "Unavailable",
      })),
    );
  // Ring life carries its status: empty, low, or nothing when healthy.
  const status = ringStatus(remaining, ring.cycle_capacity, lowRingPercent);
  const life =
    status === "empty"
      ? `${textEmoji("warning")} `
      : status === "low"
        ? `${textEmoji("ring_low")} `
        : "";
  return richMessage(
    `${hollowSize(ring.id)} ring`,
    [
      `${life}Ring life **${percent}%**${status ? ` · ${status}` : ""}`,
      `${textEmoji("cycles")} ${remaining} of ${ring.cycle_capacity} ${CYCLES_LEFT.toLowerCase()} · about ${pairs(Math.floor(remaining / (cycles * 2)))}`,
      `Ring ${ring.generation} · ${pairs(ring.ring_uses)} on this ring · ${ring.uses} in all`,
      ...(bookable(ring)
        ? []
        : [ring.enabled ? "Ring empty" : "Unavailable to reserve"]),
    ],
    [
      new ActionRowBuilder<StringSelectMenuBuilder>()
        .addComponents(selector)
        .toJSON(),
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 1,
            label: "Log sharpening",
            custom_id: equipmentTarget(`hollows:usage:${ring.id}`, epoch),
          },
          {
            type: 2,
            style: 2,
            label: "Replace ring",
            custom_id: `hollows:replace:${ringTarget(ring, epoch)}`,
          },
          {
            type: 2,
            style: 2,
            label: "Set ring life",
            custom_id: `hollows:remaining:${ringTarget(ring, epoch)}`,
          },
          {
            type: 2,
            style: 2,
            label: ring.enabled ? "Disable" : "Enable",
            custom_id: equipmentTarget(`hollows:toggle:${ring.id}`, epoch),
          },
          {
            type: 2,
            style: 2,
            label: "Open dashboard",
            custom_id: "sharpen:activity",
          },
        ],
      },
    ],
    [{ url: hollowImage(ring.id), description: hollowLabel(ring.id) }],
  );
}
export function hollowModal(
  customId: string,
  title: string,
  stock: HollowStock[],
  mode: "book" | "request" | "configure",
  preferredHollow?: string,
  currentHollow?: string | null,
) {
  const common = commonHollowIds(stock);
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
    (a, b) => Number(common.includes(b.id)) - Number(common.includes(a.id)),
  );
  if (!options.length)
    return privateMessage(
      richMessage(
        mode === "book" ? "No hollows available" : "All hollows available",
        [],
        [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 2,
                label: "Browse hollows",
                custom_id: "hollows:catalog:common",
              },
            ],
          },
        ],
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
        value: h.id,
        emoji: hollowRingEmoji(h.id),
        ...(mode === "configure"
          ? { default: stock.some((s) => s.id === h.id && s.enabled) }
          : { default: h.id === preferredHollow }),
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
  if (mode === "book" && !currentHollow)
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel("Hollow on your skates")
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId("current_hollow")
            .setRequired(true)
            .addOptions(
              { label: "Same as requested", value: "same" },
              { label: "I don’t know", value: "change" },
              ...HOLLOW_CATALOG.map((ring) => ({
                label: ring.label,
                value: ring.id,
                emoji: hollowRingEmoji(ring.id),
              })),
            ),
        ),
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
/** What a sharpener wrote, on one line and cut to `max`; the form shows all of it. */
const noteLine = (label: string, note: string, max = 80) => {
  const text = note.replace(/\s+/g, " ");
  return `${textEmoji("note")} ${label} · ${escapeMarkdown(text.length > max ? `${text.slice(0, max - 1)}…` : text)}`;
};
/** The notes sharpeners left for this pair: from an earlier session, then its own. */
export const sharpenerNotes = (
  pair: Pick<Reservation, "confirmation_note" | "last_note">,
  max?: number,
) => [
  ...(pair.last_note ? [noteLine("Last note", pair.last_note, max)] : []),
  ...(pair.confirmation_note
    ? [noteLine("Note", pair.confirmation_note, max)]
    : []),
];
export function managementMessage(
  config: SessionConfig,
  reservations: Reservation[],
  canComplete = true,
  now = Date.now() / 1000,
  walkIns: WalkIn[] = [],
): Message {
  const pending = waitingOrder(reservations, walkIns);
  const named = (r: Reservation | WalkIn) => {
    const place = "slot" in r ? `slot ${r.slot + 1}` : WALK_IN;
    const name = r.player_name ?? r.user_name;
    return (
      name
        ? `${r.player_number ? `#${r.player_number} ` : ""}${name} · ${place}`
        : "slot" in r
          ? `Slot ${r.slot + 1}`
          : WALK_IN
    ).slice(0, 100);
  };
  const status = sessionLifecycle(config, now);
  const components: MessageRows = [];
  if (pending.length && !config.cancelled && canComplete) {
    const select = new StringSelectMenuBuilder()
      .setCustomId(`sharpen:complete:${config.id}`)
      .setPlaceholder("Confirm sharpening")
      .addOptions(
        pending.slice(0, 25).map((r) => ({
          label: named(r),
          description: hollowLabel(r.hollow_id ?? ""),
          value: r.user_id,
          emoji: hollowRingEmoji(r.hollow_id ?? ""),
        })),
      );
    components.push(
      new ActionRowBuilder<StringSelectMenuBuilder>()
        .addComponents(select)
        .toJSON(),
    );
    if (workOpen(config, now))
      components.push(
        new ActionRowBuilder<StringSelectMenuBuilder>()
          .addComponents(
            new StringSelectMenuBuilder()
              .setCustomId(`sharpen:drop:${config.id}`)
              .setPlaceholder(
                pending.every((r) => "slot" in r)
                  ? "Cancel a reservation"
                  : pending.some((r) => "slot" in r)
                    ? `Cancel a reservation or ${WALK_IN}`
                    : `Cancel a ${WALK_IN}`,
              )
              .addOptions(
                pending
                  .slice(0, 25)
                  .map((r) => ({ label: named(r), value: r.user_id })),
              ),
          )
          .toJSON(),
      );
  }
  const session = [
    ...(canComplete && workOpen(config, now)
      ? [
          {
            type: 2 as const,
            style: 2 as const,
            label: ADD_WALK_IN,
            custom_id: `sharpen:walkin:${config.id}`,
          },
        ]
      : []),
    ...(status === "scheduled"
      ? [
          {
            type: 2 as const,
            style: 2 as const,
            label: "Cancel session",
            custom_id: `sharpen:close:${config.id}`,
          },
        ]
      : []),
  ];
  if (session.length) components.push({ type: 1, components: session });
  components.push({
    type: 1,
    components: [
      canComplete
        ? {
            type: 2,
            style: 2,
            label: "Open dashboard",
            custom_id: "sharpen:activity",
          }
        : {
            type: 2,
            style: 2,
            label: "View session",
            custom_id: `sharpen:view:${config.id}`,
          },
    ],
  });
  const mark =
    status === "cancelled"
      ? `${textEmoji("cancel")} `
      : status === "complete"
        ? `${textEmoji("complete")} `
        : status === "working"
          ? `${textEmoji("blade")} `
          : "";
  const title = `${mark}${escapeMarkdown(config.description)}`;
  const lines = (noteLength: number) => [
    `Starts <t:${config.startsAt}:F>`,
    status === "cancelled"
      ? "Session cancelled"
      : status === "complete"
        ? "Session complete"
        : `${pending.length} left to sharpen`,
    ...[...reservations, ...walkIns].map((r) => {
      const hollow = hollowWords(r.hollow_id ?? "");
      const changed =
        r.actual_hollow_id && r.actual_hollow_id !== r.hollow_id
          ? `, changed from ${hollowSize(r.hollow_id ?? "")}`
          : "";
      const row = `${"slot" in r ? `${r.slot + 1}.` : `${WALK_IN} ·`} <@${r.user_id}> · `;
      const state = !r.completed_at
        ? `${row}${hollow}`
        : r.outcome === "not-sharpened"
          ? `${row}${hollow} · ${textEmoji("skipped")} Not sharpened`
          : r.actual_hollow_id && r.actual_hollow_id !== r.hollow_id
            ? `${row}${textEmoji("complete")} ${pairs(r.actual_pairs ?? 1)} sharpened · ${hollowSize(r.actual_hollow_id)}${changed}`
            : `${row}${hollow} · ${textEmoji("complete")} ${pairs(r.actual_pairs ?? 1)} sharpened`;
      // The last session's note helps with the pair still to do.
      const notes = r.completed_at
        ? sharpenerNotes({ confirmation_note: r.confirmation_note }, noteLength)
        : sharpenerNotes(r, noteLength);
      return [state, ...(canComplete && noteLength ? notes : [])].join("\n");
    }),
  ];
  // Notes give way before a pair does; the form shows them in full.
  const noteLength =
    [80, 40, 20].find((max) => fitsMessage(title, lines(max))) ?? 0;
  return richMessage(title, lines(noteLength), components);
}
export function renderPanel(stock: HollowStock[]): Message {
  const available = stock.filter(bookable);
  return richMessage(
    "Available hollows",
    [
      available.length
        ? available.map((hollow) => hollowWords(hollow.id)).join(" · ")
        : "None yet",
    ],
    [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 1,
            label: "Request a hollow",
            custom_id: "hollows:request",
          },
          {
            type: 2,
            style: 2,
            label: "Browse hollows",
            custom_id: "hollows:catalog:common",
          },
          {
            type: 2,
            style: 2,
            label: "My requests",
            custom_id: "hollows:mine",
          },
          {
            type: 2,
            style: 2,
            label: "View sessions",
            custom_id: "sharpen:upcoming",
          },
          { type: 2, style: 2, label: "My profile", custom_id: "profile:view" },
        ],
      },
    ],
  );
}

export function statisticsMessage(
  snapshot: {
    stats: {
      reservations: number;
      cancellations: number;
      completed: number;
      ringUses: number;
      lowRings: number;
    };
    people: {
      id: string;
      reservations: number;
      cancellations: number;
      completed: number;
    }[];
    hollows: {
      id: string;
      enabled?: number;
      uses?: number;
      cycles_used?: number;
      cycle_capacity?: number;
    }[];
  },
  tab: "overview" | "hollows" | "people",
  memberId?: string,
): Message {
  const stats = snapshot.stats;
  const lines =
    tab === "overview"
      ? [
          `**${counted(stats.reservations, "reservation")}** · **${counted(stats.cancellations, "cancellation")}**`,
          `**${counted(stats.completed, "sharpening")}** · **${pairs(stats.ringUses)}**`,
          ...(stats.lowRings
            ? [
                `${textEmoji("ring_low")} ${counted(stats.lowRings, "ring")} low`,
              ]
            : []),
        ]
      : tab === "hollows"
        ? snapshot.hollows
            .filter((h) => h.enabled || h.uses)
            .map(
              (h) =>
                `${hollowWords(h.id)} · ${pairs(h.uses ?? 0)} · ${cyclesLeft(Math.max(0, (h.cycle_capacity ?? 320) - (h.cycles_used ?? 0)))}`,
            )
        : (memberId
            ? snapshot.people.filter((p) => p.id === memberId)
            : snapshot.people
          )
            .slice(0, 20)
            .map(
              (p) =>
                `<@${p.id}> · ${p.reservations} reserved · ${p.completed} completed · ${p.cancellations} cancelled`,
            );
  if (tab === "people" && memberId && !lines.length)
    lines.push(`<@${memberId}> · No sharpenings yet.`);
  if (!lines.length) lines.push("No sharpenings yet.");
  const rows: MessageRows = [];
  if (tab === "people")
    rows.push(
      new ActionRowBuilder<UserSelectMenuBuilder>()
        .addComponents(
          new UserSelectMenuBuilder()
            .setCustomId("sharpen:stats:member")
            .setPlaceholder("Choose a member")
            .setMinValues(1)
            .setMaxValues(1),
        )
        .toJSON(),
    );
  rows.push({
    type: 1,
    components: [
      {
        type: 2,
        style: 2,
        label: "Overview",
        custom_id: "sharpen:stats:overview",
        disabled: tab === "overview",
      },
      {
        type: 2,
        style: 2,
        label: "By hollow",
        custom_id: "sharpen:stats:hollows",
        disabled: tab === "hollows",
      },
      {
        type: 2,
        style: 2,
        label: "By member",
        custom_id: "sharpen:stats:people",
        disabled: tab === "people" && !memberId,
      },
      {
        type: 2,
        style: 2,
        label: "Open dashboard",
        custom_id: "sharpen:activity",
      },
    ],
  });
  return richMessage(
    tab === "overview"
      ? "Statistics"
      : tab === "hollows"
        ? "Usage by hollow"
        : "Usage by member",
    lines,
    rows,
  );
}

export function catalogueMessage(
  stock: HollowStock[],
  category: "common" | "radius" | "fire" | "radius-more" | "radius-last",
): Message {
  const common = commonHollowIds(stock);
  const radius = category.startsWith("radius");
  const hollows = HOLLOW_CATALOG.filter((hollow) =>
    category === "common"
      ? common.includes(hollow.id)
      : !common.includes(hollow.id) &&
        hollow.kind === (radius ? "Radius" : "FIRE"),
  );
  if (category === "common")
    hollows.sort((a, b) => common.indexOf(a.id) - common.indexOf(b.id));
  const pages = Math.max(1, Math.ceil(hollows.length / 6));
  const page = Math.min(
    pages - 1,
    category === "radius-last" ? 2 : category === "radius-more" ? 1 : 0,
  );
  const visible = hollows.slice(page * 6, (page + 1) * 6);
  const container = new ContainerBuilder()
    .setAccentColor(0x28a07c)
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        `## ${category === "common" ? "Common hollows" : category === "fire" ? `${textEmoji("fire_ring")} Other FIRE hollows` : `${textEmoji("radius_ring")} Other radius hollows · ${page + 1}/${pages}`}\n-# [Sparx bite / glide guide](${HOLLOW_GUIDE_URL}) · [FIRE comparisons](${FIRE_GUIDE_URL})`,
      ),
    );
  for (const hollow of visible)
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            `${hollowWords(hollow.id)}${stock.some((item) => item.id === hollow.id && bookable(item)) ? "" : stock.some((item) => item.id === hollow.id && item.enabled) ? " · Ring empty" : " · By request"}\n${hollowGuideLines(hollow.id).join("\n")}`,
          ),
        )
        .setThumbnailAccessory(
          new ThumbnailBuilder()
            .setURL(hollowImage(hollow.id))
            .setDescription(hollow.label),
        ),
    );
  const rows: MessageRows = [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 2,
          label: "Common",
          custom_id: "hollows:catalog:common",
          disabled: category === "common",
        },
        {
          type: 2,
          style: 2,
          label: "Other radius",
          custom_id: "hollows:catalog:radius",
          disabled: radius && page === 0,
        },
        {
          type: 2,
          style: 2,
          label: "Other FIRE",
          custom_id: "hollows:catalog:fire",
          disabled: category === "fire",
        },
        {
          type: 2,
          style: 1,
          label: "Request a hollow",
          custom_id: "hollows:request",
        },
      ],
    },
  ];
  const pageId = (index: number) =>
    ["radius", "radius-more", "radius-last"][index] ?? "radius";
  // Page buttons share the category ids, so they skip the action emoji: paging is plain navigation.
  const paging: MessageRows[number]["components"] = [
    ...(radius && page > 0
      ? [
          {
            type: 2 as const,
            style: 2 as const,
            label: "Previous",
            custom_id: `hollows:catalog:${pageId(page - 1)}`,
          },
        ]
      : []),
    ...(radius && page < pages - 1
      ? [
          {
            type: 2 as const,
            style: 2 as const,
            label: "Next",
            custom_id: `hollows:catalog:${pageId(page + 1)}`,
          },
        ]
      : []),
  ];
  for (const row of [
    ...messageRows(rows),
    ...(paging.length ? [{ type: 1 as const, components: paging }] : []),
  ])
    container.addActionRowComponents(row);
  return {
    flags: COMPONENTS_V2,
    components: [container.toJSON()],
    allowed_mentions: noMentions,
  };
}
/** Adds somebody without a reservation to the pairs waiting in a session. */
export function walkInModal(sessionId: string) {
  return {
    type: 9,
    data: new ModalBuilder()
      .setCustomId(`sharpen:walkin:${sessionId}`)
      .setTitle(ADD_WALK_IN)
      .addLabelComponents(
        new LabelBuilder()
          .setLabel("Player")
          .setUserSelectMenuComponent(
            new UserSelectMenuBuilder().setCustomId("player").setRequired(true),
          ),
        new LabelBuilder().setLabel("Hollow").setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId("hollow")
            .setRequired(true)
            .addOptions(
              HOLLOW_CATALOG.map((hollow) => ({
                label: hollow.label,
                value: hollow.id,
                emoji: hollowRingEmoji(hollow.id),
              })),
            ),
        ),
        noteField(),
      )
      .toJSON(),
  };
}
const noteField = (note = "") => {
  const input = new TextInputBuilder()
    .setCustomId("note")
    .setStyle(1)
    .setRequired(false)
    .setMaxLength(200);
  if (note) input.setValue(note);
  return new LabelBuilder()
    .setLabel(`${SHARPENER_NOTE} (optional)`)
    .setTextInputComponent(input);
};
/** Names the player, not the place: a place can change hands while the form is open. */
export function completionModal(
  sessionId: string,
  playerId: string,
  cyclesPerBlade: number,
  requestedHollow?: string,
  equipmentEpoch?: number,
  notes: Pick<Reservation, "confirmation_note" | "last_note"> = {},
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
    .setCustomId(
      `sharpen:finish:${sessionId}:${playerId}${equipmentEpoch === undefined ? "" : `:e${equipmentEpoch}`}`,
    )
    .setTitle("Confirm sharpening");
  if (notes.last_note)
    modal.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        sharpenerNotes({ last_note: notes.last_note }, 200).join("\n"),
      ),
    );
  modal.addLabelComponents(
    new LabelBuilder().setLabel("Actual hollow").setStringSelectMenuComponent(
      new StringSelectMenuBuilder()
        .setCustomId("actual_hollow")
        .setRequired(true)
        .addOptions(
          HOLLOW_CATALOG.map((hollow) => ({
            label: hollow.label,
            value: hollow.id,
            default: hollow.id === requestedHollow,
            emoji: hollowRingEmoji(hollow.id),
          })),
        ),
    ),
    new LabelBuilder().setLabel("Result").setStringSelectMenuComponent(
      new StringSelectMenuBuilder()
        .setCustomId("pairs")
        .setRequired(true)
        .addOptions(
          {
            label: "Sharpened",
            value: "1",
            default: true,
            emoji: componentEmoji("complete"),
          },
          {
            label: "Not sharpened",
            value: "0",
            emoji: componentEmoji("skipped"),
          },
        ),
    ),
    new LabelBuilder()
      .setLabel(PASSES_PER_BLADE)
      .setStringSelectMenuComponent(select),
    noteField(notes.confirmation_note),
  );
  return { type: 9, data: modal.toJSON() };
}
