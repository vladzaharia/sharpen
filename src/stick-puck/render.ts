import { Temporal } from "@js-temporal/polyfill";
import {
  FULL,
  GOALIE_NEEDED,
  GOALIES_FULL,
  goalieSpotsLeft,
  I_WENT,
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
  card,
  cut,
  list,
  name as named,
  press,
  sentence,
  ticket,
} from "../discord/parts";
import { escapeMarkdown as plain } from "../discord-layout";
import { textEmoji } from "../emojis";
import { clubLetters } from "../pictures/club";
import type { PictureSpec } from "../pictures/spec";
import type { Message } from "../protocol";
import { type ArenaWeek, horizonOf, loaded } from "./arena-week";
import { addDays } from "./time";
import {
  called,
  club,
  dayNumber,
  few,
  type IceTime,
  kindName,
  noGoalie,
  plural,
  pressAt,
  type Skating,
  shut,
  tied,
  timesOf,
  upper,
  weekday,
  wentLine,
  wentTimes,
  whenOf,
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

/** The list of the week's times that were. */
export const pastButtonId = ({
  monday,
  rink,
  kind,
}: Pick<ArenaWeek, "monday" | "rink" | "kind">) =>
  `sp:${kind === "drop-in" ? "dropin" : "going"}-past:${monday}:${rink.id}`;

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
const FIRST = 60;
/** The edge of a card, so that the two kinds are told apart in one channel. */
const EDGE = { "stick-puck": 0x2f6bff, "drop-in": 0x7fd6ff } as const;
/** A group up to this size is named in full. */
const NAMED = 8;

/** More times than this, on more than one day, are a week to look at. */
const FEW = 3;
/** As many characters as a phone shows in one line, and the lines the times may take. */
const LINE = 36;
const LINES = 2;

/** The week's days in a strip. With few times left there is none: the words are the whole post. */
function drawn(
  week: ArenaWeek,
  times: IceTime[],
  skating: Skating,
): PictureSpec | undefined {
  const ahead = times.filter(
    (time) => !time.started && (!shut(time) || club(time).length),
  );
  if (ahead.length <= FEW || new Set(ahead.map(({ date }) => date)).size === 1)
    return;
  const { name: rink } = week.rink;
  const days = Array.from({ length: 7 }, (_, at) => {
    const date = addDays(week.monday, at);
    const all = times.filter((time) => time.date === date);
    const left = all.filter((time) => !time.started);
    const ice = left.some(noGoalie)
      ? "hole"
      : left.some((time) => club(time).length)
        ? "club"
        : left.some((time) => !shut(time))
          ? "open"
          : left.length
            ? "full"
            : date < week.today || all.length
              ? "over"
              : "none";
    return { day: weekday(date), date: dayNumber(date), ice } as const;
  });
  const said = (
    [
      ["Ice", "open"],
      ["The club goes", "club"],
      ["The club goes without a goalie", "hole"],
      ["Full", "full"],
    ] as const
  ).flatMap(([words, ice]) => {
    const those = days.filter((one) => one.ice === ice);
    return those.length
      ? [`${words} ${list(those.map(({ day, date }) => `${day} ${date}`))}`]
      : [];
  });
  return {
    face: "week",
    alt: `${kindName(week.kind)} at ${rink}, ${weekRange(week.monday, week.today)}. ${said.join(". ")}`,
    data: {
      us: skating.us ?? { name: rink, short: clubLetters(rink) },
      kind: week.kind,
      days,
    },
  };
}

/** The lines words take on a phone; what is tied stays together. */
const linesOf = (words: string) => {
  let lines = 1;
  let used = 0;
  for (const word of words.split(" ")) {
    const wide = used && used + 1 + word.length;
    if (wide > LINE) lines += 1;
    used = wide > LINE || !used ? word.length : wide;
  }
  return lines;
};
/** What is said of one time only, behind its clock: ", Novice", ", goalie spots only". It may
 * stand on the next line, so that the clock's sign is never left alone on its own. */
const only = (time: IceTime, own: boolean) =>
  [
    own && plain(cut(skateName(time), 24)),
    time.left === 0 && !!time.goalies && "goalie spots only",
  ]
    .filter((one): one is string => !!one)
    .map((one) => `, ${tied(one)}`)
    .join("");
/** "Novice Drop-in" is "Novice" among drop-ins. */
const skateName = ({ name = "", audience }: IceTime) =>
  name.replace(/\s*\bdrop[- ]?in\b\s*/i, " ").trim() || name || audience;

/** "Sat 12:30 PM, 7:00 PM. Sun 6:15 AM. 5 more times". */
function timesLine(
  week: ArenaWeek,
  times: readonly IceTime[],
  own: boolean,
  through: string | false,
) {
  const line = (shown: number) => {
    const words = times.slice(0, shown).map((time, at) => {
      const clock =
        time.date === times[at - 1]?.date
          ? `, ${tied(time.clock)}`
          : `${at ? ". " : ""}${tied(`${upper(whenOf(time, week.today))} ${time.clock}`)}`;
      return `${clock}${only(time, own)}`;
    });
    const rest = times.length - shown;
    return [words.join(""), rest && tied(plural(rest, "more time")), through]
      .filter(Boolean)
      .join(". ");
  };
  let shown = times.length;
  while (shown > 1 && linesOf(`00 ${line(shown)}`) > LINES) shown -= 1;
  return line(shown);
}

/** The time most of the club goes to, else the next one with a place to skate. */
const pressed = (live: IceTime[]) =>
  live
    .filter((time) => time.left !== 0)
    .toSorted((a, b) => club(b).length - club(a).length)[0];

/** One time as a line: when, what holds for it alone, and who of the club is on it. */
function timeRow(
  week: ArenaWeek,
  time: IceTime,
  skating: Skating,
  own: boolean,
) {
  const names = (ids: string[]) => few(called(ids, skating, named), NAMED);
  const said = [
    `**${tied(`${upper(whenOf(time, week.today))} ${time.clock}`)}**${only(time, own)}`,
    shut(time) && FULL,
    time.skate.length && `Going: ${names(time.skate)}`,
    time.inGoal.length && `In goal: ${names(time.inGoal)}`,
    noGoalie(time) && GOALIE_NEEDED,
  ].filter(Boolean);
  return `${textEmoji(club(time).length ? "answer_in" : "clock")} ${said.join(". ")}`;
}

/** The presses, the next time's first. On a phone they take two rows. */
function buttonsOf(
  week: ArenaWeek,
  live: IceTime[],
  times: IceTime[],
): Buttons {
  const { today } = week;
  const open = live.filter((time) => !shut(time));
  const ahead = open.length > 0 || live.some((time) => club(time).length);
  const next = pressed(live);
  /** "tonight" where that is the only time of the day. */
  const at = (time: IceTime) => {
    const when = whenOf(time, today);
    return /^[a-z]/.test(when) &&
      live.filter(({ date }) => date === time.date).length === 1
      ? when
      : pressAt(time, today);
  };
  const going =
    next &&
    press("going", timeId("go", week, next), {
      label: `I'm going ${at(next)}`,
    });
  // The net of the time that is offered. With no skater's place left anywhere, the net is what is offered; any other time's is in the list.
  const wants = next ? (noGoalie(next) ? next : undefined) : open[0];
  const goal =
    wants &&
    press("goal", timeId("goal", week, wants), {
      label: next ? "I'm in goal" : `I'm in goal ${at(wants)}`,
    });
  const another =
    ahead &&
    // Also with a name on a time: its owner comes off there.
    (open.length > 1 ||
      live.some((time) => club(time).length) ||
      // One time with both places and no press for the net: the list has it.
      (!goal && open.some((time) => time.left !== 0 && !!time.goalies))) &&
    press("another", goingButtonId(week.monday, week.rink.id, week.kind));
  // As long as a time that was can be marked, the post offers it: the one there is at once, several as a list.
  const past = wentTimes(week, times);
  const [only] = past;
  const went =
    only &&
    press(
      "went",
      past.length > 1 ? pastButtonId(week) : timeId("went", week, only),
      {
        label: past.length > 1 ? I_WENT : `${I_WENT} ${pressAt(only, today)}`,
        ...(ahead && { look: "plain" }),
      },
    );
  return [
    going,
    goal,
    another,
    went,
    // The list has it as well.
    !goal && !went && press("site", siteOf(week)),
  ].filter(Boolean) as unknown as Buttons;
}

/** One arena's week as its post: a small picture of its days, the next time, the others in words, and the press the first line asks for. */
export function arenaMessage(
  week: ArenaWeek,
  skating: Skating = { people: new Map() },
): Message {
  const kind = kindName(week.kind);
  const { name } = week.rink;
  const range = weekRange(week.monday, week.today);
  const site = press("site", siteOf(week));
  const times = timesOf(week);
  const live = times.filter((time) => !time.started);
  const horizon = horizonOf(week.status, week.monday, week.today);
  const through =
    horizon.state === "partial" &&
    `Listed through ${dayLabel(horizon.through)}`;
  const ended = week.today > addDays(week.monday, 6);
  const { listedTo } = week.status;
  // Part of the week is listed and none of that is ahead: the rest may still come.
  if (
    !ended &&
    loaded(week) &&
    !live.length &&
    listedTo !== undefined &&
    listedTo >= week.monday &&
    listedTo < addDays(week.monday, 6)
  ) {
    const day = dayLabel(listedTo);
    const long = `${kind} at ${name} is listed through ${day}`;
    return sentence({
      ...(long.length <= FIRST
        ? { say: long }
        : { say: `${kind} is listed through ${day}` }),
      note:
        [long.length > FIRST && name, wentLine(week, times, skating)]
          .filter(Boolean)
          .join("\n") || undefined,
      buttons: buttonsOf(week, [], times),
    });
  }
  if (!ended && (!loaded(week) || !times.length)) {
    const [long, short] = !loaded(week)
      ? [
          `${name}'s times can't be read right now`,
          "The times can't be read right now",
        ]
      : horizon.state === "not-listed"
        ? [
            `${name} has not listed ${kind} for ${range} yet`,
            `${kind} is not listed for ${range} yet`,
          ]
        : [`No ${kind} at ${name} for ${range}`, `No ${kind} for ${range}`];
    const fits = long.length <= FIRST;
    const say = fits ? long : short;
    return sentence({
      say,
      note: [!fits && name, through].filter(Boolean).join("\n"),
      buttons: [site],
    });
  }
  const long = `${kind} at ${name}`;
  const fits = long.length <= FIRST;
  if (ended || !live.length)
    return sentence({
      say: fits ? `${long}: over for this week` : `${kind}: over for this week`,
      note:
        [!fits && name, wentLine(week, times, skating)]
          .filter(Boolean)
          .join("\n") || undefined,
      buttons: buttonsOf(week, [], times),
    });
  // A full time stays only for those of the club who are on it.
  const ahead = live.filter((time) => !shut(time) || club(time).length);
  // An arena with one sheet names none.
  const sheet = showSurface(week.rink.id, 1)
    ? same(live.map(({ session }) => session.surface))
    : undefined;
  const minutes = same(live.map((time) => time.minutes));
  // Several skates of a day carry their own names, each with its time.
  const own = new Set(live.map(skateName)).size > 1;
  const about = [
    !fits && name,
    sheet && tied(plain(cut(sheet, 40))),
    !own && live[0]?.name && plain(cut(live[0].name, 60)),
    same(live.map(({ audience }) => audience)),
    minutes !== undefined &&
      tied(`${length(minutes)}${live.length > 1 ? " each" : ""}`),
  ].filter(Boolean);
  // A few times have a line each. Of more, those the club goes to have one, and the others stand together.
  const few = ahead.length <= FEW;
  const rows = few
    ? ahead
    : ahead.filter((time) => club(time).length).slice(0, FEW);
  const rest = ahead.filter((time) => !rows.includes(time));
  const then = timesLine(week, rest, own, through);
  const post = ticket({
    face: drawn(week, times, skating),
    say: fits ? long : kind,
    note: about.length ? `-# ${about.join(". ")}` : undefined,
    facts: [
      ...rows.map((time) => timeRow(week, time, skating, own)),
      !ahead.length && "Full this week",
      then && (rest.length ? `${textEmoji("clock")} ${then}` : then),
      wentLine(week, times, skating),
    ],
    buttons: buttonsOf(week, live, times),
  });
  return card(post, EDGE[week.kind]);
}
