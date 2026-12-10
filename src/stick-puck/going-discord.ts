import { ActionRowBuilder, StringSelectMenuBuilder } from "@discordjs/builders";
import {
  ARENA_SITE,
  CHOOSE_DAY,
  CHOOSE_SESSIONS,
  counted,
  GOING_EXPIRED,
  GOING_GONE,
  GOING_NO_SESSIONS,
  GOING_STARTED,
  GOING_WEEK_ENDED,
  goingTo,
  NOT_GOING,
  PICKS_UNCHANGED,
  SCHEDULE_NOT_AVAILABLE,
} from "../copy";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { escapeMarkdown, keepOrder } from "../discord-layout";
import { privateMessage, privateReply, richMessage } from "../discord-ui";
import { componentEmoji, textEmoji } from "../emojis";
import type { Interaction, Message, MessageRows } from "../protocol";
import { arenaOptions, type SessionOption, setPicks } from "./going";
import { PACKS } from "./packs";
import { arenaWeekOf } from "./posts";
import { type ArenaWeek, dayLabel, loaded } from "./render";
import { spSettings } from "./settings";
import { localDate, weekBounds } from "./time";
import { sessionKey } from "./types";

/** Discord's most options in one select. */
const MOST = 25;
const RED = 0xc9463d;
const ID =
  /^sp:(going|going-day|going-pick):(\d{4}-\d{2}-\d{2}):([a-z0-9-]+)(?::(\d{4}-\d{2}-\d{2}))?$/;

/** Every `sp:going` control: the post's button, the day select and the session select. */
export const isGoingId = (customId: string) =>
  /^sp:going(?:-|:)/.test(customId);

const optionDate = (week: ArenaWeek, option: SessionOption) =>
  localDate(Number(option.key.split(":")[1]), week.pack.timeZone);

const optionsOf = (week: ArenaWeek, options: SessionOption[], date: string) =>
  options.filter((o) => optionDate(week, o) === date);

const select = (customId: string) =>
  new StringSelectMenuBuilder().setCustomId(customId);
const rowOf = (menu: StringSelectMenuBuilder) =>
  new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu).toJSON();

/** The private Going message: the arena's name, what the member is going to, and the selects.
 *  `notice` is the title of a refused change, shown with the picker again. */
export function goingMessage(
  core: Core,
  monday: string,
  rinkId: string,
  userId: string,
  now: number,
  date?: string,
  notice?: string,
): Message {
  const area = spSettings(core.storage.sql).area;
  const week = area ? arenaWeekOf(core, area, monday, rinkId, now) : null;
  if (!week) return refusal(SCHEDULE_NOT_AVAILABLE, rinkId);
  const options = arenaOptions(week, now);
  const mine = new Set(
    options
      .filter((o) => week.going.get(o.key)?.includes(userId))
      .map((o) => o.key),
  );
  const rows: MessageRows = [];
  const byDay = !!options.length && options.length > MOST;
  const days = [...new Set(options.map((o) => optionDate(week, o)))];
  const chosen = byDay && date && days.includes(date) ? date : undefined;
  if (byDay) {
    const menu = select(`sp:going-day:${monday}:${rinkId}`)
      .setPlaceholder(CHOOSE_DAY)
      .addOptions(
        days.map((day) => {
          const ofDay = optionsOf(week, options, day);
          const going = ofDay.filter((o) => mine.has(o.key)).length;
          const emoji = going ? componentEmoji("answer_in") : undefined;
          return {
            label: dayLabel(day),
            value: day,
            description: `${counted(ofDay.length, "session")}${going ? ` · going to ${going}` : ""}`,
            default: day === chosen,
            ...(emoji && { emoji }),
          };
        }),
      );
    rows.push(rowOf(menu));
  }
  if (!byDay || chosen) {
    const shown = chosen ? optionsOf(week, options, chosen) : options;
    const menu = select(
      `sp:going-pick:${monday}:${rinkId}${chosen ? `:${chosen}` : ""}`,
    )
      .setPlaceholder(CHOOSE_SESSIONS)
      .setMinValues(0)
      .setMaxValues(shown.length)
      .addOptions(
        shown.map((o) => ({
          label: o.label,
          value: o.key,
          default: mine.has(o.key),
        })),
      );
    rows.push(rowOf(menu));
  }
  const name = escapeMarkdown(week.rink.name);
  if (notice)
    return richMessage(
      `${textEmoji("denied")} ${notice}`,
      [PICKS_UNCHANGED],
      keepOrder(rows),
      [],
      RED,
    );
  const line = mine.size
    ? `${textEmoji("answer_in")} ${goingTo(mine.size)}`.trim()
    : NOT_GOING;
  return richMessage(name, [line], keepOrder(rows));
}

export const profileRows = (): MessageRows => [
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
];

/** The refusal card, with the arena's site as its control when the arena is known; the profile otherwise. */
function refusal(title: string, rinkId?: string): Message {
  const url = Object.values(PACKS)
    .flatMap((pack) => pack.rinks)
    .find((rink) => rink.id === rinkId)?.url;
  const rows: MessageRows = url
    ? [
        {
          type: 1,
          components: [{ type: 2, style: 5, label: ARENA_SITE, url }],
        },
      ]
    : profileRows();
  return privateReply(title, rows).data;
}

/** Answers an `sp:going` control: the button opens the picker, the selects update it in place. */
export function routeGoing(core: Core, i: Interaction, userId: string): object {
  const custom = i.data?.custom_id ?? "";
  const match = ID.exec(custom);
  const now = Date.now();
  const area = spSettings(core.storage.sql).area;
  const pack = area ? PACKS[area] : undefined;
  const [, action, monday = "", rinkId = "", date] = match ?? [];
  const known = pack?.rinks.some((r) => r.id === rinkId);
  const opens = action === "going";
  const answer = (message: Message) =>
    opens ? privateMessage(message) : { type: 7, data: message };
  if (!match || !pack || !known)
    return answer(refusal(GOING_EXPIRED, known ? rinkId : undefined));
  if (now >= weekBounds(monday, pack.timeZone).end * 1000)
    return answer(refusal(GOING_WEEK_ENDED, rinkId));
  const week = arenaWeekOf(core, pack.id, monday, rinkId, now);
  if (!week || !loaded(week))
    return answer(refusal(SCHEDULE_NOT_AVAILABLE, rinkId));
  const options = arenaOptions(week, now);
  if (!options.length) return answer(refusal(GOING_NO_SESSIONS, rinkId));
  const open = (day?: string, notice?: string) =>
    goingMessage(core, monday, rinkId, userId, now, day, notice);
  if (opens) return privateMessage(open());
  const values = i.data?.values ?? [];
  if (action === "going-day") return { type: 7, data: open(values[0]) };
  // The sessions on offer come from the id and the stored schedule, never from the payload.
  return runMutation(core.storage, "mutations", `sp-int:${i.id}`, () => {
    const offered = (date ? optionsOf(week, options, date) : options).map(
      (o) => o.key,
    );
    if (!values.every((key) => offered.includes(key))) {
      const started = values.some((key) =>
        week.sessions.some(
          (s) => sessionKey(s) === key && s.startsAt * 1000 <= now,
        ),
      );
      return {
        type: 7,
        data: open(date, started ? GOING_STARTED : GOING_GONE),
      };
    }
    setPicks(core, monday, rinkId, userId, offered, values, now);
    return { type: 7, data: open(date) };
  });
}
