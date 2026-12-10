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
  GROUP_NAMES,
  MODULE_NAMES,
  ROLE_SLOT_COPY,
  SECTION_NAMES,
  SLOT_COPY,
  timeZoneName,
} from "./copy";
import type { Access } from "./core/access";
import {
  type ModuleSource,
  moduleOn,
  type RoleSlotId,
  SLOT_REGISTRY,
  type SlotId,
} from "./core/module-registry";
import {
  type GroupId,
  groupFields,
  mayEdit,
  SECTION_REGISTRY,
  SECTIONS,
  type SectionField,
  type SectionId,
  sectionOff,
  valueAt,
  visibleFields,
} from "./core/sections";
import { richMessage } from "./discord-layout";
import type { Message, MessageRows, ModalComponent } from "./protocol";
import type { Settings } from "./settings";

/** Who is reading the card, and which modules are on. */
export type CardContext = { access: Access; modules: ModuleSource };

const fieldLabel = (field: SectionField) =>
  field.kind === "channel"
    ? SLOT_COPY[field.slot as SlotId].label
    : field.kind === "role" || field.kind === "roles"
      ? ROLE_SLOT_COPY[field.slot as RoleSlotId].label
      : FIELD_LABELS[field.id as keyof typeof FIELD_LABELS];

/** A field's value in words, for the card. */
function fieldText(field: SectionField, settings: Settings): string {
  const value = valueAt(settings, field.path ?? field.id);
  if (field.kind === "channel") return value ? `<#${value}>` : "Not set";
  if (field.kind === "role") return value ? `<@&${value}>` : "Not set";
  if (field.kind === "roles")
    return Array.isArray(value) && value.length
      ? value.map((id) => `<@&${id}>`).join(" ")
      : "Not set";
  if (field.kind === "boolean") return value ? "On" : "Off";
  if (field.id === "fetchScope")
    return FETCH_SCOPE_NAMES[value as keyof typeof FETCH_SCOPE_NAMES];
  if (field.id === "timeZone") return timeZoneName(String(value));
  if (field.id === "announcementDaysBefore")
    return value ? `${counted(Number(value), "day")} before` : "Post now";
  return String(value);
}

/** The sections a person may view (design 4.1): managers every section of an on module; a sharpener Sharpening only. */
export function viewableSections(ctx: CardContext): SectionId[] {
  return SECTIONS.filter(
    (section) =>
      !sectionOff(section.owner, ctx.modules) &&
      (ctx.access.manager ||
        (section.id === "sharpening" && ctx.access.sharpener)),
  ).map((section) => section.id);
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
  current: SectionId | "switches",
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

/** One settings section on Discord: its values in words, Edit per group the reader may change, Open dashboard. */
export function settingsMessage(
  settings: Settings,
  sectionId: SectionId,
  ctx: CardContext,
): Message {
  const section = SECTION_REGISTRY[sectionId];
  const fields = visibleFields(section, ctx.modules).filter(
    (field) => field.kind !== "messages",
  );
  const groups = [...new Set(fields.map((field) => field.group))];
  const edits = groups
    .filter((group) =>
      fields.some(
        (field) => field.group === group && mayEdit(field.editor, ctx.access),
      ),
    )
    .map((group) =>
      button(
        groups.length > 1 ? `Edit ${GROUP_NAMES[group].toLowerCase()}` : "Edit",
        `sharpen:settings:${group}`,
      ),
    );
  // Stick and Puck keeps its own card (its own session owns it); the button opens it from any section.
  const tools =
    sectionId === "sharpening"
      ? [
          button("Manage rings", "hollows:manage"),
          button("Available hollows", "hollows:configure"),
          button("Hollow requests", "hollows:requests"),
          ...(ctx.access.administrator
            ? [button("Equipment pool", "sharpen:equipment")]
            : []),
        ]
      : ctx.access.manager && moduleOn(ctx.modules, "stick-puck")
        ? [button(MODULE_NAMES["stick-puck"], "sharpen:settings:stick-puck")]
        : [];
  return richMessage(
    SECTION_NAMES[sectionId],
    fields.map(
      (field) => `${fieldLabel(field)} · ${fieldText(field, settings)}`,
    ),
    [
      sectionSelect(ctx, sectionId),
      ...(edits.length ? [{ type: 1 as const, components: edits }] : []),
      {
        type: 1,
        components: [
          ...tools,
          button("Open dashboard", "sharpen:activity"),
        ].slice(0, 5),
      },
    ] as MessageRows,
  );
}

/** A group's modal: the fields the reader may change, of modules that are on. */
export function settingsModal(
  settings: Settings,
  group: GroupId,
  ctx?: CardContext,
) {
  const modal = new ModalBuilder()
    .setCustomId(`sharpen:settings-submit:${group}`)
    .setTitle(GROUP_NAMES[group]);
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
