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
  gameSheet,
  type RinkGuide,
  scheduleRinkGuide,
} from "../core/rink-guides";
import {
  atMost,
  type Button,
  type Buttons,
  cut,
  type Fact,
  fact,
  list,
  name,
  press,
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
  kindName,
  noGoalie,
  plural,
  type Skating,
  shut,
  spotsOf,
  tied,
  timesOf,
  upper,
  weekday,
  whenAt,
  whenOf,
} from "./times";
import type { Session, SessionKind } from "./types";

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
/** A press on one time: going, in goal or not going. */
export const timeId = (
  action: "go" | "goal" | "off",
  week: Pick<ArenaWeek, "kind" | "monday" | "rink">,
  time: Pick<IceTime, "tag">,
) =>
  `sp:${action}:${week.kind === "drop-in" ? "di" : "sp"}:${week.monday}:${week.rink.id}:${time.tag}`;

/** The one value of all, or nothing when they differ. */
const same = <T>(values: readonly T[]) =>
  new Set(values).size === 1 ? values[0] : undefined;
const FIRST = 60;
/** More times than this get a line a day. */
const SINGLE = 10;

/** The rooms of a time, "rooms 5 and 6". */
export const roomsOf = ({ lockerRooms }: Session) =>
  lockerRooms &&
  `room${/&|,| and /.test(lockerRooms) ? "s" : ""} ${list(
    lockerRooms.split(/\s*(?:&|,| and )\s*/).filter(Boolean),
  )}`;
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
  const range = weekRange(week.monday);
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
): { say: string; note?: string } {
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
    const who = few(called(going, skating, name));
    const line = `${who} ${rest}`;
    return {
      say:
        line.length <= FIRST
          ? line
          : `${plural(going.length, "player")} ${rest}`,
    };
  }
  const open = next ?? live.find((time) => !shut(time));
  return open
    ? { say: `${kind} ${whenAt(open, week.today)}. Who's going?` }
    : at(`${kind} at ${rink} is full this week`, `${kind} is full this week`);
}

const byDay = (times: IceTime[]) =>
  [...new Set(times.map(({ date }) => date))].map(
    (date) => [date, times.filter((time) => time.date === date)] as const,
  );

function lines(week: ArenaWeek, live: IceTime[], skating: Skating): string {
  const day = (time: IceTime) => {
    const when = whenOf(time, week.today);
    return time.date === week.today && time.date === live[0]?.date
      ? upper(when)
      : `${weekday(time.date)} ${dayNumber(time.date)}`;
  };
  if (live.length > SINGLE)
    return byDay(live)
      .map(
        ([date, times]) =>
          `**${weekday(date)} ${dayNumber(date)}** ${times.map(({ clock }) => tied(clock)).join(", ")}`,
      )
      .join("\n");
  const even = same(live.map(({ minutes }) => minutes)) !== undefined;
  const sheets = namesSheet(week, live);
  const full = live.filter((time) => shut(time) && !club(time).length);
  const groups = live.reduce(
    (sum, { skate, inGoal }) => sum + +!!skate.length + +!!inGoal.length,
    0,
  );
  const people = (ids: string[]) =>
    atMost(called(ids, skating, name), Math.min(20, Math.floor(90 / groups)));
  const shown = live
    .filter((time) => !full.includes(time))
    .map((time) => {
      const { skate, inGoal, session, name, audience } = time;
      const what = [
        `**${day(time)}** ${tied(time.clock)}${even ? "" : ` to ${tied(time.end)}`}`,
        sheets && session.surface && tied(plain(cut(session.surface, 40))),
        name && plain(cut(name, 60)),
        spotsOf(time, week.kind),
        audience && tied(audience),
      ]
        .filter(Boolean)
        .join(", ");
      return [
        what,
        skate.length &&
          fact(
            "answer_in",
            week.kind === "drop-in"
              ? plural(skate.length, "skater")
              : `${skate.length} going`,
            people(skate),
          ),
        inGoal.length && fact("pos_g", "In goal", people(inGoal)),
      ]
        .filter(Boolean)
        .join("\n");
    });
  if (!full.length) return shown.join("\n");
  return [
    ...shown,
    full.length === live.length
      ? byDay(full)
          .map(
            ([, times]) =>
              `**${day(times[0] as IceTime)}** ${times.map(({ clock }) => tied(clock)).join(", ")}, full`,
          )
          .join("\n")
      : `**Full:** ${full
          .map(
            (time, i) =>
              `${full[i - 1]?.date === time.date ? "" : `${weekday(time.date)} `}${tied(time.clock)}`,
          )
          .join(", ")}`,
  ].join("\n");
}

const hours = (minutes: number) =>
  [
    minutes >= 60 && plural(Math.floor(minutes / 60), "hour"),
    minutes % 60 && plural(minutes % 60, "minute"),
  ]
    .filter(Boolean)
    .join(" ");

function buttonsOf(week: ArenaWeek, live: IceTime[]): Buttons {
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
  // Also with a name on a time: its owner comes off there.
  const another =
    (open.length > 1 ||
      live.some((time) => club(time).length) ||
      // One time with both places and no press for the net: the list has it.
      (!goal && open.some((time) => time.left !== 0 && !!time.goalies))) &&
    press("another", goingButtonId(week.monday, week.rink.id, week.kind));
  if (!next) return [goal, another, site].filter(Boolean) as unknown as Buttons;
  const when = whenOf(next, today);
  const alone = live.filter(({ date }) => date === next.date).length === 1;
  const going = press("going", timeId("go", week, next), {
    label: `I'm going ${/^[a-z]/.test(when) && alone ? when : `${when} ${next.clock}`}`,
  });
  const more: Button[] = [
    ...(goal ? [goal] : []),
    ...(another ? [another] : []),
    ...(goal ? [] : [site]),
  ];
  return [going, ...more] as unknown as Buttons;
}

/** One arena's week as its post: the picture, who skates next, every time, and the press the first line asks for. */
export function arenaMessage(
  week: ArenaWeek,
  skating: Skating = { people: new Map() },
): Message {
  const kind = kindName(week.kind);
  const { name } = week.rink;
  const range = weekRange(week.monday);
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
    const fits = long.length <= FIRST;
    const say = fits ? long : `${kind} is listed through ${day}`;
    return ticket({
      face: drawn(
        { ...week, status: { ...week.status, stale: false } },
        times,
        skating,
        say,
        times.at(-1),
        `Listed through ${weekday(listedTo)}`,
      ),
      say,
      note: fits ? range : `${name}, ${range}`,
      buttons: [site],
    });
  }
  if (!ended && (!loaded(week) || !times.length)) {
    const [long, short, word] = !loaded(week)
      ? [
          `${name}'s times can't be read right now`,
          "The times can't be read right now",
          CHECK,
        ]
      : horizon.state === "not-listed"
        ? [
            `${name} has not listed ${kind} yet`,
            `${kind} is not listed yet`,
            "Not listed yet",
          ]
        : [
            `No ${kind} at ${name} this week`,
            `No ${kind} this week`,
            "None this week",
          ];
    const fits = long.length <= FIRST;
    const say = fits ? long : short;
    return ticket({
      face: drawn(week, [], skating, say, undefined, word),
      say,
      note: fits ? range : `${name}, ${range}`,
      facts: [through],
      buttons: [site],
    });
  }
  const { say, note } = firstLine(week, ended ? [] : live, skating);
  if (ended || !live.length)
    return ticket({
      face: drawn(
        { ...week, status: { ...week.status, stale: false } },
        times,
        skating,
        say,
        times.at(-1),
        "Over for this week",
      ),
      say,
      note,
      buttons: [site],
    });
  const next = pressed(live) ?? live.find((time) => !shut(time)) ?? live[0];
  const many = live.length > SINGLE;
  const sessions = live.map(({ session }) => session);
  const sheet = many ? undefined : same(sessions.map(({ surface }) => surface));
  const rooms = many ? undefined : same(sessions.map(roomsOf));
  const minutes = same(live.map((time) => time.minutes));
  const buttons = buttonsOf(week, live);
  const facts: (Fact | false | undefined)[] = [
    `${textEmoji("rink")} ${[kind, sheet ?? name, rooms].filter(Boolean).join(", ")}`,
    !many && same(sessions.map(gearOf)),
    minutes !== undefined && `${hours(minutes)} each`,
    many && `${textEmoji("calendar")} Open spots are in Another time`,
    through,
    !buttons.some((one) => "url" in one) &&
      `${textEmoji("venue")} [Arena site](${siteOf(week)})`,
  ];
  return ticket({
    face: drawn(week, times, skating, say, next, undefined),
    say,
    note: [note, lines(week, live, skating)].filter(Boolean).join("\n"),
    facts: facts.map((one) => one || undefined),
    buttons,
  });
}
