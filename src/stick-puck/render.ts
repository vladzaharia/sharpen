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
import type { PictureSpec, WeekPicture } from "../pictures/spec";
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
  return last ? [press("went", timeId("went", week, last))] : [];
};
/** What stands under words alone once times have begun: "I went", the list and the arena's page. */
const wentButtons = (week: ArenaWeek, times: IceTime[]) =>
  [
    ...wentButton(week, times),
    ...(times.some(({ started }) => started)
      ? [press("another", goingButtonId(week.monday, week.rink.id, week.kind))]
      : []),
    press("site", siteOf(week)),
  ] as unknown as Buttons;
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

function drawn(
  week: ArenaWeek,
  times: IceTime[],
  skating: Skating,
  first: string,
  next: IceTime | undefined,
  word: string | undefined,
): PictureSpec {
  const live = times.filter((time) => !time.started);
  const open = live.filter((time) => !shut(time));
  const out = live.length > 0 && !open.length;
  const range = weekRange(week.monday, week.today);
  const days = Array.from({ length: 7 }, (_, at) => {
    const date = addDays(week.monday, at);
    const all = times.filter((time) => time.date === date);
    const left = all.filter((time) => !time.started);
    return {
      date,
      left,
      over: date < week.today || (all.length > 0 && !left.length),
    };
  });
  const dayOf = (time: IceTime) =>
    days.findIndex(({ date }) => date === time.date);
  const number = (id: string) => skating.people.get(id)?.number ?? "";
  const data: WeekPicture = {
    us: skating.us ?? {
      name: week.rink.name,
      short: clubLetters(week.rink.name),
    },
    kind: week.kind,
    rink: week.rink.name,
    days: days.map(({ date, left, over }) => ({
      day: weekday(date),
      date: dayNumber(date),
      ...(date === week.today && { today: true }),
      ...(over && { over }),
      times: over
        ? []
        : left.map((time) => ({
            at: time.at,
            pm: time.pm,
            ...(shut(time) && { full: true }),
            ...(time.left === 0 && !!time.goalies && { goalie: true }),
          })),
    })),
    meet: live
      .filter((time) => club(time).length > 1)
      .slice(0, 2)
      .map((time) => {
        const on = dayOf(time);
        return {
          on,
          time: days[on]?.left.indexOf(time) ?? 0,
          numbers: club(time).map(number),
          ...(noGoalie(time) && { hole: true }),
        };
      }),
    next: out
      ? { day: "All", date: "Full" }
      : next
        ? {
            day:
              next.date === week.today && !word
                ? upper(whenOf(next, week.today))
                : weekday(next.date),
            date: dayNumber(next.date),
          }
        : {
            day: range.split(" ")[0] ?? "",
            date: dayNumber(week.monday),
          },
    ...(next &&
      !word &&
      !out && { soon: `${weekday(next.date)} ${next.clock}` }),
    ...(word && { word }),
    ...(!loaded(week) && word === CHECK && { unread: true }),
    ...(next && open.length && { wait: dayOf(next) }),
    ...(out && { out }),
  };
  const open_ = word
    ? word.replace(/^./, (letter) => letter.toLowerCase())
    : out
      ? "every time is full"
      : plural(open.length, "open time");
  return {
    face: "week",
    alt: `${unescaped(first).replace(/\.? ?(Who's going|Goalie)\?$/, "")}. ${kindName(week.kind)} at ${week.rink.name}, ${range}: ${open_}`,
    data,
  };
}
const CHECK = "Check the rink";
/** A picture's description is plain text. */
const unescaped = (words: string) =>
  words.replace(/\u200b/g, "").replace(/\\([^A-Za-z0-9\s])/g, "$1");

/** The time most of the club goes to, else the next one with a place to skate. */
const pressed = (live: IceTime[]) =>
  live
    .filter((time) => time.left !== 0)
    .toSorted((a, b) => club(b).length - club(a).length)[0];

function firstLine(
  week: ArenaWeek,
  live: IceTime[],
  skating: Skating,
): { say: string; note?: string; said?: IceTime } {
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
    };
  }
  const open = next ?? live.find((time) => !shut(time));
  return open
    ? { say: `${kind} ${whenAt(open, week.today)}. Who's going?` }
    : at(`${kind} at ${rink} is full this week`, `${kind} is full this week`);
}

/** Who else of the club goes, and when: what the first line does not say yet. */
function also(
  week: ArenaWeek,
  live: IceTime[],
  skating: Skating,
  said: IceTime | undefined,
): string | undefined {
  const more = live.filter((time) => time !== said && club(time).length);
  const going = said ? club(said) : [];
  // The first line names two of a larger group; the rest stand here.
  const rest =
    going.length > 3 && going.length <= NAMED
      ? list(called(going, skating, named).slice(2))
      : "";
  if (!more.length && !rest) return;
  const one = (time: IceTime) =>
    `${few(called(club(time), skating, named))} ${whenAt(time, week.today)}`;
  const mark = textEmoji("answer_in");
  const others = list(more.map(one));
  const line = `${mark} Also ${[rest, others].filter(Boolean).join(". ")}`;
  if (more.length < 3 && line.length < 140) return line;
  return more.length
    ? `${mark} ${plural(new Set(more.flatMap(club)).size, "player")} at ${plural(more.length, "other time")}`
    : undefined;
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

/** One arena's week as its post: the picture with the times, who skates next, and the press the first line asks for. */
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
    horizon.state === "partial"
      ? `${textEmoji("calendar")} Listed through ${dayLabel(horizon.through)}`
      : undefined;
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
    // Only a schedule that can't be read is worth a picture.
    if (loaded(week))
      return sentence({
        say,
        note: fits ? undefined : name,
        buttons: [site],
      });
    return ticket({
      face: drawn(week, [], skating, say, undefined, CHECK),
      say,
      note: fits ? undefined : name,
      facts: [through],
      buttons: [site],
    });
  }
  const { say, note, said } = firstLine(week, ended ? [] : live, skating);
  if (ended) return sentence({ say, note, buttons: [site] });
  const went = wentLine(week, times, skating);
  if (!live.length)
    return sentence({
      say,
      note: [note, went].filter(Boolean).join("\n") || undefined,
      buttons: wentButtons(week, times),
    });
  const next = pressed(live) ?? live.find((time) => !shut(time)) ?? live[0];
  const sessions = live.map(({ session }) => session);
  // An arena with one sheet names none.
  const sheet = showSurface(week.rink.id, 1)
    ? same(sessions.map(({ surface }) => surface))
    : undefined;
  const minutes = same(live.map((time) => time.minutes));
  const gear = same(sessions.map(gearOf));
  // Whom the offered time is for, before anybody presses it.
  const theirs = [
    next?.name && plain(cut(next.name, 60)),
    next?.audience,
  ].filter(Boolean);
  const what = [
    theirs.join(", "),
    // The arena stands in words too: the picture has only its short name.
    [name, sheet && plain(cut(sheet, 40))].filter(Boolean).join(", "),
    minutes !== undefined &&
      `${length(minutes).replaceAll(" ", "\u00a0")} each`,
    gear,
  ].filter(Boolean);
  const buttons = buttonsOf(week, live, times);
  // At most two lines under the first one, and none that the picture says.
  const about = `${textEmoji("rink")} ${what.filter(Boolean).join(". ")}`;
  const net =
    said?.inGoal.length &&
    `${textEmoji("pos_g")} ${few(called(said.inGoal, skating, named))} in goal`;
  const others = also(week, live, skating, said);
  const facts = [
    note,
    ...(theirs.length
      ? [about, went, net, others, through]
      : justBegun(week, times)
        ? [went, net, others, through, about]
        : [net, others, went, through, about]),
  ].filter((one) => !!one);
  return ticket({
    face: drawn(week, times, skating, say, next, undefined),
    say,
    facts: facts.slice(0, 2) as string[],
    buttons,
  });
}
