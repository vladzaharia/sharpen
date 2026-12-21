import { ButtonBuilder } from "@discordjs/builders";
import {
  ARENA_SITE,
  CONTINUED,
  FULL,
  GOALIES_FULL,
  GOING,
  goalieList,
  goalieSpotsLeft,
  IM_GOING,
  iceRoomHeading,
  iceVariant,
  KIND_NAMES,
  listedThrough,
  NOT_LISTED_YET,
  noDropIn,
  noStickAndPuck,
  SCHEDULE_NOT_AVAILABLE,
  SKATERS_FULL,
  skaterSpotsLeft,
  spotsLeftShort,
} from "../copy";
import {
  gameSheet,
  publicRinkPath,
  type RinkGuide,
  scheduleRinkGuide,
} from "../core/rink-guides";
import { escapeMarkdown, linkedMessage, webUrl } from "../discord-layout";
import { textEmoji } from "../emojis";
import type { Message } from "../protocol";
import {
  type ArenaWeek,
  compareSessions,
  horizonOf,
  listedSessions,
  loaded,
} from "./arena-week";
import { iceAudience, postedGear } from "./labels";
import { addDays, localDate } from "./time";
import { type Session, type SessionKind, sessionKey } from "./types";

const GREEN = 0x28a07c;
const GREY = 0x747f8d;
const AMBER = 0xdb8e3c;
const SHOWN = 3;
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const parts = (date: string) => {
  const [, y = "", m = "", d = ""] = /^(\d+)-(\d+)-(\d+)$/.exec(date) ?? [];
  return { y: Number(y), m: Number(m), d: Number(d) };
};
/** "Dec 14 to 20", "Dec 28 to Jan 3"; from (default: monday) starts it later, "Dec 20" on the last day; to (default: the week's end) ends it sooner. */
export function weekRange(
  monday: string,
  from = monday,
  to = addDays(monday, 6),
): string {
  const weekEnd = addDays(monday, 6);
  const end = [to, weekEnd].sort()[0] ?? weekEnd;
  const start = from > monday && from <= end ? from : monday;
  const first = parts(start);
  const last = parts(end);
  const head = `${MONTHS[first.m - 1]} ${first.d}`;
  if (start === end) return head;
  return last.m === first.m
    ? `${head} to ${last.d}`
    : `${head} to ${MONTHS[last.m - 1]} ${last.d}`;
}
/** "Mon, Dec 14". */
export function dayLabel(date: string): string {
  const { y, m, d } = parts(date);
  const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return `${WEEKDAYS[weekday]}, ${MONTHS[m - 1]} ${d}`;
}
export const goingButtonId = (
  monday: string,
  rinkId: string,
  kind: SessionKind = "stick-puck",
) =>
  kind === "drop-in"
    ? `sp:dropin:${monday}:${rinkId}`
    : `sp:going:${monday}:${rinkId}`;

/** "12 skater spots left · 1 goalie spot left"; null when the drop-in lists neither. */
export function dropInSpotsLabel(
  session: Pick<Session, "spots" | "goalies">,
): string | null {
  const { spots, goalies } = session;
  if (spots?.left === 0 && goalies?.left === 0) return FULL;
  const skaters = spots
    ? spots.left
      ? skaterSpotsLeft(spots.left)
      : SKATERS_FULL
    : null;
  const goalie = goalies
    ? goalies.left
      ? goalieSpotsLeft(goalies.left)
      : GOALIES_FULL
    : null;
  if (!spots && !goalies) return null;
  return [skaters, goalie].filter(Boolean).join(" · ");
}

/** The arena name, with the kind in front when the server gets both kinds in one channel. */
export const arenaHeading = (week: ArenaWeek, name = week.rink.name) =>
  week.titled ? `${KIND_NAMES[week.kind]} · ${name}` : name;

/** A post covers only one kind. Another session can start on a different
 * sheet at the same time even when this post shows only one sheet. */
export const showSurface = (rinkId: string, count: number) =>
  count > 1 ||
  rinkId === "everett" ||
  (scheduleRinkGuide(rinkId)?.sheets.length ?? 0) > 1;

export const roomLabel = ({ lockerRooms }: Session) =>
  lockerRooms ? `${iceRoomHeading(lockerRooms)} ${lockerRooms}` : null;

/** Resolve only the sessions on this part of the post or page of the picker.
 * Several sheets at one entrance share a guide, with no sheet preselected. */
export function arenaVenues(week: ArenaWeek, surfaces: (string | undefined)[]) {
  const guides = new Map<RinkGuide, number | undefined>();
  for (const surface of new Set(surfaces.length ? surfaces : [undefined])) {
    const guide = scheduleRinkGuide(week.rink.id, surface);
    if (!guide) continue;
    const sheet = gameSheet(guide, week.rink.name, surface);
    guides.set(
      guide,
      guides.has(guide) && guides.get(guide) !== sheet ? undefined : sheet,
    );
  }
  const name =
    week.rink.id === "everett" && guides.size > 1
      ? "Everett"
      : (guides.keys().next().value?.name ?? week.rink.name);
  return { name, guides };
}

/** "17 left", "1 left" or "Full"; null without spots. The one place these words are built. */
export const spotsLabel = (session: Pick<Session, "spots">): string | null =>
  session.spots
    ? session.spots.left === 0
      ? FULL
      : spotsLeftShort(session.spots.left)
    : null;

const mentionList = (users: string[]) => {
  const mentions = users.slice(0, SHOWN).map((id) => `<@${id}>`);
  const more = users.length > SHOWN ? ` +${users.length - SHOWN} more` : "";
  return `${mentions.join(" ")}${more}`;
};

/** Everyone going, skaters first, then goalies after the word. */
function goingLine(users: string[], goalies: string[] = []): string {
  const skaters = users.filter((id) => !goalies.includes(id));
  const label = [textEmoji("answer_in"), `${GOING} ${users.length}`]
    .filter(Boolean)
    .join(" ");
  const parts = [
    skaters.length ? mentionList(skaters) : "",
    goalies.length ? goalieList(mentionList(goalies), goalies.length) : "",
  ].filter(Boolean);
  return `-# ${label} · ${parts.join(" · ")}`;
}

export const BUDGET = { text: 3900, components: 40 } as const;
type DayBlock = {
  date: string;
  key: string;
  text: string;
  surfaces: Set<string | undefined>;
};
/** Keep a session together with its spots and names, repeating the date on a continuation. */
export function dayBlocks(week: ArenaWeek): DayBlock[] {
  if (!loaded(week)) return [];
  const first = [week.today, week.monday].sort().at(-1) ?? week.monday;
  const horizon = horizonOf(week.status, week.monday, week.today);
  const last = addDays(week.monday, 6);
  const byDay = new Map<string, Session[]>();
  for (const session of listedSessions(week, horizon)) {
    const date = localDate(session.startsAt, week.pack.timeZone);
    if (date < first || date > last) continue;
    byDay.set(date, [...(byDay.get(date) ?? []), session]);
  }
  const header = `### ${escapeMarkdown(arenaHeading(week))} · ${CONTINUED}`;
  const footer =
    horizon.state === "partial" ? listedThrough(dayLabel(horizon.through)) : "";
  const maxText = BUDGET.text - header.length - footer.length;
  return [...byDay.keys()].sort().flatMap((date) => {
    const sessions = (byDay.get(date) ?? []).toSorted(
      (a, b) =>
        compareSessions(a, b) || (a.name ?? "").localeCompare(b.name ?? ""),
    );
    const surfaces = new Set(sessions.map((s) => s.surface ?? ""));
    const blocks: DayBlock[] = [];
    const heading = `**${dayLabel(date)}**`;
    const start = (key: string): DayBlock => ({
      date,
      key,
      text: heading,
      surfaces: new Set(),
    });
    let block = start(date);
    for (const session of sessions) {
      const lines: string[] = [];
      const surface =
        showSurface(week.rink.id, surfaces.size) && session.surface
          ? ` · ${escapeMarkdown(session.surface)}`
          : "";
      const started = session.startsAt * 1000 <= week.now;
      const room = roomLabel(session);
      const time = `<t:${session.startsAt}:t> to <t:${session.endsAt}:t>${surface}${room ? ` · ${room}` : ""}`;
      const group = iceAudience(week.pack, session);
      if (week.kind === "drop-in") {
        const title = iceVariant(session.name, group);
        lines.push(title ? `${time} · ${escapeMarkdown(title)}` : time);
        const spots = started ? null : dropInSpotsLabel(session);
        if (spots) lines.push(`-# ${spots}`);
      } else {
        const spots = started ? null : spotsLabel(session);
        const tail =
          spots === FULL ? ` · **${FULL}**` : spots ? ` · ${spots}` : "";
        lines.push(`${time}${group ? ` · ${group}` : ""}${tail}`);
      }
      const gear = postedGear(session.posting);
      if (gear) lines.push(`-# ${gear}`);
      const users = week.going.get(sessionKey(session)) ?? [];
      const goalies = week.goalies.get(sessionKey(session)) ?? [];
      if (users.length) lines.push(goingLine(users, goalies));
      const entry = lines.join("\n");
      if (
        block.text !== heading &&
        block.text.length + 1 + entry.length > maxText
      ) {
        blocks.push(block);
        block = start(`${date}/${blocks.length + 1}`);
      }
      block.surfaces.add(session.surface);
      block.text += `\n${entry}`;
    }
    blocks.push(block);
    return blocks;
  });
}

/** part: 1-based; days: the dates this part shows (all of dayBlocks when parts = 1). Null when this part has
 *  nothing of its own to show: the post system retires it. */
export function arenaMessage(
  week: ArenaWeek,
  part: number,
  _total: number,
  days: string[],
  blocks = dayBlocks(week),
): Message | null {
  const shown = blocks.filter((b) => days.includes(b.key));
  const venues = arenaVenues(
    week,
    shown.flatMap((b) => [...b.surfaces]),
  );
  const name = escapeMarkdown(arenaHeading(week, venues.name));
  const link = {
    label: ARENA_SITE,
    url:
      week.kind === "drop-in"
        ? (week.rink.dropInUrl ?? week.rink.url)
        : week.rink.url,
  };
  const lowest = part === 1;
  // Arena schedules are public. A guide here never names a game or server.
  const rows = venues.guides.size
    ? [
        {
          type: 1 as const,
          components: [...venues.guides].map(([guide, sheet]) =>
            new ButtonBuilder()
              .setStyle(5)
              .setLabel(
                venues.guides.size > 1
                  ? `${guide.sheets[0]} guide`
                  : "Rink guide",
              )
              .setURL(webUrl(publicRinkPath(guide.id, sheet), ""))
              .toJSON(),
          ),
        },
      ]
    : [];
  if (!loaded(week))
    return lowest
      ? linkedMessage(name, link, [SCHEDULE_NOT_AVAILABLE], rows, AMBER)
      : null;
  const horizon = horizonOf(week.status, week.monday, week.today);
  if (horizon.state === "not-listed")
    return lowest
      ? linkedMessage(name, link, [NOT_LISTED_YET], rows, GREY)
      : null;
  if (!blocks.length)
    return lowest
      ? linkedMessage(
          name,
          link,
          [
            (week.kind === "drop-in" ? noDropIn : noStickAndPuck)(
              weekRange(
                week.monday,
                week.today,
                horizon.state === "partial" ? horizon.through : undefined,
              ),
            ),
          ],
          rows,
          GREY,
        )
      : null;
  const first = shown[0];
  const last = shown.at(-1);
  if (!first || !last) return null;
  const earlier = blocks[0] !== first;
  const later = blocks.at(-1) !== last;
  return linkedMessage(
    earlier ? `${name} · ${CONTINUED}` : name,
    link,
    [
      ...shown.map((b) => b.text),
      ...(!later && horizon.state === "partial"
        ? [listedThrough(dayLabel(horizon.through))]
        : []),
    ],
    later
      ? rows
      : [
          ...rows,
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 3,
                label: IM_GOING,
                custom_id: goingButtonId(week.monday, week.rink.id, week.kind),
              },
            ],
          },
        ],
    GREEN,
  );
}
