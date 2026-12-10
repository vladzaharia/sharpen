import {
  ChannelSelectMenuBuilder,
  LabelBuilder,
  ModalBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import {
  counted,
  FETCH_SCOPE_NAMES,
  FIELD_LABELS,
  MODULE_NAMES,
  ROLE_SLOT_COPY,
  ROLE_UNSET,
  SECTION_NAMES,
  SETTING_GROUP_NAMES,
  SLOT_COPY,
  timeZoneName,
} from "./copy";
import type { Access } from "./core/access";
import {
  type ModuleSource,
  moduleOn,
  ROLE_REGISTRY,
  type RoleSlotId,
  SLOT_REGISTRY,
  type SlotId,
} from "./core/module-registry";
import {
  type GroupId,
  groupFields,
  groupRevision,
  mayEdit,
  SECTIONS,
  type SectionField,
  type SectionId,
  sectionOff,
  valueAt,
  viewableFields,
} from "./core/sections";
import type { Resolved } from "./core/slots";
import { keepOrder, richMessage } from "./discord-layout";
import { type EmojiName, textEmoji } from "./emojis";
import type { Message, MessageRows, ModalComponent } from "./protocol";
import type { Settings } from "./settings";

/** Who is reading the card, which modules are on, and where an unset channel slot posts in effect. */
export type CardContext = {
  access: Access;
  modules: ModuleSource;
  channel?: (slot: SlotId) => Resolved;
};

const fieldLabel = (field: SectionField) =>
  field.kind === "channel"
    ? SLOT_COPY[field.slot as SlotId].label
    : field.kind === "role" || field.kind === "roles"
      ? ROLE_SLOT_COPY[field.slot as RoleSlotId].label
      : FIELD_LABELS[field.id as keyof typeof FIELD_LABELS];

/** The custom emoji beside a card line, where one of the set means what the line is about. */
const LINE_EMOJI: Partial<Record<string, EmojiName>> = {
  captainRoleId: "rank_c",
  alternateRoleId: "rank_a",
  bookingRoleId: "privacy",
  gamesChannelId: "game",
  announcementChannelId: "calendar",
  fetchScope: "league",
  cyclesPerBlade: "blade",
  lowRingPercent: "ring_low",
  cancellationCloseMinutes: "cancel",
};
const minutesBefore = (n: number) =>
  n ? `${counted(n, "minute")} before` : "At the start";

/** A field's value in words, for the card; an unset slot says what holds in its place. */
function fieldText(
  field: SectionField,
  settings: Settings,
  ctx: CardContext,
): string {
  const value = valueAt(settings, field.path ?? field.id);
  if (field.kind === "channel") {
    if (value) return `<#${value}>`;
    const effective = ctx.channel?.(field.slot as SlotId);
    return effective && "channelId" in effective
      ? `<#${effective.channelId}>`
      : effective && "dm" in effective
        ? "Direct messages"
        : "Not set";
  }
  if (field.kind === "role" || field.kind === "roles") {
    const ids = [value].flat().filter(Boolean) as string[];
    return ids.length
      ? ids.map((id) => `<@&${id}>`).join(" ")
      : ROLE_UNSET[ROLE_REGISTRY[field.slot as RoleSlotId].unset];
  }
  if (field.kind === "boolean") return value ? "On" : "Off";
  const n = Number(value);
  switch (field.id) {
    case "fetchScope":
      return FETCH_SCOPE_NAMES[value as keyof typeof FETCH_SCOPE_NAMES];
    case "timeZone":
      return timeZoneName(String(value));
    case "announcementDaysBefore":
      return n ? counted(n, "day") : "Post now";
    case "slotMinutes":
      return counted(n, "minute");
    case "maxSlots":
      return counted(n, "slot");
    case "bookingCloseMinutes":
    case "cancellationCloseMinutes":
      return minutesBefore(n);
    case "cyclesPerBlade":
      return counted(n, "pass", "passes");
    case "lowRingPercent":
      return `${n}%`;
    case "offerHoldDays":
      return `${counted(n, "day")} after a sharpen`;
    case "offerSweepHours":
      return `${counted(n, "hour")} before`;
    default:
      return String(value);
  }
}

/** The card's lines: one per field, quiet hours as one line. */
function cardLines(
  fields: readonly SectionField[],
  settings: Settings,
  ctx: CardContext,
): string[] {
  const line = (emoji: EmojiName | undefined, label: string, text: string) =>
    `${emoji ? `${textEmoji(emoji)} ` : ""}${label} · ${text}`;
  return fields.flatMap((field) => {
    if (field.id === "quietEnd") return [];
    if (field.id === "quietStart")
      return [
        line(
          "quiet",
          FIELD_LABELS.quietHours,
          `${settings.team.quietStart}–${settings.team.quietEnd}`,
        ),
      ];
    return [
      line(
        LINE_EMOJI[field.id],
        fieldLabel(field),
        fieldText(field, settings, ctx),
      ),
    ];
  });
}

/** The fields of a section the reader sees, of modules that are on. */
const sectionFields = (sectionId: SectionId, ctx: CardContext) =>
  viewableFields(ctx.access, ctx.modules)
    .filter(({ section }) => section === sectionId)
    .map(({ field }) => field);

/** The sections a person may view: those with a field `viewableFields` shows them. */
export function viewableSections(ctx: CardContext): SectionId[] {
  const seen = new Set(
    viewableFields(ctx.access, ctx.modules).map(({ section }) => section),
  );
  return SECTIONS.filter((section) => seen.has(section.id)).map(
    (section) => section.id,
  );
}

const button = (label: string, custom_id: string) => ({
  type: 2 as const,
  style: 2 as const,
  label,
  custom_id,
});

/** The section select: Modules first, then each section the person may view. */
export function sectionSelect(
  ctx: CardContext,
  current?: SectionId | "switches",
): MessageRows[number] {
  return {
    type: 1,
    components: [
      new StringSelectMenuBuilder()
        .setCustomId("sharpen:settings:section")
        .addOptions(
          (["switches", ...viewableSections(ctx)] as const).map((id) => ({
            label: SECTION_NAMES[id],
            value: id,
            default: id === current,
          })),
        )
        .toJSON(),
    ],
  } as MessageRows[number];
}

/** Whether the reader may open Stick and Puck's settings: its slot's editor. */
export const mayEditStickPuck = (ctx: CardContext) =>
  moduleOn(ctx.modules, "stick-puck") &&
  mayEdit(SLOT_REGISTRY["stick-puck.schedule"].editor, ctx.access);

/** The groups of a section the reader may change. */
export const editableGroups = (sectionId: SectionId, ctx: CardContext) => [
  ...new Set(
    sectionFields(sectionId, ctx)
      .filter(
        (field) =>
          field.kind !== "messages" && mayEdit(field.editor, ctx.access),
      )
      .map((field) => field.group),
  ),
];

/** One settings section on Discord: its values in words, Edit per group the reader may change, and the tools the reader may use. */
export function settingsMessage(
  settings: Settings,
  sectionId: SectionId,
  ctx: CardContext,
): Message {
  const fields = sectionFields(sectionId, ctx).filter(
    (field) => field.kind !== "messages",
  );
  const groups = [...new Set(fields.map((field) => field.group))];
  const edits = editableGroups(sectionId, ctx).map((group) =>
    button(
      groups.length > 1
        ? `Edit ${SETTING_GROUP_NAMES[group].toLowerCase()}`
        : "Edit",
      `sharpen:settings:${group}`,
    ),
  );
  // Stick and Puck keeps its own card (its own session owns it); the button opens it from any other section.
  const tools =
    sectionId === "sharpening"
      ? ctx.access.sharpener
        ? [
            button("Manage rings", "hollows:manage"),
            button("Available hollows", "hollows:configure"),
            button("Hollow requests", "hollows:requests"),
            ...(ctx.access.administrator
              ? [button("Equipment pool", "sharpen:equipment")]
              : []),
          ]
        : []
      : mayEditStickPuck(ctx)
        ? [button(MODULE_NAMES["stick-puck"], "sharpen:settings:stick-puck")]
        : [];
  const last = [
    ...tools,
    ...(ctx.access.sharpener
      ? [button("Open dashboard", "sharpen:activity")]
      : []),
  ].slice(0, 5);
  return richMessage(
    SECTION_NAMES[sectionId],
    cardLines(fields, settings, ctx),
    keepOrder([
      sectionSelect(ctx, sectionId),
      ...(edits.length ? [{ type: 1 as const, components: edits }] : []),
      ...(last.length ? [{ type: 1 as const, components: last }] : []),
    ] as MessageRows),
  );
}

/** A group's modal: the fields the reader may change, of modules that are on. */
export function settingsModal(
  settings: Settings,
  group: GroupId,
  ctx?: CardContext,
) {
  const modal = new ModalBuilder()
    .setCustomId(
      `sharpen:settings-submit:${group}:${groupRevision(settings, group)}`,
    )
    .setTitle(SETTING_GROUP_NAMES[group]);
  for (const { field, discord } of groupFields(group)) {
    if (field.group !== group) continue;
    if (
      ctx &&
      (sectionOff(field.module, ctx.modules) ||
        !mayEdit(field.editor, ctx.access))
    )
      continue;
    const value = valueAt(settings, field.path ?? field.id);
    const label = new LabelBuilder().setLabel(fieldLabel(field));
    // A slot says where it is chosen what it receives or grants.
    if (field.kind === "channel")
      label.setDescription(SLOT_COPY[field.slot as SlotId].receives);
    else if (field.kind === "role" || field.kind === "roles")
      label.setDescription(ROLE_SLOT_COPY[field.slot as RoleSlotId].grants);
    if (field.kind === "role" || field.kind === "roles") {
      const many = field.kind === "roles" ? 5 : 1;
      const select = new RoleSelectMenuBuilder()
        .setCustomId(discord)
        .setRequired(false)
        .setMinValues(0)
        .setMaxValues(many);
      const chosen = [value].flat().filter(Boolean) as string[];
      if (chosen.length) select.setDefaultRoles(...chosen);
      modal.addLabelComponents(label.setRoleSelectMenuComponent(select));
    } else if (field.kind === "channel") {
      const select = new ChannelSelectMenuBuilder()
        .setCustomId(discord)
        .setRequired(false)
        .setMinValues(0)
        .setMaxValues(1)
        .setChannelTypes(
          ...(SLOT_REGISTRY[field.slot as SlotId].needs === "thread"
            ? [0]
            : [0, 5]),
        );
      if (value) select.setDefaultChannels(String(value));
      modal.addLabelComponents(label.setChannelSelectMenuComponent(select));
    } else if (
      field.kind === "boolean" ||
      field.kind === "choice" ||
      field.id === "announcementDaysBefore" ||
      field.id === "cyclesPerBlade"
    ) {
      const options: [string, string][] =
        field.kind === "boolean"
          ? [
              ["on", "On"],
              ["off", "Off"],
            ]
          : field.kind === "choice"
            ? (field.choices ?? []).map((choice) => [
                choice,
                FETCH_SCOPE_NAMES[choice as keyof typeof FETCH_SCOPE_NAMES],
              ])
            : field.id === "cyclesPerBlade"
              ? Array.from({ length: 20 }, (_, n) => [
                  String(n + 1),
                  String(n + 1),
                ])
              : [...new Set([0, 1, 2, 3, 7, 14, 30, 60, Number(value)])]
                  .sort((a, b) => a - b)
                  .map((n) => [
                    String(n),
                    n ? `${counted(n, "day")} before` : "Post now",
                  ]);
      const stored =
        field.kind === "boolean" ? (value ? "on" : "off") : String(value);
      modal.addLabelComponents(
        label.setStringSelectMenuComponent(
          new StringSelectMenuBuilder()
            .setCustomId(discord)
            .setRequired(true)
            .addOptions(
              options.map(([option, text]) => ({
                label: text,
                value: option,
                default: option === stored,
              })),
            ),
        ),
      );
    } else
      modal.addLabelComponents(
        label.setTextInputComponent(
          new TextInputBuilder()
            .setCustomId(discord)
            .setStyle(1)
            .setRequired(true)
            .setMaxLength(field.kind === "text" ? 64 : 5)
            .setValue(String(value)),
        ),
      );
  }
  return { type: 9, data: modal.toJSON() };
}

/** A modal component's value as the web would send it for the field. */
export function modalFieldValue(
  field: SectionField,
  component: ModalComponent,
): unknown {
  const first = component.values?.[0];
  if (field.kind === "role" || field.kind === "channel") return first ?? "";
  if (field.kind === "roles") return component.values ?? [];
  if (field.kind === "integer") return Number(component.value ?? first);
  if (field.kind === "boolean") return (first ?? component.value) === "on";
  return component.value ?? first ?? "";
}
