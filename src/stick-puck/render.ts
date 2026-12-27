import { Temporal } from "@js-temporal/polyfill";
import {
  FULL,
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
  type Button,
  type Buttons,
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
  justBegun,
  kindName,
  noGoalie,
  plural,
  type Skating,
  shut,
  tied,
  timesOf,
  upper,
  weekday,
  wentLine,
  whenAt,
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

/** "I went", for the latest time that began today. */
const wentButton = (week: ArenaWeek, times: IceTime[]): Button[] => {
  const last = justBegun(week, times);
  return last
    ? [
        press("went", timeId("went", week, last), {
          label: `I went ${whenOf(last, week.today)}`,
        }),
      ]
    : [];
};
/** What stands under words alone once times have begun: "I went", the list and the arena's page. */
const wentButtons = (week: ArenaWeek, times: IceTime[]) => {
  const went = wentButton(week, times);
  return [
    ...went,
    ...(times.some(({ started }) => started)
      ? [
          press(
            "another",
            goingButtonId(week.monday, week.rink.id, week.kind),
            // Nothing is ahead: the list only asks which one it was.
            went.length ? undefined : { label: "I went" },
          ),
        ]
      : []),
    press("site", siteOf(week)),
  ] as unknown as Buttons;
};
/** The one value of all, or nothing when they differ. */
const same = <T>(values: readonly T[]) =>
  new Set(values).size === 1 ? values[0] : undefined;
const FIRST = 60;
/** A group up to this size is named in full. */
const NAMED = 8;
const gearOf = ({ posting }: Session) =>
  [
    posting?.fullGear && "Full gear",
    posting?.bringPucks && "Bring your own pucks",
  ]
    .filter(Boolean)
    .join(". ");

/** More times than this, on more than one day, are a week to look at. */
const FEW = 3;
/** As many characters of times as a phone shows in two lines. */
const TIMES = 64;
/** The same beside a picture, where the lines are shorter. */
const BESIDE = 44;

/** The picture: the week's days in a strip, or with few times left the one day the first line names. */
function drawn(
  week: ArenaWeek,
  times: IceTime[],
  skating: Skating,
  on: IceTime,
): { face: PictureSpec; small: boolean } {
  const { name: rink } = week.rink;
  const live = times.filter((time) => !time.started);
  const ahead = live.filter((time) => !shut(time) || club(time).length);
  const small =
    ahead.length <= FEW || new Set(ahead.map(({ date }) => date)).size === 1;
  const ours = {
    us: skating.us ?? { name: rink, short: clubLetters(rink) },
    kind: week.kind,
  };
  const what = `${kindName(week.kind)} at ${rink}`;
  if (small) {
    const hole = noGoalie(on);
    const [day, date] = [weekday(on.date), dayNumber(on.date)];
    return {
      small,
      face: {
        face: "day",
        alt: `${what}, ${dayLabel(on.date)}${hole ? ", no goalie yet" : ""}`,
        data: {
          ...ours,
          day,
          date,
          ...(hole && { hole }),
        },
      },
    };
  }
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
    small,
    face: {
      face: "week",
      alt: `${what}, ${weekRange(week.monday, week.today)}. ${said.join(". ")}`,
      data: { ...ours, rink, days },
    },
  };
}

/** "Sat 12:30 PM, 7:00 PM. Sun 6:15 AM. 5 more times". */
function timesLine(week: ArenaWeek, times: readonly IceTime[], room: number) {
  let line = "";
  let shown = 0;
  let day = "";
  for (const time of times) {
    const clock = `${tied(time.clock)}${time.left === 0 ? tied(" (goalies)") : ""}`;
    const more =
      time.date === day
        ? `, ${clock}`
        : `${line && ". "}${upper(whenOf(time, week.today))} ${clock}`;
    // The last one is as short as "1 more time".
    if (line.length + more.length > room && shown + 1 < times.length) break;
    line += more;
    day = time.date;
    shown += 1;
  }
  const rest = times.length - shown;
  return [line, rest && tied(plural(rest, "more time"))]
    .filter(Boolean)
    .join(". ");
}

/** The time most of the club goes to, else the next one with a place to skate. */
const pressed = (live: IceTime[]) =>
  live
    .filter((time) => time.left !== 0)
    .toSorted((a, b) => club(b).length - club(a).length)[0];

function firstLine(
  week: ArenaWeek,
  live: IceTime[],
  skating: Skating,
): { say: string; note?: string; said?: IceTime; on?: IceTime } {
  const kind = kindName(week.kind);
  const { name: rink } = week.rink;
  // A long rink name goes under the line.
  const at = (long: string, short: string) =>
    long.length <= FIRST ? { say: long } : { say: short, note: rink };
  if (!live.length)
    return at(
      `${kind} at ${rink} is over for this week`,
      `${kind} is over for this week`,
    );
  const next = pressed(live);
  const best =
    next && club(next).length
      ? next
      : next
        ? undefined
        : live
            .filter((time) => club(time).length)
            .toSorted((a, b) => club(b).length - club(a).length)[0];
  if (best) {
    const going = club(best);
    const rest = `${going.length > 1 ? "skate" : "skates"} ${whenAt(best, week.today)}${noGoalie(best) ? ". Goalie?" : ""}`;
    const who = few(called(going, skating, named));
    const line = `${who} ${rest}`;
    return {
      say:
        line.length <= FIRST
          ? line
          : `${plural(going.length, "player")} ${rest}`,
      said: best,
      on: best,
    };
  }
  const open = next ?? live.find((time) => !shut(time));
  return open
    ? { say: `${kind} ${whenAt(open, week.today)}. Who's going?`, on: open }
    : at(`${kind} at ${rink} is full this week`, `${kind} is full this week`);
}

/** Who else of the club goes, and when: what the first line does not say yet. */
function also(
  week: ArenaWeek,
  live: IceTime[],
  skating: Skating,
  said: IceTime | undefined,
): { line?: string; told: IceTime[] } {
  const more = live.filter((time) => time !== said && club(time).length);
  const going = said ? club(said) : [];
  // The first line names two of a larger group; the rest stand here.
  const rest =
    going.length > 3 && going.length <= NAMED
      ? list(called(going, skating, named).slice(2))
      : "";
  if (!more.length && !rest) return { told: [] };
  const one = (time: IceTime) =>
    `${few(called(club(time), skating, named))} ${whenAt(time, week.today)}`;
  const mark = textEmoji("answer_in");
  const others = list(more.map(one));
  const line = `${mark} Also ${[rest, others].filter(Boolean).join(". ")}`;
  if (more.length < 3 && line.length < 140) return { line, told: more };
  return {
    told: [],
    ...(more.length && {
      line: `${mark} ${plural(new Set(more.flatMap(club)).size, "player")} at ${plural(more.length, "other time")}`,
    }),
  };
}

function buttonsOf(
  week: ArenaWeek,
  live: IceTime[],
  times: IceTime[],
): Buttons {
  const went = wentButton(week, times);
  const { today } = week;
  const open = live.filter((time) => !shut(time));
  const next = pressed(live);
  // With no skater's place left anywhere, the net is what is offered.
  const wants = open.find(noGoalie) ?? (next ? undefined : open[0]);
  const goal =
    wants &&
    press("goal", timeId("goal", week, wants), {
      label: `I'm in goal ${whenOf(wants, today)}`,
    });
  const site = press("site", siteOf(week));
  // Also with a name on a time: its owner comes off there. And who went to an earlier one says so there.
  const another =
    (open.length > 1 ||
      times.length > live.length ||
      live.some((time) => club(time).length) ||
      // One time with both places and no press for the net: the list has it.
      (!goal && open.some((time) => time.left !== 0 && !!time.goalies))) &&
    press("another", goingButtonId(week.monday, week.rink.id, week.kind));
  if (!next)
    return [goal, ...went, another, site].filter(Boolean) as unknown as Buttons;
  const when = whenOf(next, today);
  const alone = live.filter(({ date }) => date === next.date).length === 1;
  const going = press("going", timeId("go", week, next), {
    label: `I'm going ${/^[a-z]/.test(when) && alone ? when : `${when} ${next.clock}`}`,
  });
  const more: Button[] = [
    ...went,
    ...(goal ? [goal] : []),
    ...(another ? [another] : []),
    ...(goal ? [] : [site]),
  ];
  return [going, ...more] as unknown as Buttons;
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
      buttons: wentButtons(week, times),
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
  const { say, note, said, on } = firstLine(week, ended ? [] : live, skating);
  if (ended) return sentence({ say, note, buttons: [site] });
  const went = wentLine(week, times, skating);
  if (!live.length)
    return sentence({
      say,
      note: [note, went].filter(Boolean).join("\n") || undefined,
      buttons: wentButtons(week, times),
    });
  const buttons = buttonsOf(week, live, times);
  if (!on)
    return sentence({
      say,
      note: [note, went, through].filter(Boolean).join("\n"),
      buttons,
    });
  const next = pressed(live) ?? on;
  const sessions = live.map(({ session }) => session);
  // An arena with one sheet names none.
  const sheet = showSurface(week.rink.id, 1)
    ? same(sessions.map(({ surface }) => surface))
    : undefined;
  const minutes = same(live.map((time) => time.minutes));
  const gear = same(sessions.map(gearOf));
  // Whom the offered time is for, before anybody presses it.
  const theirs = [next.name && plain(cut(next.name, 60)), next.audience].filter(
    Boolean,
  );
  const what = [
    theirs.join(", "),
    [name, sheet && plain(cut(sheet, 40))].filter(Boolean).join(", "),
    minutes !== undefined &&
      `${length(minutes).replaceAll(" ", "\u00a0")}${live.length > 1 ? " each" : ""}`,
    gear,
  ].filter(Boolean);
  const about = `${textEmoji("rink")} ${what.join(". ")}`;
  const net =
    !!said?.inGoal.length &&
    `${textEmoji("pos_g")} ${few(called(said.inGoal, skating, named))} in goal`;
  const others = also(week, live, skating, said);
  const picture = drawn(week, times, skating, on);
  const then = [
    timesLine(
      week,
      live.filter(
        (time) => time !== on && !shut(time) && !others.told.includes(time),
      ),
      picture.small ? BESIDE : TIMES,
    ),
    through,
  ]
    .filter(Boolean)
    .join(". ");
  const when = then && `${textEmoji("clock")} ${then}`;
  return ticket({
    ...picture,
    say,
    facts: theirs.length
      ? [about, went, net, others.line, when]
      : justBegun(week, times)
        ? [went, net, others.line, when, about]
        : [net, others.line, went, when, about],
    buttons,
  });
}
