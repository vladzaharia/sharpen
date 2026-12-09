import {
  ActionRowBuilder,
  ChannelSelectMenuBuilder,
  ContainerBuilder,
  LabelBuilder,
  ModalBuilder,
  RoleSelectMenuBuilder,
  SectionBuilder,
  StringSelectMenuBuilder,
  TextDisplayBuilder,
  TextInputBuilder,
  ThumbnailBuilder,
  UserSelectMenuBuilder,
} from "@discordjs/builders";
import { CYCLES, PASSES_PER_BLADE, passesPerBlade } from "./copy";
import {
  COMPONENTS_V2,
  escapeMarkdown,
  messageRows,
  richMessage,
} from "./discord-layout";
import {
  componentEmoji,
  hollowRingEmoji,
  textEmoji,
  textHollowEmoji,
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
import type { Reservation, SessionConfig } from "./model";
import {
  type Interaction,
  type Message,
  type MessageRows,
  type ModalComponent,
  noMentions,
} from "./protocol";
import { sessionStatus } from "./session-state";
import type { Settings } from "./settings";

export function privateMessage(message: Message) {
  return { type: 4, data: { ...message, flags: (message.flags ?? 0) | 64 } };
}
export function privateReply(content: string, rows: MessageRows = []) {
  return privateMessage(
    richMessage("Unable to complete", [content], rows, [], 0xdb8e3c),
  );
}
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
    .setTitle("Create Sharpening Session")
    .addLabelComponents(
      input("date", "Date", 10, "YYYY-MM-DD"),
      input("time", `Time (${settings.timeZone})`, 5, "18:30"),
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

export type SettingsSection =
  | "access"
  | "booking"
  | "announcements"
  | "equipment";
export function settingsMessage(settings: Settings): Message {
  return richMessage(
    "Sharpening settings",
    [
      `Creators: ${settings.organizerRoleId ? `<@&${settings.organizerRoleId}>` : "Everyone"}`,
      `Operators: ${settings.operatorRoleId ? `<@&${settings.operatorRoleId}> + managers` : "Server managers"}`,
      `Priority: ${settings.priorityRoleId ? `<@&${settings.priorityRoleId}>` : "None"}`,
      `Bookings: ${settings.bookingRoleId ? `<@&${settings.bookingRoleId}>` : "Every member"}`,
      `${settings.maxSlots} slots maximum · ${settings.slotMinutes} minutes each · ${settings.timeZone}`,
      `Booking closes ${settings.bookingCloseMinutes} min before · Cancellation ${settings.cancellationCloseMinutes} min before`,
      `Announcements: ${settings.announcementDaysBefore} days before${settings.announcementChannelId ? ` · <#${settings.announcementChannelId}>` : ""}`,
      `${passesPerBlade(settings.cyclesPerBlade)} · Low ring at ${settings.lowRingPercent}%`,
    ],
    [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 2,
            label: "Access",
            custom_id: "sharpen:settings:access",
          },
          {
            type: 2,
            style: 2,
            label: "Booking",
            custom_id: "sharpen:settings:booking",
          },
          {
            type: 2,
            style: 2,
            label: "Announcements",
            custom_id: "sharpen:settings:announcements",
          },
          {
            type: 2,
            style: 2,
            label: "Ring Defaults",
            custom_id: "sharpen:settings:equipment",
          },
          {
            type: 2,
            style: 2,
            label: "Equipment Pool",
            custom_id: "sharpen:equipment",
            emoji: componentEmoji("pool"),
          },
        ],
      },
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 2,
            label: "Manage Rings",
            custom_id: "hollows:manage",
          },
          {
            type: 2,
            style: 2,
            label: "Available Hollows",
            custom_id: "hollows:configure",
          },
          {
            type: 2,
            style: 2,
            label: "Hollow Requests",
            custom_id: "hollows:requests",
          },
          { type: 2, style: 2, label: "Teams", custom_id: "teams:list" },
          {
            type: 2,
            style: 2,
            label: "Statistics",
            custom_id: "sharpen:stats:overview",
          },
        ],
      },
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 2,
            label: "Open Profile",
            custom_id: "profile:activity",
          },
          {
            type: 2,
            style: 2,
            label: "Launch Dashboard",
            custom_id: "sharpen:activity",
          },
        ],
      },
    ],
  );
}
export function settingsModal(
  settings: Settings,
  section: SettingsSection = "access",
) {
  const role = (
    id: string,
    label: string,
    selected: string,
    placeholder: string,
  ) => {
    const select = new RoleSelectMenuBuilder()
      .setCustomId(id)
      .setRequired(false)
      .setMinValues(0)
      .setMaxValues(1)
      .setPlaceholder(placeholder);
    if (selected) select.setDefaultRoles(selected);
    return new LabelBuilder()
      .setLabel(label)
      .setRoleSelectMenuComponent(select);
  };
  const days = new StringSelectMenuBuilder()
    .setCustomId("days")
    .setRequired(true)
    .addOptions(
      [...new Set([0, 1, 2, 3, 7, 14, 30, 60, settings.announcementDaysBefore])]
        .sort((a, b) => a - b)
        .map((n) => ({
          label: n ? `${n} days before` : "Post now",
          value: String(n),
          default: n === settings.announcementDaysBefore,
        })),
    );
  const modal = new ModalBuilder()
    .setCustomId(`sharpen:settings-submit:${section}`)
    .setTitle("Sharpening Settings");
  const number = (id: string, label: string, value: number) =>
    new LabelBuilder()
      .setLabel(label)
      .setTextInputComponent(
        new TextInputBuilder()
          .setCustomId(id)
          .setStyle(1)
          .setRequired(true)
          .setMaxLength(5)
          .setValue(String(value)),
      );
  if (section === "access")
    modal.addLabelComponents(
      role(
        "organizer",
        "Who can create sessions",
        settings.organizerRoleId,
        "Everyone",
      ),
      role(
        "operator",
        "Equipment operators",
        settings.operatorRoleId,
        "Server managers",
      ),
      role(
        "priority",
        "Default priority role",
        settings.priorityRoleId,
        "No priority role",
      ),
      role(
        "booking",
        "Who can reserve",
        settings.bookingRoleId,
        "Every member",
      ),
    );
  if (section === "booking")
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel("Time zone (IANA name)")
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("timeZone")
            .setStyle(1)
            .setRequired(true)
            .setMaxLength(64)
            .setValue(settings.timeZone),
        ),
      number("slotMinutes", "Minutes per slot (1–30)", settings.slotMinutes),
      number("maxSlots", "Maximum slots (1–20)", settings.maxSlots),
      number(
        "bookingCloseMinutes",
        "Close bookings: minutes before (0–1440)",
        settings.bookingCloseMinutes,
      ),
      number(
        "cancellationCloseMinutes",
        "Close cancellations: minutes before (0–1440)",
        settings.cancellationCloseMinutes,
      ),
    );
  if (section === "announcements") {
    const channel = new ChannelSelectMenuBuilder()
      .setCustomId("channel")
      .setRequired(false)
      .setMinValues(0)
      .setMaxValues(1)
      .setChannelTypes(0, 5)
      .setPlaceholder("Choose per session");
    if (settings.announcementChannelId)
      channel.setDefaultChannels(settings.announcementChannelId);
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel("Default announcement channel")
        .setChannelSelectMenuComponent(channel),
      new LabelBuilder()
        .setLabel("Announcement")
        .setStringSelectMenuComponent(days),
    );
  }
  if (section === "equipment")
    modal.addLabelComponents(
      cycleField(settings.cyclesPerBlade),
      number(
        "lowRingPercent",
        "Low ring threshold (0–50%)",
        settings.lowRingPercent,
      ),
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

export function usageModal(
  stock: HollowStock[],
  cycles: number,
  hollow?: string,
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
    .setCustomId("hollows:usage-submit")
    .setTitle("Log Sharpening")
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

export function remainingModal(ring: HollowStock) {
  const modal = new ModalBuilder()
    .setCustomId(`hollows:remaining-submit:${ring.id}:${ring.generation}`)
    .setTitle("Set Remaining Ring Life")
    .addLabelComponents(
      new LabelBuilder()
        .setLabel(`Remaining ${CYCLES} (0–${ring.cycle_capacity})`)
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
): Message {
  const remaining = Math.max(0, ring.cycle_capacity - ring.cycles_used);
  const percent = Math.max(
    0,
    Math.min(100, Math.round((remaining / ring.cycle_capacity) * 100)),
  );
  const filled = Math.round(percent / 10);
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
          ? "Available"
          : "Unavailable",
      })),
    );
  return richMessage(
    textHollowEmoji(ring.id),
    [
      `**${percent}%** ${"▰".repeat(filled)}${"▱".repeat(10 - filled)}`,
      `${textEmoji("cycles")} ${remaining}/${ring.cycle_capacity} ${CYCLES} · ~${Math.floor(remaining / (cycles * 2))} pairs left`,
      `Ring ${ring.generation} · ${ring.ring_uses} pairs · ${ring.uses} lifetime`,
      bookable(ring)
        ? "Available for booking"
        : ring.enabled
          ? "Ring empty · Replace to book"
          : "Unavailable for booking",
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
            label: "Log Sharpening",
            custom_id: `hollows:usage:${ring.id}`,
          },
          {
            type: 2,
            style: 2,
            label: "Replace Ring",
            custom_id: `hollows:replace:${ring.id}:${ring.generation}`,
          },
          {
            type: 2,
            style: 2,
            label: "Set Remaining",
            custom_id: `hollows:remaining:${ring.id}:${ring.generation}`,
          },
          {
            type: 2,
            style: 2,
            label: ring.enabled ? "Disable" : "Enable",
            custom_id: `hollows:toggle:${ring.id}`,
          },
          {
            type: 2,
            style: 2,
            label: "Launch Dashboard",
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
        [
          mode === "book"
            ? "Check again after a ring is replaced or enabled."
            : "Every catalogue hollow is already in the inventory.",
        ],
        [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 2,
                label: "Browse Hollows",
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
        description: common.includes(h.id) ? "Common hollow" : h.kind,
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
export function managementMessage(
  config: SessionConfig,
  reservations: Reservation[],
  canComplete = true,
): Message {
  const pending = reservations.filter((r) => !r.completed_at);
  const status = sessionStatus(config);
  const components: MessageRows = [];
  if (pending.length && !config.cancelled && canComplete) {
    const select = new StringSelectMenuBuilder()
      .setCustomId(`sharpen:complete:${config.id}`)
      .setPlaceholder("Confirm actual sharpening")
      .addOptions(
        pending.map((r) => ({
          label:
            `${r.player_number ? `#${r.player_number} ` : ""}${r.player_name ?? r.user_name ?? hollowLabel(r.hollow_id ?? "")} · Slot ${r.slot + 1}`.slice(
              0,
              100,
            ),
          description: hollowLabel(r.hollow_id ?? ""),
          value: String(r.slot),
          emoji: hollowRingEmoji(r.hollow_id ?? ""),
        })),
      );
    components.push(
      new ActionRowBuilder<StringSelectMenuBuilder>()
        .addComponents(select)
        .toJSON(),
    );
  }
  if (status === "scheduled")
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
  if (canComplete)
    components.push({
      type: 1,
      components: [
        {
          type: 2,
          style: 2,
          label: "Launch Dashboard",
          custom_id: "sharpen:activity",
        },
      ],
    });
  return richMessage(
    escapeMarkdown(config.description),
    [
      `<t:${config.startsAt}:F>`,
      status === "cancelled"
        ? "Session cancelled"
        : status === "complete"
          ? "Session complete"
          : `${pending.length} awaiting sharpening`,
      ...reservations.map(
        (r) =>
          `${r.slot + 1}. <@${r.user_id}> · Requested ${textHollowEmoji(r.hollow_id ?? "")}${r.completed_at ? (r.outcome === "not-sharpened" ? " · Not sharpened" : ` · Actual ${textHollowEmoji(r.actual_hollow_id ?? r.hollow_id ?? "")} · ${r.actual_pairs ?? 1} pair(s) ✓`) : " · Reserved"}`,
      ),
    ],
    components,
  );
}
export function renderPanel(stock: HollowStock[]): Message {
  const available = stock.filter(bookable);
  return richMessage(
    `${textEmoji("sharpen")} Skate sharpening`,
    [
      ...available.map((hollow) => textHollowEmoji(hollow.id)),
      ...(!available.length ? ["No hollows available."] : []),
    ],
    [
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 1,
            label: "Request a Hollow",
            custom_id: "hollows:request",
            emoji: componentEmoji("request"),
          },
          {
            type: 2,
            style: 2,
            label: "Browse Hollows",
            custom_id: "hollows:catalog:common",
          },
          {
            type: 2,
            style: 2,
            label: "My Requests",
            custom_id: "hollows:mine",
          },
          {
            type: 2,
            style: 2,
            label: "View Sessions",
            custom_id: "sharpen:upcoming",
          },
          { type: 2, style: 2, label: "My Profile", custom_id: "profile:view" },
        ],
      },
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 2,
            label: "Open Profile",
            custom_id: "profile:activity",
          },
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
          `**${stats.reservations}** reservations · **${stats.cancellations}** cancellations`,
          `**${stats.completed}** recorded sharpenings · **${stats.ringUses}** total pairs sharpened`,
          `**${stats.lowRings}** rings low on life`,
        ]
      : tab === "hollows"
        ? snapshot.hollows
            .filter((h) => h.enabled || h.uses)
            .map(
              (h) =>
                `${textHollowEmoji(h.id)} · ${h.uses} pairs · ${Math.max(0, (h.cycle_capacity ?? 320) - (h.cycles_used ?? 0))} ${CYCLES} left`,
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
    lines.push(`<@${memberId}> · No recorded sharpenings.`);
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
        label: "By Hollow",
        custom_id: "sharpen:stats:hollows",
        disabled: tab === "hollows",
      },
      {
        type: 2,
        style: 2,
        label: "By Member",
        custom_id: "sharpen:stats:people",
        disabled: tab === "people" && !memberId,
      },
      {
        type: 2,
        style: 2,
        label: "Launch Dashboard",
        custom_id: "sharpen:activity",
      },
    ],
  });
  return richMessage(
    tab === "overview"
      ? "Sharpening statistics"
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
        `## ${textEmoji(category === "fire" ? "fire_ring" : "radius_ring")} ${category === "common" ? "Common hollows" : category === "fire" ? "Other FIRE hollows" : `Other radius hollows · ${page + 1}/${pages}`}\n-# [Sparx bite / glide guide](${HOLLOW_GUIDE_URL}) · [FIRE comparisons](${FIRE_GUIDE_URL})`,
      ),
    );
  for (const hollow of visible)
    container.addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            `${textHollowEmoji(hollow.id)} · ${stock.some((item) => item.id === hollow.id && bookable(item)) ? "Available" : stock.some((item) => item.id === hollow.id && item.enabled) ? "Ring empty" : "By request"}\n${hollowGuideLines(hollow.id).join("\n")}`,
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
          emoji: componentEmoji("dashboard"),
        },
        {
          type: 2,
          style: 2,
          label: "Other Radius",
          custom_id: "hollows:catalog:radius",
          disabled: radius && page === 0,
          emoji: componentEmoji("radius_ring"),
        },
        {
          type: 2,
          style: 2,
          label: "Other FIRE",
          custom_id: "hollows:catalog:fire",
          disabled: category === "fire",
          emoji: componentEmoji("fire_ring"),
        },
      ],
    },
  ];
  const pageId = (index: number) =>
    ["radius", "radius-more", "radius-last"][index] ?? "radius";
  rows.push({
    type: 1,
    components: [
      ...(radius && page > 0
        ? [
            {
              type: 2 as const,
              style: 2 as const,
              label: "Previous",
              custom_id: `hollows:catalog:${pageId(page - 1)}`,
              emoji: componentEmoji("back"),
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
              emoji: componentEmoji("next"),
            },
          ]
        : []),
      {
        type: 2,
        style: 1,
        label: "Request a Hollow",
        custom_id: "hollows:request",
        emoji: componentEmoji("request"),
      },
    ],
  });
  for (const row of messageRows(rows)) container.addActionRowComponents(row);
  return {
    flags: COMPONENTS_V2,
    components: [container.toJSON()],
    allowed_mentions: noMentions,
  };
}
export function completionModal(
  sessionId: string,
  slot: number,
  cyclesPerBlade: number,
  requestedHollow?: string,
  equipmentEpoch?: number,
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
      `sharpen:finish:${sessionId}:${slot}${equipmentEpoch === undefined ? "" : `:e${equipmentEpoch}`}`,
    )
    .setTitle("Confirm Actual Sharpening")
    .addLabelComponents(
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
      new LabelBuilder()
        .setLabel("Result")
        .setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId("pairs")
            .setRequired(true)
            .addOptions(
              { label: "Sharpened · 2 skates", value: "1", default: true },
              { label: "Not sharpened", value: "0" },
            ),
        ),
      new LabelBuilder()
        .setLabel(PASSES_PER_BLADE)
        .setStringSelectMenuComponent(select),
      new LabelBuilder()
        .setLabel("Note (optional)")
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
