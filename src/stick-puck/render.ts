import { Temporal } from "@js-temporal/polyfill";
import {
  FULL,
  GOALIE_NEEDED,
  GOALIES_FULL,
  goalieSpotsLeft,
  iceRoomHeading,
  SKATERS_FULL,
  skaterSpotsLeft,
  spotsLeftShort,
} from "../copy";
import {
  dateLabel,
  dateRange,
  dayOfDate,
  length,
  today,
} from "../core/game-clock";
import {
  gameSheet,
  type RinkGuide,
  scheduleRinkGuide,
} from "../core/rink-guides";
import {
  type Buttons,
  cardsOf,
  cut,
  list,
  name as named,
  press,
  sentence,
} from "../discord/parts";
import { escapeMarkdown as plain } from "../discord-layout";
import type { DayPart, PictureSpec } from "../pictures/spec";
import type { Message } from "../protocol";
import { type ArenaWeek, horizonOf, loaded } from "./arena-week";
import { NAME_MAX } from "./groups";
import { addDays } from "./time";
import {
  called,
  club,
  dayNumber,
  few,
  type IceTime,
  kindName,
  noGoalie,
  type Skating,
  shut,
  tied,
  timesOf,
  upper,
  weekday,
  wentTimes,
  whenOf,
  whoWent,
} from "./times";
import type { Session, SessionKind } from "./types";

/** "Dec 14 to 20", "Dec 28 to Jan 3", the year once at the end when it is not
 * this year; from (default: monday) starts it later, "Dec 20" on the last day;
 * to (default: the week's end) ends it sooner. */
export function weekRange(
  monday: string,
  today: string | Temporal.PlainDate,
  from = monday,
  to = addDays(monday, 6),
): string {
  const weekEnd = addDays(monday, 6);
  const end = [to, weekEnd].sort()[0] ?? weekEnd;
  const start = from > monday && from <= end ? from : monday;
  if (start === end || start.slice(0, 7) !== end.slice(0, 7))
    return dateRange(start, end, today);
  const year = Temporal.PlainDate.from(today).year;
  const theirs = Number(end.slice(0, 4));
  return `${dateLabel(start, null)} to ${Number(end.slice(-2))}${theirs === year ? "" : `, ${theirs}`}`;
}
/** "Mon Dec 14". */
export const dayLabel = (date: string) => dayOfDate(date, today());
export const goingButtonId = (
  monday: string,
  rinkId: string,
  kind: SessionKind = "stick-puck",
) =>
  kind === "drop-in"
    ? `sp:dropin:${monday}:${rinkId}`
    : `sp:going:${monday}:${rinkId}`;

const short = (kind: SessionKind) => (kind === "drop-in" ? "di" : "sp");
/** The post's two presses, each for all its rinks. */
export const goingWeekId = (kind: SessionKind, monday: string) =>
  `sp:ice-going:${short(kind)}:${monday}`;
export const wentWeekId = (kind: SessionKind, monday: string) =>
  `sp:ice-went:${short(kind)}:${monday}`;

/** The list of the week's times that were. */
export const pastButtonId = ({
  monday,
  rink,
  kind,
}: Pick<ArenaWeek, "monday" | "rink" | "kind">) =>
  `sp:${kind === "drop-in" ? "dropin" : "going"}-past:${monday}:${rink.id}`;

/** "12 skater spots left, 1 goalie spot left"; null when the drop-in lists neither. */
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
  return [skaters, goalie].filter(Boolean).join(", ");
}

/** A post covers only one kind. Another session can start on a different
 * sheet at the same time even when this post shows only one sheet. */
export const showSurface = (rinkId: string, count: number) =>
  count > 1 ||
  rinkId === "everett" ||
  (scheduleRinkGuide(rinkId)?.sheets.length ?? 0) > 1;

export const roomLabel = ({ lockerRooms }: Session) =>
  lockerRooms ? `${iceRoomHeading(lockerRooms)} ${lockerRooms}` : null;

/** A message names the sheet when its times are on several, and always at
 * Everett, whose sheets have their own entrances. */
export const namesSheet = (
  { rink }: Pick<ArenaWeek, "rink">,
  times: readonly { session: Pick<Session, "surface"> }[],
) =>
  rink.id === "everett" ||
  new Set(times.map(({ session }) => session.surface)).size > 1;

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

/** The arena's own page for a kind of ice. */
export const siteOf = ({ rink, kind }: Pick<ArenaWeek, "rink" | "kind">) =>
  kind === "drop-in" ? (rink.dropInUrl ?? rink.url) : rink.url;
/** A press on one time: going, in goal or not going, and once it has begun went or was in goal. */
export const timeId = (
  action: "go" | "goal" | "off" | "went" | "wasgoal",
  week: Pick<ArenaWeek, "kind" | "monday" | "rink">,
  time: Pick<IceTime, "tag">,
) =>
  `sp:${action}:${week.kind === "drop-in" ? "di" : "sp"}:${week.monday}:${week.rink.id}:${time.tag}`;

/** The one value of all, or nothing when they differ. */
const same = <T>(values: readonly T[]) =>
  new Set(values).size === 1 ? values[0] : undefined;
/** The edge of a card, so that the two kinds are told apart in one channel. */
const EDGE = { "stick-puck": 0x1f5eff, "drop-in": 0x7fd6ff } as const;
/** Rinks with a card and a strip of their own. The rest share the last card: Discord takes 40 parts, 10 files and 4,000 characters. */
const CARDS = 10;
/** With more rinks open than that, so few have a card that the post stays short on a phone; each other has a line. */
const SHORT_CARDS = 4;
const TEXT = 3_800;
/** So many of a group are named, and so many times of a rink have a line with who goes. */
const NAMED = 8;

/** Before noon, before five, and from then on: the evening the clock's words call tonight. */
const partOf = ({ at, pm }: IceTime): DayPart =>
  pm ? (/^(12|[1-4]):/.test(at) ? "afternoon" : "evening") : "morning";
const PARTS = ["morning", "afternoon", "evening"] as const;

/** The week's days in a strip: struck out when over, the next with ice foremost, and the parts of the day that have ice. */
function drawn(week: ArenaWeek, ahead: IceTime[]): PictureSpec {
  const first = ahead[0]?.date;
  const days = Array.from({ length: 7 }, (_, at) => {
    const date = addDays(week.monday, at);
    const mine = ahead.filter((time) => time.date === date).map(partOf);
    return {
      day: weekday(date),
      date: dayNumber(date),
      ice: mine.length
        ? date === first
          ? "next"
          : "open"
        : date < week.today
          ? "over"
          : "none",
      parts: PARTS.filter((part) => mine.includes(part)),
    } as const;
  });
  const said = days
    .filter(({ parts }) => parts.length)
    .map(({ day, date, parts }) => `${day} ${date}, ${list([...parts])}`);
  return {
    face: "week",
    alt: `${kindName(week.kind)} at ${week.rink.name}. ${said.join(". ")}`,
    data: { kind: week.kind, days: days.map((day) => ({ ...day })) },
  };
}

/** What holds for some times only, behind their clocks: ", Novice", ", goalie spots only", ", full". */
const only = (time: IceTime, own: boolean) =>
  [
    own && plain(cut(skateName(time), NAME_MAX)),
    time.left === 0 && (time.goalies ? tied("goalie spots only") : "full"),
  ]
    .filter(Boolean)
    .map((one) => `, ${one}`)
    .join("");
/** "Novice Drop-in" is "Novice" among drop-ins. */
const skateName = ({ name = "", audience }: IceTime) =>
  name.replace(/\s*\bdrop[- ]?in\b\s*/i, " ").trim() || name || audience;

const grouped = <T>(all: readonly T[], by: (one: T) => string) => {
  const groups = new Map<string, T[]>();
  for (const one of all)
    groups.set(by(one), [...(groups.get(by(one)) ?? []), one]);
  return [...groups];
};
/** "6:15, 7:30 and 11:45 AM, 1:15 and 8:15 PM". */
const clocksOf = (times: readonly IceTime[]) =>
  grouped(times, ({ pm }) => (pm ? "PM" : "AM"))
    .map(([half, those]) => {
      const clocks = [...new Set(those.map(({ at }) => at))];
      const last = clocks.pop();
      return list([...clocks, tied(`${last} ${half}`)]);
    })
    .join(", ");

/** "Tue", "Tue and Thu", "Tue to Fri". */
function daysOf(week: ArenaWeek, days: readonly IceTime[]) {
  const names = days.map((time) => whenOf(time, week.today));
  const [first, last] = [days[0]?.date ?? "", days.at(-1)?.date];
  const run = days.length > 2 && addDays(first, days.length - 1) === last;
  return upper(run ? `${names[0]} to ${names.at(-1)}` : list(names));
}

/** Every time by its day: "Tue" and "6:15 and 7:30 AM, 8:15 PM"; days with the same times are one. Skates with names of their own stand apart: "12:00 PM, Novice. 8:15 PM, Open". */
function byDay(week: ArenaWeek, times: readonly IceTime[], own: boolean) {
  const days = grouped(times, ({ date }) => date).map(([, those]) => ({
    first: those[0] as IceTime,
    said: grouped(those, (time) => only(time, own))
      .map(([what, some]) => `${clocksOf(some)}${what}`)
      .join(". "),
  }));
  return grouped(days, ({ said }) => said).map(([said, those]) => ({
    at: those[0]?.first.session.startsAt ?? 0,
    when: daysOf(
      week,
      those.map(({ first }) => first),
    ),
    said,
  }));
}

/** One time as a line: when, what holds for it alone, and who of the club is on it. */
function timeRow(
  week: ArenaWeek,
  time: IceTime,
  skating: Skating,
  own: boolean,
  most: number,
) {
  const names = (ids: string[]) => few(called(ids, skating, named), most);
  const said = [
    `**${tied(`${upper(whenOf(time, week.today))} ${time.clock}`)}**${only(time, own)}`,
    time.skate.length && `Going: ${names(time.skate)}`,
    time.inGoal.length && `In goal: ${names(time.inGoal)}`,
    noGoalie(time) && GOALIE_NEEDED,
  ].filter(Boolean);
  return said.join(". ");
}

/** What is ahead at a rink. A full time stays only for those of the club who are on it. */
const aheadOf = (times: IceTime[]) =>
  times.filter(
    (time) => !time.started && (!shut(time) || club(time).length > 0),
  );

/** The words of one rink's card. */
function rinkWords(
  week: ArenaWeek,
  live: IceTime[],
  skating: Skating,
  most: number,
) {
  // An arena with one sheet names none.
  const sheet = showSurface(week.rink.id, 1)
    ? same(live.map(({ session }) => session.surface))
    : undefined;
  const minutes = same(live.map((time) => time.minutes));
  // Several skates of a day carry their own names, each with its time.
  const own = new Set(live.map(skateName)).size > 1;
  const about = [
    sheet && tied(plain(cut(sheet, 40))),
    !own && live[0]?.name && plain(cut(live[0].name, 60)),
    same(live.map(({ audience }) => audience)),
    minutes !== undefined &&
      tied(`${length(minutes)}${live.length > 1 ? " each" : ""}`),
  ].filter(Boolean);
  // Each time stands once: with who goes on a line of its own, all others by their day.
  const rows = live.filter((time) => club(time).length).slice(0, most);
  const rest = live.filter((time) => !rows.includes(time));
  const lines = [
    ...rows.map((time) => ({
      at: time.session.startsAt,
      line: timeRow(week, time, skating, own, most),
    })),
    ...byDay(week, rest, own).map(({ at, when, said }) => ({
      at,
      line: `**${when}** ${said}`,
    })),
  ].toSorted((a, b) => a.at - b.at);
  const horizon = horizonOf(week.status, week.monday, week.today);
  return [
    rinkName(week),
    about.length && `-# ${about.join(". ")}`,
    ...lines.map(({ line }) => line),
    horizon.state === "partial" &&
      `-# Listed through ${dayLabel(horizon.through)}`,
  ]
    .filter(Boolean)
    .join("\n");
}
/** The rink's name, which leads to its own page. */
const rinkName = (week: ArenaWeek) =>
  `**[${plain(week.rink.name)}](${siteOf(week)})**`;

/** "**Hillcrest Arena**: Sat 10:30 AM. Sun 4:15 and 5:30 PM"; with more rinks than a message holds the days alone, "Sat and Sun". */
function rinkLine(week: ArenaWeek, live: IceTime[], clocks: boolean) {
  const names = new Set(live.map(skateName));
  const [name] = names.size === 1 && clocks ? names : [];
  const days = grouped(live, ({ date }) => date);
  const said = clocks
    ? byDay(week, live, names.size > 1)
        .map(({ when, said }) => `${when} ${said}`)
        .join(". ")
    : daysOf(
        week,
        days.map(([, [first]]) => first as IceTime),
      );
  return `**${plain(week.rink.name)}**${name ? `, ${plain(cut(name, NAME_MAX))}` : ""}: ${said}`;
}

const OVER = "Over for this week";
const NOTHING = "Nothing this week";
const WENT_HERE = "Went this week";
/** Why a rink has no card. */
function quiet(week: ArenaWeek, times: IceTime[]) {
  if (!loaded(week)) return "Couldn’t be read";
  if (times.some(({ started }) => !started)) return FULL;
  const { listedTo } = week.status;
  const end = addDays(week.monday, 6);
  // Part of the week is listed and none of that is ahead: the rest may still come.
  if (week.today <= end && listedTo !== undefined && listedTo < end)
    return listedTo < week.monday
      ? "Not listed yet"
      : `Listed through ${dayLabel(listedTo)}`;
  return times.length ? OVER : NOTHING;
}

/** The word for how a post looks. A post that stands in a channel is drawn again when it changes. */
export const FORM = "days";

/** Every rink's week of one kind as one post: a card for each rink that still has ice, one line for the others, and the two presses. */
export function iceMessage(
  weeks: ArenaWeek[],
  skating: Skating = { people: new Map() },
): Message {
  const [first] = weeks as [ArenaWeek, ...ArenaWeek[]];
  const { kind, monday, today } = first;
  const name = kindName(kind);
  const all = weeks.map((week) => {
    const times = timesOf(week);
    return { week, times, live: loaded(week) ? aheadOf(times) : [] };
  });
  const open = all.filter(({ live }) => live.length);
  const went = all.some(({ week, times }) => wentTimes(week, times).length);
  const buttons = [
    open.length > 0 && press("going", goingWeekId(kind, monday)),
    went &&
      press("went", wentWeekId(kind, monday), {
        ...(open.length && { look: "plain" }),
      }),
  ].filter(Boolean) as unknown as Buttons;
  const shutAll = all.map(({ week, times }) => ({
    week,
    why: quiet(week, times),
  }));
  const were = whoWent(all.flatMap(({ times }) => times));
  const wentLine = (most: number) =>
    were.length > 0 &&
    `-# ${WENT_HERE}: ${few(called(were, skating, named), most)}`;
  const under = (...lines: (string | false)[]) =>
    lines.filter(Boolean).join("\n") || undefined;
  if (!open.length) {
    const done = shutAll.every(({ why }) => why === OVER || why === NOTHING);
    const some = shutAll.some(({ why }) => why === OVER);
    const range = weekRange(monday, today);
    return sentence({
      say: !done
        ? `${name}, ${range}`
        : some
          ? `All ${name} times are done for the week`
          : `No ${name} for ${range}`,
      note: under(!done && quietLines(shutAll), wentLine(NAMED)),
      buttons: buttons.length
        ? buttons
        : ([press("site", siteOf(first))] as unknown as Buttons),
    });
  }
  // With more rinks than cards, those the club goes to and the soonest have one.
  const wanted = open.toSorted(
    (a, b) =>
      Number(b.live.some((time) => club(time).length > 0)) -
        Number(a.live.some((time) => club(time).length > 0)) ||
      (a.live[0]?.session.startsAt ?? 0) - (b.live[0]?.session.startsAt ?? 0),
  );
  const rest = quietLines(
    shutAll.filter(({ week }) => !open.some((one) => one.week === week)),
  );
  const many = open.length > CARDS;
  const draft = (count: number, most: number, clocks: boolean) => {
    const mine = new Set(
      wanted.slice(
        0,
        many || open.length <= count ? count : Math.max(0, count - 1),
      ),
    );
    return {
      cards: open
        .filter((one) => mine.has(one))
        .map(({ week, live }) => ({
          face: drawn(week, live),
          words: rinkWords(week, live, skating, most),
        })),
      others: open
        .filter((one) => !mine.has(one))
        .map(({ week, live }) => rinkLine(week, live, clocks))
        .join("\n"),
      after: under(rest, wentLine(most)),
    };
  };
  // Too long for Discord: first fewer names, then fewer cards, then the other rinks' days without their times, and last fewer cards again.
  const drafts: (readonly [number, number, boolean])[] = [
    ...(many ? [SHORT_CARDS, 3] : [CARDS, 6, 3]).flatMap((count) =>
      [NAMED, 3, 1].map((most) => [count, most, true] as const),
    ),
    ...[3, 2, 1].map((count) => [count, 1, false] as const),
  ];
  const fits = ({ cards, others, after }: ReturnType<typeof draft>) =>
    [...cards.map(({ words }) => words), others, after].join("\n").length <=
    TEXT;
  const fit = drafts.find((one) => fits(draft(...one)));
  const { cards, others, after } = draft(...(fit ?? [0, 1, false]));
  return cardsOf({
    say: `${name}, ${weekRange(monday, today)}`,
    edge: EDGE[kind],
    cards: [...cards, ...(others ? [{ words: others }] : [])],
    after,
    buttons,
  });
}

/** "Over for this week: Kraken Community Iceplex and Lynnwood Ice Center", a line for each reason. */
const quietLines = (weeks: { week: ArenaWeek; why: string }[]) =>
  [...new Set(weeks.map(({ why }) => why))]
    .map((why) => {
      const those = weeks.filter((one) => one.why === why);
      return `-# ${why}: ${list(those.map(({ week }) => plain(week.rink.name)))}`;
    })
    .join("\n");
