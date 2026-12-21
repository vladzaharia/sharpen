import { ActionRowBuilder, StringSelectMenuBuilder } from "@discordjs/builders";
import {
  ARENA_SITE,
  CHOOSE_DAY,
  CHOOSE_SESSIONS,
  counted,
  FULL,
  GOALIE,
  GOING_EXPIRED,
  GOING_GONE,
  GOING_STARTED,
  goingTo,
  ICE_JERSEY,
  KIND_NAMES,
  NOT_GOING,
  PICKS_UNCHANGED,
  SCHEDULE_NOT_AVAILABLE,
  SKATER,
} from "../copy";
import { runMutation } from "../core/ledger";
import type { Core } from "../core/module";
import { escapeMarkdown, keepOrder } from "../discord-layout";
import { privateMessage, privateReply, richMessage } from "../discord-ui";
import { componentEmoji, textEmoji } from "../emojis";
import type { Interaction, Message, MessageRows } from "../protocol";
import { suggestSweater } from "../team/coaching/ice-source";
import { refusalRows } from "../team/dm";
import { type ArenaWeek, pickState } from "./arena-week";
import {
  arenaOptions,
  goingGate,
  pickRefusal,
  type SessionOption,
  setPicks,
} from "./going";
import { PACKS } from "./packs/index";
import { arenaWeekOf } from "./posts";
import { arenaVenues, dayLabel } from "./render";
import { spSettings } from "./settings";
import { localDate } from "./time";
import { type PackId, type SessionKind, sessionKey } from "./types";

/** Discord's most options in one select. */
const MOST = 25;
const ID =
  /^sp:(going|going-day|going-pick|dropin|dropin-day|dropin-pick|dropin-goalie):(\d{4}-\d{2}-\d{2}):([a-z0-9-]+)(?::(\d{4}-\d{2}-\d{2}))?$/;

/** Every going control of either kind: the post's button, the day select and the session select. */
export const isGoingId = (customId: string) =>
  /^sp:(?:going|dropin)(?:-|:)/.test(customId);

const optionDate = (week: ArenaWeek, option: SessionOption) =>
  localDate(Number(option.key.split(":")[1]), week.pack.timeZone);

const optionsOf = (week: ArenaWeek, options: SessionOption[], date: string) =>
  options.filter((o) => optionDate(week, o) === date);

const select = (customId: string) =>
  new StringSelectMenuBuilder().setCustomId(customId);
const rowOf = (menu: StringSelectMenuBuilder) =>
  new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu).toJSON();

/** The id prefix of a kind's going controls. */
const PREFIX: Record<SessionKind, string> = {
  "stick-puck": "going",
  "drop-in": "dropin",
};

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
  kind: SessionKind = "stick-puck",
  member?: Pick<Interaction, "guild_id" | "member">,
): Message {
  const prefix = PREFIX[kind];
  const area = spSettings(core.storage.sql).area;
  const week = area ? arenaWeekOf(core, area, monday, rinkId, now, kind) : null;
  if (!week) return refusal(SCHEDULE_NOT_AVAILABLE, rinkId, kind, area);
  const options = arenaOptions(week, now).filter(
    (o) => o.roles.length || week.going.get(o.key)?.includes(userId),
  );
  if (!options.length) return refusal(notice ?? FULL, rinkId, kind, area);
  const mine = new Set(
    options
      .filter((o) => week.going.get(o.key)?.includes(userId))
      .map((o) => o.key),
  );
  const goalies = new Set(
    options
      .filter((o) => week.goalies.get(o.key)?.includes(userId))
      .map((o) => o.key),
  );
  const rows: MessageRows = [];
  const byDay = !!options.length && options.length > MOST;
  const days = [...new Set(options.map((o) => optionDate(week, o)))];
  const chosen = byDay && date && days.includes(date) ? date : undefined;
  if (byDay) {
    const menu = select(`sp:${prefix}-day:${monday}:${rinkId}`)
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
  const shown = chosen ? optionsOf(week, options, chosen) : options;
  if (!byDay || chosen) {
    const suffix = `${monday}:${rinkId}${chosen ? `:${chosen}` : ""}`;
    const sessionSelect = (
      action: string,
      placeholder: string,
      picked: (key: string) => boolean,
    ) => {
      const offered = shown.filter(
        (o) =>
          !pickRefusal(
            week,
            o,
            userId,
            action === "goalie" ? "goalie" : "skater",
          ),
      );
      if (!offered.length) return;
      rows.push(
        rowOf(
          select(`sp:${prefix}-${action}:${suffix}`)
            .setPlaceholder(placeholder)
            .setMinValues(0)
            .setMaxValues(offered.length)
            .addOptions(
              offered.map((o) => ({
                label: o.label,
                value: o.key,
                ...(o.description && { description: o.description }),
                default: picked(o.key),
              })),
            ),
        ),
      );
    };
    if (kind === "drop-in") {
      sessionSelect("pick", SKATER, (k) => mine.has(k) && !goalies.has(k));
      sessionSelect("goalie", GOALIE, (k) => goalies.has(k));
    } else sessionSelect("pick", CHOOSE_SESSIONS, (k) => mine.has(k));
  }
  const arena = escapeMarkdown(
    arenaVenues(
      week,
      shown.map((o) => o.surface),
    ).name,
  );
  const name = kind === "drop-in" ? `${KIND_NAMES[kind]} · ${arena}` : arena;
  if (notice)
    return unprivate(
      privateReply(notice, keepOrder(rows), PICKS_UNCHANGED).data,
    );
  const line = mine.size
    ? `${textEmoji("answer_in")} ${goingTo(mine.size)}`.trim()
    : NOT_GOING;
  const lines = [line];
  if (
    mine.size > goalies.size &&
    suggestSweater(core, member?.guild_id, userId, member?.member?.roles)
  )
    lines.push(ICE_JERSEY);
  const message = richMessage(name, lines, keepOrder(rows));
  return kind === "drop-in" ? labelRoleSelects(message) : message;
}

const ROLE_LABELS: Record<string, string> = {
  pick: SKATER,
  goalie: GOALIE,
};

/** A select shows its placeholder only while nothing is chosen, so a text display above each role select names it. */
function labelRoleSelects(message: Message): Message {
  const container = message.components?.[0] as
    | { components: { type: number; components?: { custom_id?: string }[] }[] }
    | undefined;
  if (!container) return message;
  container.components = container.components.flatMap((part) => {
    const id = part.components?.[0]?.custom_id ?? "";
    const label = ROLE_LABELS[/^sp:dropin-(pick|goalie):/.exec(id)?.[1] ?? ""];
    return label ? [{ type: 10, content: `**${label}**` }, part] : [part];
  }) as typeof container.components;
  return message;
}

/** A private reply's message without the private flag, for a reply that updates a message in place. */
const unprivate = (message: Message): Message => ({
  ...message,
  flags: (message.flags ?? 0) & ~64,
});

/** The refusal card, with the arena's site as its control when the arena is known; the profile otherwise. */
function refusal(
  title: string,
  rinkId?: string,
  kind: SessionKind = "stick-puck",
  area: PackId | null = null,
): Message {
  const rink = (area ? PACKS[area] : undefined)?.rinks.find(
    (r) => r.id === rinkId,
  );
  const url = kind === "drop-in" ? (rink?.dropInUrl ?? rink?.url) : rink?.url;
  const rows: MessageRows = url
    ? [
        {
          type: 1,
          components: [{ type: 2, style: 5, label: ARENA_SITE, url }],
        },
      ]
    : refusalRows(false);
  return unprivate(privateReply(title, rows).data);
}

/** A refusal answered where it was asked: in place inside the private picker, else as a new private message, so a control on the arena's own message never overwrites it. */
export function refuse(
  i: Interaction,
  title: string,
  rinkId?: string,
  kind: SessionKind = "stick-puck",
  area: PackId | null = null,
) {
  const message = refusal(title, rinkId, kind, area);
  return ((i.message?.flags ?? 0) & 64) === 64
    ? { type: 7, data: message }
    : privateMessage(message);
}

/** Answers a going control: the button opens the picker, the selects update it in place. */
export function routeGoing(core: Core, i: Interaction, userId: string): object {
  const custom = i.data?.custom_id ?? "";
  const match = ID.exec(custom);
  const now = Date.now();
  const [, action, monday = "", rinkId = "", date] = match ?? [];
  const kind: SessionKind = action?.startsWith("dropin")
    ? "drop-in"
    : "stick-puck";
  const opens = action === "going" || action === "dropin";
  const area = spSettings(core.storage.sql).area;
  if (!match) return refuse(i, GOING_EXPIRED, undefined, kind, area);
  const gate = goingGate(core, monday, rinkId, kind, now);
  if ("refusal" in gate)
    return refuse(i, gate.refusal, gate.rinkId, kind, area);
  const { week, options } = gate;
  const open = (day?: string, notice?: string) =>
    goingMessage(core, monday, rinkId, userId, now, day, notice, kind, i);
  if (opens) return privateMessage(open());
  const values = i.data?.values ?? [];
  if (action === "going-day" || action === "dropin-day")
    return { type: 7, data: open(values[0]) };
  // The sessions on offer come from the id and the stored schedule, never from the payload.
  return runMutation(core.storage, "mutations", `sp-int:${i.id}`, () => {
    const offered = (date ? optionsOf(week, options, date) : options).map(
      (o) => o.key,
    );
    if (!values.every((key) => offered.includes(key))) {
      const started = values.some((key) =>
        week.sessions.some(
          (s) => sessionKey(s) === key && pickState(s, now) === "started",
        ),
      );
      return {
        type: 7,
        data: open(date, started ? GOING_STARTED : GOING_GONE),
      };
    }
    for (const option of options) {
      if (!values.includes(option.key)) continue;
      const refusal = pickRefusal(
        week,
        option,
        userId,
        action === "dropin-goalie" ? "goalie" : "skater",
      );
      if (refusal) return { type: 7, data: open(date, refusal) };
    }
    if (kind === "drop-in") {
      // Each select sets its own role; the other role's picks stay as stored. A session chosen here moves out of the other role.
      const inGoal = (key: string) =>
        week.goalies.get(key)?.includes(userId) ?? false;
      const there = offered.filter((key) =>
        week.going.get(key)?.includes(userId),
      );
      const goalie = action === "dropin-goalie";
      const kept = there.filter(
        (key) => inGoal(key) !== goalie && !values.includes(key),
      );
      const skaters = goalie ? kept : values;
      const goalies = goalie ? values : kept;
      setPicks(
        core,
        monday,
        rinkId,
        userId,
        offered,
        [...skaters, ...goalies],
        now,
        kind,
        goalies,
      );
      return { type: 7, data: open(date) };
    }
    setPicks(core, monday, rinkId, userId, offered, values, now, kind);
    return { type: 7, data: open(date) };
  });
}
