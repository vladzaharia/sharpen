// An arena's week as a player reads it: its times, who from the club goes, and the words both share.

import { sweaterName } from "../../packages/ui/src/sweater-name";
import { GROUP_NAMES, iceRestriction, KIND_NAMES } from "../copy";
import { clockParts, dayOfDate } from "../core/game-clock";
import type { Core } from "../core/module";
import { list, name } from "../discord/parts";
import { textEmoji } from "../emojis";
import { accountNames, accountNumbers } from "../people/facts";
import { teamClub } from "../pictures/club";
import type { PictureClub, PictureSpec } from "../pictures/spec";
import { teamOn } from "../team/discord-controls";
import { type ArenaWeek, canSayWent, listedSessions } from "./arena-week";
import { iceAudience } from "./labels";
import { addDays, localDate } from "./time";
import { type Session, type SessionKind, sessionKey } from "./types";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SPACE = "\u00a0";
/** Keeps "6 spots" on one line. */
export const tied = (words: string) => words.replaceAll(" ", SPACE);

/** FNV-1a, 32 bits. */
export function fnv(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16);
}

export type Someone = { name: string; number: string };
/** The club on the picture and the people who go, by their Discord ids. */
export type Skating = { us?: PictureClub; people: Map<string, Someone> };

export type IceTime = {
  key: string;
  /** Stands for the time in a button's id. */
  tag: string;
  session: Session;
  date: string;
  /** "12:30" and "12:30 PM". */
  at: string;
  clock: string;
  pm: boolean;
  end: string;
  minutes: number;
  started: boolean;
  /** Undefined while the arena shows no spots. */
  left?: number;
  goalies?: number;
  skate: string[];
  inGoal: string[];
  /** A drop-in's own name. */
  name?: string;
  /** Whom it is for. */
  audience: string;
};

function clockOf(epoch: number, zone: string) {
  const { time: at, suffix: half } = clockParts(epoch, zone);
  return { at, half };
}

/** Each listed time once, the earliest first. */
export function timesOf(week: ArenaWeek): IceTime[] {
  const zone = week.pack.timeZone;
  const seen = new Set<string>();
  return listedSessions(week)
    .toSorted(
      (a, b) =>
        a.startsAt - b.startsAt ||
        a.endsAt - b.endsAt ||
        (a.surface ?? "").localeCompare(b.surface ?? ""),
    )
    .flatMap((session) => {
      const key = sessionKey(session);
      if (seen.has(key)) return [];
      seen.add(key);
      const { at, half } = clockOf(session.startsAt, zone);
      const end = clockOf(session.endsAt, zone);
      const going = week.going.get(key) ?? [];
      const inGoal = week.goalies.get(key) ?? [];
      return [
        {
          key,
          tag: fnv(key),
          session,
          date: localDate(session.startsAt, zone),
          at,
          clock: `${at} ${half}`,
          pm: half === "PM",
          end: `${end.at} ${end.half}`,
          minutes: Math.round((session.endsAt - session.startsAt) / 60),
          started: session.startsAt * 1000 <= week.now,
          left: session.spots?.left,
          goalies: week.kind === "drop-in" ? session.goalies?.left : undefined,
          skate: going.filter((id) => !inGoal.includes(id)),
          inGoal: going.filter((id) => inGoal.includes(id)),
          name: week.kind === "drop-in" ? session.name : undefined,
          audience: iceRestriction(
            session.name ?? "",
            iceAudience(week.pack, session) ?? "",
          )
            .replaceAll(" · ", ", ")
            .replace(/^45\+$/, GROUP_NAMES["45-plus"]),
        },
      ];
    });
}

/** No place is left in it, on skates or in goal. */
export const shut = (time: IceTime) => time.left === 0 && !time.goalies;
export const club = (time: IceTime) => [...time.inGoal, ...time.skate];
/** The club skates, the arena still has a goalie's place and none of the club is in it. */
export const noGoalie = (time: IceTime) =>
  !!time.goalies && time.skate.length > 0 && !time.inGoal.length;

export const weekday = (date: string) =>
  DAYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7] as string;
export const dayNumber = (date: string) => String(Number(date.slice(8)));
const isTonight = (time: IceTime) => time.pm && !/^(12|[1-4]):/.test(time.at);
const tomorrow = (today: string) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
/** "today", "tonight", "tomorrow" or "Sat". */
export const whenOf = (time: IceTime, today: string) =>
  time.date === today
    ? isTonight(time)
      ? "tonight"
      : "today"
    : time.date === tomorrow(today)
      ? "tomorrow"
      : weekday(time.date);
/** "tonight at 8:45 PM" or "Sat 12:30 PM", never broken over two lines. */
export const whenAt = (time: IceTime, today: string) => {
  const when = whenOf(time, today);
  return tied(`${when}${/^[a-z]/.test(when) ? " at" : ""} ${time.clock}`);
};
/** The same weekday is here again, or was: only the date tells them apart. */
const longAgo = (time: IceTime, today: string) =>
  time.date <= addDays(today, -7);
/** A time as a button names it, as short as it is clear: today by its clock alone, "12:00 PM", any other day as "Sat 12:30 PM". */
export const pressAt = (time: IceTime, today: string) =>
  time.date === today
    ? time.clock
    : `${longAgo(time, today) ? dayOfDate(time.date, today) : weekday(time.date)} ${time.clock}`;
/** A time that has begun: "tonight at 7:00 PM", "Sat 7:00 PM", and with its date once the same weekday is here again. */
export const wentAt = (time: IceTime, today: string) =>
  longAgo(time, today)
    ? tied(`${dayOfDate(time.date, today)}, ${time.clock}`)
    : whenAt(time, today);

/** A time at the head of a line: "Tonight, 8:45 PM", "Sat 12:30 PM". */
export const lineOf = (when: string) =>
  upper(when).replace(`${SPACE}at${SPACE}`, `,${SPACE}`);

/** The times that have begun and can still be marked "I went", the earliest first. */
export const wentTimes = (week: ArenaWeek, times: IceTime[]) =>
  times.filter(({ session }) =>
    canSayWent(session.startsAt, week.pack.timeZone, week.now),
  );

/** What the post says of the ice that was: who of the club went to the latest time somebody went to. */
export function wentLine(week: ArenaWeek, times: IceTime[], skating: Skating) {
  const last = times.findLast((time) => time.started && club(time).length);
  return (
    last &&
    `${textEmoji("answer_in")} ${few(called(club(last), skating, name))} went ${wentAt(last, week.today)}`
  );
}

/** The latest time that began today: until the day is over the post offers "I went" for it. */
export const justBegun = (week: ArenaWeek, times: IceTime[]) =>
  times.findLast((time) => time.started && time.date === week.today);

export const upper = (words: string) =>
  words.charAt(0).toUpperCase() + words.slice(1);
export const plural = (count: number, one: string) =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

/** "full", "6 spots" or "9 skater and 1 goalie spot"; empty while the arena shows none. */
export function spotsOf(time: IceTime, kind: SessionKind): string {
  const { left, goalies } = time;
  if (kind !== "drop-in")
    return left === undefined ? "" : left ? tied(plural(left, "spot")) : "full";
  if (left === 0 && !goalies) return "full";
  if (left && goalies)
    return `${left} skater and ${tied(plural(goalies, "goalie spot"))}`;
  return [
    left === undefined
      ? ""
      : left
        ? plural(left, "skater spot")
        : tied("skaters full"),
    goalies === undefined
      ? ""
      : goalies
        ? plural(goalies, "goalie spot")
        : tied("goalies full"),
  ]
    .filter(Boolean)
    .join(", ");
}

export const kindName = (kind: SessionKind) => KIND_NAMES[kind];

/** The names a message uses. `write` is `name` for text that reads markup and `cut` for plain text; a member with no name is a mention. */
export const called = (
  ids: readonly string[],
  skating: Skating,
  write: (typed: string) => string,
) =>
  ids.map((id) => {
    const known = skating.people.get(id)?.name;
    return known ? write(known) : `<@${id}>`;
  });
/** "Kim, Rae and Tay", and from the fourth on "Kim, Rae and 2 more". */
export const few = (people: readonly string[], most = 3) =>
  people.length > most
    ? `${people.slice(0, most - 1).join(", ")} and ${people.length - most + 1} more`
    : list(people);

/** Who goes at all this week, and the club they skate for. */
export const skatingOf = (core: Core, week: ArenaWeek): Skating =>
  skatersOf(core, [...new Set([...week.going.values()].flat())]);

/** The back of a member's own sweater; nothing without a club and a number. */
export function ownSweater(core: Core, user: string): PictureSpec | undefined {
  const { us, people } = skatersOf(core, [user]);
  const me = people.get(user);
  if (!us || !me?.number) return;
  return {
    face: "sweater",
    alt: `Your sweater, number ${me.number}`,
    data: { us, who: sweaterName(me.name), number: me.number },
  };
}

/** These people, and the team of most of them, else the first. */
function skatersOf(core: Core, ids: string[]): Skating {
  const sql = core.storage.sql;
  const people: Skating["people"] = new Map();
  const teams = sql
    .exec<{ id: string }>(
      "SELECT id FROM teams WHERE archived_at IS NULL ORDER BY name, id",
    )
    .toArray()
    .map(({ id }) => id);
  const votes = new Map<string, number>();
  const withTeam = teamOn({ storage: core.storage });
  const worn = accountNumbers(sql, ids, { teamOn: withTeam });
  const called = accountNames(sql, ids, { teamOn: withTeam });
  for (const id of ids) {
    const known = sql
      .exec<{ team: string | null; name: string | null }>(
        `SELECT people.team_id AS team, NULLIF(members.name, '') AS name
         FROM (SELECT ? AS id) AS asked
         LEFT JOIN members ON members.id = asked.id
         LEFT JOIN profiles ON profiles.discord_id = asked.id
         LEFT JOIN people ON people.id = profiles.person_id`,
        id,
      )
      .toArray()[0];
    const name = called.get(id) ?? known?.name;
    if (name) people.set(id, { name, number: worn.get(id) ?? "" });
    if (known?.team) votes.set(known.team, (votes.get(known.team) ?? 0) + 1);
  }
  const team = teams.reduce<string | undefined>(
    (best, id) =>
      best === undefined || (votes.get(id) ?? 0) > (votes.get(best) ?? 0)
        ? id
        : best,
    undefined,
  );
  return { us: team ? teamClub(core, team) : undefined, people };
}
