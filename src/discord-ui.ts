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
import {
  CYCLES_LEFT,
  counted,
  cyclesLeft,
  EVERY_MEMBER_CAN_SCHEDULE,
  MODULE_NAMES,
  MODULE_OFF_EFFECT,
  MODULE_ON_EFFECT,
  PASSES_PER_BLADE,
  pairs,
  passesPerBlade,
  RANKS,
  timeZoneName,
} from "./copy";
import { sessionsChannel } from "./core/slots";
import {
  COMPONENTS_V2,
  escapeMarkdown,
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
import type { Reservation, SessionConfig } from "./model";
import {
  type Interaction,
  type Message,
  type MessageRows,
  type ModalComponent,
  noMentions,
} from "./protocol";
import { sessionLifecycle } from "./session-state";
import type { Settings } from "./settings";
import { zoneName } from "./zones";

export function privateMessage(message: Message) {
  return { type: 4, data: { ...message, flags: (message.flags ?? 0) | 64 } };
}
export function privateReply(
  content: string,
  rows: MessageRows = [],
  body?: string,
) {
  return privateMessage(
    richMessage(
      `${textEmoji("denied")} ${content.replace(/\.$/, "")}`,
      body ? [body] : [],
      rows,
      [],
      0xc9463d,
    ),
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

export type SettingsSection =
  | "access"
  | "ranks"
  | "booking"
  | "announcements"
  | "equipment";
/** The Sharpening controls of the settings card. */
const sharpeningRow = {
  type: 1 as const,
  components: [
    {
      type: 2 as const,
      style: 2 as const,
      label: "Manage rings",
      custom_id: "hollows:manage",
    },
    {
      type: 2,
      style: 2,
      label: "Available hollows",
      custom_id: "hollows:configure",
    },
    {
      type: 2,
      style: 2,
      label: "Hollow requests",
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
};
type ModuleLine = {
  id: keyof typeof MODULE_OFF_EFFECT;
  name: string;
  on: boolean;
};
const settingsButton = (
  label: string,
  custom_id: string,
  style: 2 | 4 = 2,
) => ({ type: 2 as const, style, label, custom_id });
/**
 * Settings > Modules: each module with what its switch changes for people, and the switch
 * for someone who may switch modules (Administrator or Manage Server). Only "Off" is marked.
 */
export function modulesMessage(
  modules: readonly ModuleLine[],
  canSwitch: boolean,
): Message {
  return richMessage(
    "Modules",
    modules.map(
      (module) =>
        `${module.name}${module.on ? "" : " · Off"}\n-# ${
          module.on ? MODULE_OFF_EFFECT[module.id] : MODULE_ON_EFFECT[module.id]
        }`,
    ),
    [
      {
        type: 1,
        components: canSwitch
          ? modules.map((module) =>
              settingsButton(
                `Turn ${module.on ? "off" : "on"} ${module.name}`,
                `sharpen:settings:module:${module.id}:${module.on ? "off" : "on"}`,
              ),
            )
          : [settingsButton("My profile", "profile:view")],
      },
    ],
  );
}
/** The confirm before a module goes off: what stops, in a few words. */
export function moduleOffMessage(module: ModuleLine): Message {
  return richMessage(
    `Turn off ${module.name}?`,
    [MODULE_OFF_EFFECT[module.id]],
    [
      {
        type: 1,
        components: [
          settingsButton(
            "Turn off",
            `sharpen:settings:module:${module.id}:off-confirm`,
            4,
          ),
          settingsButton("Back", "sharpen:settings:modules"),
        ],
      },
    ],
  );
}
/** The settings card; while Sharpening is off its Sharpening controls are left out. */
export function settingsMessage(
  settings: Settings,
  sharpening = true,
): Message {
  return richMessage(
    "Settings",
    [
      settings.everyoneCanSchedule
        ? EVERY_MEMBER_CAN_SCHEDULE
        : `Create sessions · ${settings.organizerRoleId ? `<@&${settings.organizerRoleId}>` : "Sharpeners"}`,
      `Run equipment · ${settings.operatorRoleId ? `<@&${settings.operatorRoleId}> + managers` : "server managers"}`,
      settings.managerRoleIds.length
        ? `Managers: ${settings.managerRoleIds.map((id) => `<@&${id}>`).join(" ")}`
        : "No managers yet",
      ...(settings.captainRoleId || settings.alternateRoleId
        ? [
            [
              settings.captainRoleId &&
                `Captain: <@&${settings.captainRoleId}>`,
              settings.alternateRoleId &&
                `Alternate: <@&${settings.alternateRoleId}>`,
            ]
              .filter(Boolean)
              .join(" · "),
          ]
        : []),
      `Books first · ${settings.priorityRoleId ? `<@&${settings.priorityRoleId}>` : "no role"}`,
      `Can reserve · ${settings.bookingRoleId ? `<@&${settings.bookingRoleId}>` : "every member"}`,
      `Up to ${settings.maxSlots} slots · ${settings.slotMinutes} minutes each · ${timeZoneName(settings.timeZone)}`,
      settings.bookingCloseMinutes || settings.cancellationCloseMinutes
        ? `Reservations close ${settings.bookingCloseMinutes ? `${settings.bookingCloseMinutes} min before` : "at the start"} · cancellations ${settings.cancellationCloseMinutes ? `${settings.cancellationCloseMinutes} min before` : "at the start"}`
        : "Reservations close at the start · cancellations close at the start",
      `Posts ${counted(settings.announcementDaysBefore, "day")} before${sessionsChannel(settings) ? ` in <#${sessionsChannel(settings)}>` : ""}`,
      `${passesPerBlade(settings.cyclesPerBlade)} · ring low at ${settings.lowRingPercent}%`,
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
            label: RANKS,
            custom_id: "sharpen:settings:ranks",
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
            label: "Ring defaults",
            custom_id: "sharpen:settings:equipment",
          },
        ],
      },
      ...(sharpening ? [sharpeningRow] : []),
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 2,
            label: "Modules",
            custom_id: "sharpen:settings:modules",
          },
          ...(sharpening
            ? [
                {
                  type: 2 as const,
                  style: 2 as const,
                  label: "Equipment pool",
                  custom_id: "sharpen:equipment",
                },
              ]
            : []),
          {
            type: 2,
            style: 2,
            label: MODULE_NAMES["stick-puck"],
            custom_id: "sharpen:settings:stick-puck",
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
  );
}
const SETTINGS_TITLES: Record<SettingsSection, string> = {
  access: "Access",
  ranks: RANKS,
  booking: "Booking",
  announcements: "Announcements",
  equipment: "Ring defaults",
};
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
          label: n ? `${counted(n, "day")} before` : "Post now",
          value: String(n),
          default: n === settings.announcementDaysBefore,
        })),
    );
  const modal = new ModalBuilder()
    .setCustomId(`sharpen:settings-submit:${section}`)
    .setTitle(SETTINGS_TITLES[section]);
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
        "Sharpeners",
      ),
      role(
        "operator",
        "Sharpener role",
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
  if (section === "ranks") {
    const managers = new RoleSelectMenuBuilder()
      .setCustomId("managers")
      .setRequired(false)
      .setMinValues(0)
      .setMaxValues(5)
      .setPlaceholder("None");
    if (settings.managerRoleIds.length)
      managers.setDefaultRoles(settings.managerRoleIds);
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel("Manager roles")
        .setRoleSelectMenuComponent(managers),
      role("captain", "Captain role", settings.captainRoleId, "None"),
      role("alternate", "Alternate role", settings.alternateRoleId, "None"),
    );
  }
  if (section === "booking")
    modal.addLabelComponents(
      new LabelBuilder()
        .setLabel("Time zone")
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

export function remainingModal(ring: HollowStock) {
  const modal = new ModalBuilder()
    .setCustomId(`hollows:remaining-submit:${ring.id}:${ring.generation}`)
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
): Message {
  const remaining = Math.max(0, ring.cycle_capacity - ring.cycles_used);
  const percent = Math.max(
    0,
    Math.min(100, Math.round((remaining / ring.cycle_capacity) * 100)),
  );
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
  const life =
    remaining === 0
      ? `${textEmoji("warning")} `
      : percent <= lowRingPercent
        ? `${textEmoji("ring_low")} `
        : "";
  return richMessage(
    `${hollowSize(ring.id)} ring`,
    [
      `${life}Ring life **${percent}%**${remaining === 0 ? " · empty" : percent <= lowRingPercent ? " · low" : ""}`,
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
            custom_id: `hollows:usage:${ring.id}`,
          },
          {
            type: 2,
            style: 2,
            label: "Replace ring",
            custom_id: `hollows:replace:${ring.id}:${ring.generation}`,
          },
          {
            type: 2,
            style: 2,
            label: "Set ring life",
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
export function managementMessage(
  config: SessionConfig,
  reservations: Reservation[],
  canComplete = true,
  now = Date.now() / 1000,
): Message {
  const pending = reservations.filter((r) => !r.completed_at);
  const status = sessionLifecycle(config, now);
  const components: MessageRows = [];
  if (pending.length && !config.cancelled && canComplete) {
    const select = new StringSelectMenuBuilder()
      .setCustomId(`sharpen:complete:${config.id}`)
      .setPlaceholder("Confirm sharpening")
      .addOptions(
        pending.map((r) => ({
          label: ((r.player_name ?? r.user_name)
            ? `${r.player_number ? `#${r.player_number} ` : ""}${r.player_name ?? r.user_name} · slot ${r.slot + 1}`
            : `Slot ${r.slot + 1}`
          ).slice(0, 100),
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
          label: "Cancel session",
          custom_id: `sharpen:close:${config.id}`,
        },
      ],
    });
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
  return richMessage(
    `${mark}${escapeMarkdown(config.description)}`,
    [
      `Starts <t:${config.startsAt}:F>`,
      status === "cancelled"
        ? "Session cancelled"
        : status === "complete"
          ? "Session complete"
          : `${pending.length} left to sharpen`,
      ...reservations.map((r) => {
        const hollow = hollowWords(r.hollow_id ?? "");
        const changed =
          r.actual_hollow_id && r.actual_hollow_id !== r.hollow_id
            ? `, changed from ${hollowSize(r.hollow_id ?? "")}`
            : "";
        const row = `${r.slot + 1}. <@${r.user_id}> · `;
        if (!r.completed_at) return `${row}${hollow}`;
        if (r.outcome === "not-sharpened")
          return `${row}${hollow} · ${textEmoji("skipped")} Not sharpened`;
        return r.actual_hollow_id && r.actual_hollow_id !== r.hollow_id
          ? `${row}${textEmoji("complete")} ${pairs(r.actual_pairs ?? 1)} sharpened · ${hollowSize(r.actual_hollow_id)}${changed}`
          : `${row}${hollow} · ${textEmoji("complete")} ${pairs(r.actual_pairs ?? 1)} sharpened`;
      }),
    ],
    components,
  );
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
    .setTitle("Confirm sharpening")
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
