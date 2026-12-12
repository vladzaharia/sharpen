import {
  ARENA_SITE,
  CONTINUED,
  FULL,
  GOALIES_FULL,
  GOING,
  goalieList,
  goalieSpotsLeft,
  IM_GOING,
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
import { escapeMarkdown, linkedMessage } from "../discord-layout";
import { textEmoji } from "../emojis";
import type { Message } from "../protocol";
import { groupWords } from "./packs/index";
import { addDays, dayStart, localDate } from "./time";
import {
  type Pack,
  type Rink,
  type RinkStatus,
  type Session,
  type SessionKind,
  sessionKey,
} from "./types";

export type ArenaWeek = {
  pack: Pack;
  rink: Rink;
  kind: SessionKind; // sessions are already this kind and its posted groups
  titled: boolean; // the heading carries the kind
  monday: string;
  today: string;
  now: number; // epoch ms; a session that has started shows no spots
  sessions: Session[];
  status: RinkStatus;
  going: Map<string, string[]>; // sessionKey → user ids in joined order
  goalies: Map<string, string[]>; // sessionKey → the subset of going who are in goal (drop-in)
};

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
  if (spots && !spots.left && !goalies?.left) return FULL;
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
export const arenaHeading = (week: ArenaWeek) =>
  week.titled ? `${KIND_NAMES[week.kind]} · ${week.rink.name}` : week.rink.name;

/** "17 left", "1 left" or "Full"; null without spots. The one place these words are built. */
export const spotsLabel = (session: Pick<Session, "spots">): string | null =>
  session.spots
    ? session.spots.left === 0
      ? FULL
      : spotsLeftShort(session.spots.left)
    : null;

/** Whether the arena's rink loaded and is current. */
export const loaded = (week: ArenaWeek) =>
  week.status.fetchedAt !== null && !week.status.stale;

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

/** What the source lists of the arena's week, for the Discord message and the web read alike: all of it, none of it yet, or the days through `through`. */
export type Horizon =
  | { state: "listed" }
  | { state: "not-listed" }
  | { state: "partial"; through: string };
export function horizonOf(
  status: Pick<RinkStatus, "listedTo">,
  monday: string,
  today: string,
): Horizon {
  const first = [today, monday].sort().at(-1) ?? monday;
  const { listedTo } = status;
  if (listedTo === undefined || listedTo >= addDays(monday, 6))
    return { state: "listed" };
  // In the week under way a horizon before today is only old: a source that lists days from today moved it on at its last refresh. A failed or stale source reads Schedule not available before this is asked; a healthy one shows its stored sessions.
  if (today >= monday && listedTo < today) return { state: "listed" };
  return listedTo < first
    ? { state: "not-listed" }
    : { state: "partial", through: listedTo };
}

/** The feed retains cached rows past a shortened listing. Only offer sessions within the listing. */
export function listedSessions(
  week: ArenaWeek,
  horizon = horizonOf(week.status, week.monday, week.today),
): Session[] {
  if (horizon.state === "not-listed") return [];
  const end =
    horizon.state === "partial"
      ? dayStart(addDays(horizon.through, 1), week.pack.timeZone)
      : Infinity;
  return week.sessions.filter(
    (session) => session.rinkId === week.rink.id && session.startsAt < end,
  );
}

export const BUDGET = { text: 3900, components: 40 } as const;
type DayBlock = { date: string; key: string; text: string };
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
        a.startsAt - b.startsAt ||
        a.endsAt - b.endsAt ||
        (a.surface ?? "").localeCompare(b.surface ?? "") ||
        (a.name ?? "").localeCompare(b.name ?? ""),
    );
    const surfaces = new Set(sessions.map((s) => s.surface ?? ""));
    const blocks: DayBlock[] = [];
    const heading = `**${dayLabel(date)}**`;
    let block = { date, key: date, text: heading };
    for (const session of sessions) {
      const lines: string[] = [];
      const surface =
        surfaces.size > 1 && session.surface
          ? ` · ${escapeMarkdown(session.surface)}`
          : "";
      const started = session.startsAt * 1000 <= week.now;
      const time = `<t:${session.startsAt}:t> to <t:${session.endsAt}:t>${surface}`;
      const group = session.group
        ? (groupWords(week.pack, week.kind, session.group) ?? null)
        : null;
      if (week.kind === "drop-in") {
        const title = session.name ?? group;
        lines.push(title ? `${time} · ${escapeMarkdown(title)}` : time);
        const spots = started ? null : dropInSpotsLabel(session);
        if (spots) lines.push(`-# ${spots}`);
      } else {
        const spots = started ? null : spotsLabel(session);
        const tail =
          spots === FULL ? ` · **${FULL}**` : spots ? ` · ${spots}` : "";
        lines.push(`${time}${group ? ` · ${group}` : ""}${tail}`);
      }
      const users = week.going.get(sessionKey(session)) ?? [];
      const goalies = week.goalies.get(sessionKey(session)) ?? [];
      if (users.length) lines.push(goingLine(users, goalies));
      const entry = lines.join("\n");
      if (
        block.text !== heading &&
        block.text.length + 1 + entry.length > maxText
      ) {
        blocks.push(block);
        block = { date, key: `${date}/${blocks.length + 1}`, text: heading };
      }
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
  const name = escapeMarkdown(arenaHeading(week));
  const link = {
    label: ARENA_SITE,
    url:
      week.kind === "drop-in"
        ? (week.rink.dropInUrl ?? week.rink.url)
        : week.rink.url,
  };
  const lowest = part === 1;
  if (!loaded(week))
    return lowest
      ? linkedMessage(name, link, [SCHEDULE_NOT_AVAILABLE], [], AMBER)
      : null;
  const horizon = horizonOf(week.status, week.monday, week.today);
  if (horizon.state === "not-listed")
    return lowest
      ? linkedMessage(name, link, [NOT_LISTED_YET], [], GREY)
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
          [],
          GREY,
        )
      : null;
  const shown = blocks.filter((b) => days.includes(b.key));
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
      ? []
      : [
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
