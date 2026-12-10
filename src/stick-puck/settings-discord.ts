import {
  ChannelSelectMenuBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
} from "@discordjs/builders";
import {
  GOING_EXPIRED,
  MISSING,
  MODULE_NAMES,
  stickPuckPostFailed,
} from "../copy";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { keepOrder } from "../discord-layout";
import { modalValue, richMessage } from "../discord-ui";
import { textEmoji } from "../emojis";
import { InputError } from "../errors";
import type { Interaction, MessageRows } from "../protocol";
import { type Actor, isAdmin } from "../settings";
import { zoneName } from "../zones";
import { PACKS, packOf } from "./packs";
import { syncArenaPosts } from "./posts";
import {
  SP_DAYS,
  SP_HOURS,
  type SpSettings,
  saveSpSettings,
  serverZone,
  spChannel,
  spSettings,
} from "./settings";
import { localDate, mondayOf } from "./time";
import type { PackId } from "./types";

const GREY = 0x747f8d;
const DAYS: Record<number, string> = {
  1: "Monday",
  4: "Thursday",
  5: "Friday",
  6: "Saturday",
  7: "Sunday",
};
const hourLabel = (hour: number) =>
  `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`;
const warned = (line: string) => `${textEmoji("warning")} ${line}`.trim();

/** Whether a post of this week or later in the channel has given up: inactive with its error kept. A transient error is still being retried and does not count. */
function weekFailing(core: Core, s: SpSettings): boolean {
  const pack = packOf(s.area);
  const channel = spChannel(core);
  if (!pack || !channel) return false;
  const monday = mondayOf(
    localDate(Math.floor(Date.now() / 1000), pack.timeZone),
  );
  return (
    core.storage.sql
      .exec(
        "SELECT 1 FROM posts WHERE module = 'stick-puck' AND channel_id = ? AND subject >= ? AND active = 0 AND last_error IS NOT NULL LIMIT 1",
        channel,
        monday,
      )
      .toArray().length > 0
  );
}

/** The section's lines: what is set, and what the server will receive or, in its place, that a post gave up. */
export function sectionLines(core: Core, s: SpSettings): string[] {
  const channel = spChannel(core);
  return [
    s.area ? `Area · ${PACKS[s.area].name}` : warned(`Area · ${MISSING}`),
    s.area && channel
      ? weekFailing(core, s)
        ? warned(stickPuckPostFailed(channel))
        : `Posts ${DAYS[s.postDay]} at ${hourLabel(s.postHour)} in <#${channel}>`
      : channel
        ? `Channel · <#${channel}>`
        : warned(`Channel · ${MISSING}`),
  ];
}

/** The settings card's Stick and Puck section; `nav` is the settings section select. */
export function stickPuckCard(core: Core, nav?: MessageRows[number]) {
  const s = spSettings(core.storage.sql);
  return richMessage(
    MODULE_NAMES["stick-puck"],
    sectionLines(core, s),
    keepOrder([
      ...(nav ? [nav] : []),
      {
        type: 1,
        components: [
          {
            type: 2,
            style: 2,
            label: "Edit",
            custom_id: "sharpen:settings:stick-puck:edit",
          },
        ],
      },
    ]),
    [],
    GREY,
  );
}

function editModal(core: Core) {
  const s = spSettings(core.storage.sql);
  const area = new StringSelectMenuBuilder()
    .setCustomId("area")
    .setRequired(true)
    .addOptions(
      Object.values(PACKS).map((pack) => ({
        label: pack.name,
        value: pack.id,
        default: pack.id === s.area,
      })),
    );
  const channel = new ChannelSelectMenuBuilder()
    .setCustomId("channel")
    .setRequired(true)
    .setMinValues(1)
    .setMaxValues(1)
    .setChannelTypes(0, 5);
  if (s.channelId) channel.setDefaultChannels(s.channelId);
  const day = new StringSelectMenuBuilder()
    .setCustomId("day")
    .setRequired(true)
    .addOptions(
      SP_DAYS.map((value) => ({
        label: DAYS[value] ?? "",
        value: String(value),
        default: value === s.postDay,
      })),
    );
  const hour = new StringSelectMenuBuilder()
    .setCustomId("hour")
    .setRequired(true)
    .addOptions(
      SP_HOURS.map((value) => ({
        label: hourLabel(value),
        value: String(value),
        default: value === s.postHour,
      })),
    );
  const modal = new ModalBuilder()
    .setCustomId("sharpen:settings-submit:stick-puck")
    .setTitle(MODULE_NAMES["stick-puck"])
    .addLabelComponents(
      new LabelBuilder().setLabel("Area").setStringSelectMenuComponent(area),
      new LabelBuilder()
        .setLabel("Channel")
        .setDescription("Gets the weekly schedule")
        .setChannelSelectMenuComponent(channel),
      new LabelBuilder().setLabel("Post day").setStringSelectMenuComponent(day),
      new LabelBuilder()
        .setLabel(`Post time (${zoneName(serverZone(core))})`)
        .setStringSelectMenuComponent(hour),
    );
  return { type: 9, data: modal.toJSON() };
}

/** The three ids of the section: show the card, open the form, save it. Administrators only. */
export function routeSettings(
  core: Core,
  i: Interaction,
  actor: Actor,
  nav?: MessageRows[number],
): object {
  if (!isAdmin(actor))
    throw new InputError("Only server managers can change settings.");
  const id = i.data?.custom_id ?? "";
  if (i.type === 3 && id === "sharpen:settings:stick-puck")
    return { type: 7, data: stickPuckCard(core, nav) };
  if (i.type === 3 && id === "sharpen:settings:stick-puck:edit")
    return editModal(core);
  if (i.type !== 5 || id !== "sharpen:settings-submit:stick-puck")
    throw new InputError(
      "This control is no longer available.",
      undefined,
      GOING_EXPIRED,
    );
  const value = (key: string) => modalValue(i, key)?.values?.[0];
  return runMutation(core.storage, "mutations", `sp-int:${i.id}`, () => {
    saveSpSettings(
      core.storage.sql,
      {
        area: value("area") as PackId | undefined,
        channelId: value("channel"),
        postDay: Number(value("day")),
        postHour: Number(value("hour")),
      },
      actor.id,
      Date.now(),
    );
    syncArenaPosts(core, Date.now(), true);
    return { type: 7, data: stickPuckCard(core, nav) };
  });
}
