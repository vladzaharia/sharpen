import type { Plan } from "../../../src/mobile/model";
import type { PlayerGameRow } from "../../../src/player/views";
import { dayWord, leftWords, timeParts } from "../player/next/words";
import { clock, dateShort } from "../player/shared";

const MINUTE = 60_000;
/** The parts of a trip, in their order. */
export type Part =
  "night" | "drive" | "arrive" | "dressing" | "playing" | "home";
export type Stop = {
  name: string;
  at: number;
  part: Part;
  /** Minutes to the next one. */
  lasts?: number;
  fact?: string;
};
export type Said = { lede: string; big: string; aside?: string };

/** What became of the trip that the address names, when it is no longer ahead. */
export function lostTrip(plans: Plan[], chosen?: string) {
  if (!chosen) return;
  const plan = plans.find(({ id }) => id === chosen);
  if (!plan) return "gone";
  if (plan.cancelled) return "cancelled";
}
/** What a trip that is no longer ahead has to say: which game, and what became of it. */
export function changedWords(
  plan?: Pick<Plan, "cancelled" | "final" | "start" | "place" | "end">,
  row?: Pick<
    PlayerGameRow,
    | "state"
    | "startsAt"
    | "endsAt"
    | "timeZone"
    | "place"
    | "opponent"
    | "kind"
    | "mine"
  >,
  now = Date.now(),
) {
  const name =
    row &&
    (row.kind === "practice" ? "Practice" : `vs ${row.opponent || "TBD"}`);
  const state =
    row?.state === "postponed"
      ? "Postponed"
      : plan?.cancelled || row?.state === "cancelled"
        ? "Cancelled"
        : plan?.final || row?.state === "final"
          ? "Final"
          : undefined;
  if (state) return { name, lines: [state] };
  if (row?.mine?.status === "out") return { name, lines: ["Out"] };
  // Without the game's read, only a plan that has ended is over.
  if (!row)
    return plan && plan.end <= now ? { name, lines: ["Over"] } : undefined;
  if (row.endsAt * 1000 <= now) return { name, lines: ["Over"] };
  return {
    name,
    // Only what the trip knew can have changed. A rink's room is not another place.
    moved:
      !!plan &&
      (plan.start !== row.startsAt * 1000 || !row.place.startsWith(plan.place)),
    lines: [
      dateShort(row.startsAt, row.timeZone),
      clock(row.startsAt, row.timeZone),
    ],
    aside: row.place || undefined,
  };
}
/** The same in one line, where a poster has no room. */
export function changedLine(said: {
  name?: string;
  moved?: boolean;
  lines: string[];
  aside?: string;
}) {
  const what = [...said.lines, said.moved ? said.aside : undefined]
    .filter(Boolean)
    .join(", ");
  return said.moved ? `${said.name} is now ${what}` : `${said.name}: ${what}`;
}
/** What is wrong with a trip under way: its game moved, or the spot is not held. */
export function spotWords(confirmed: boolean, was: string) {
  const words = [
    was && `Time changed, was ${was}`,
    !confirmed && "Your spot isn’t confirmed",
  ].filter(Boolean);
  return words.join(". ") || undefined;
}

const plays = (plan: Plan) => plan.kind === "game" || plan.kind === "practice";
/** Only a drive with both its ends is one, and so on: a time that is missing takes its part away. */
export function partsOf(plan: Plan): Part[] {
  const { leave, arrive, dress, back } = plan;
  return [
    "night",
    ...(leave !== undefined && arrive !== undefined ? ["drive" as const] : []),
    ...(arrive !== undefined ? ["arrive" as const] : []),
    ...(dress !== undefined && arrive !== undefined
      ? ["dressing" as const]
      : []),
    "playing",
    ...(back !== undefined ? ["home" as const] : []),
  ];
}
/** The part that a moment belongs to. */
export function partAt(plan: Plan, time: number, parking: number): Part {
  const { leave, arrive, dress, start, end, headHome, back } = plan;
  if (back !== undefined && time >= (headHome ?? end)) return "home";
  if (time >= start) return "playing";
  if (arrive === undefined) return "night";
  if (dress !== undefined && time >= arrive) return "dressing";
  if (time >= Math.max(arrive - parking * MINUTE, leave ?? 0)) return "arrive";
  return leave !== undefined && time >= leave ? "drive" : "night";
}
/** Where the flag stands when a part is only looked at. */
export function lookAt(plan: Plan, part: Part, parking: number): number {
  const { leave, arrive, start, end, headHome } = plan;
  if (part === "drive")
    return (leave ?? start) + Math.min(11, middle(leave, arrive)) * MINUTE;
  if (part === "arrive")
    return (arrive ?? start) - Math.min(4, parking) * MINUTE;
  if (part === "dressing")
    return (arrive ?? start) + Math.min(7, middle(arrive, start)) * MINUTE;
  if (part === "playing")
    return start + Math.min(11, middle(start, end)) * MINUTE;
  if (part === "home") return (headHome ?? end) + 12 * MINUTE;
  return plan.pack ?? leave ?? start - 15 * MINUTE;
}
const middle = (from = 0, to = 0) => (to - from) / MINUTE / 2;

/** A time without its half of the day, in the zone of the rink. */
export const short = (plan: Plan, time: number) =>
  timeParts(time / 1000, plan.zone).time;
/** The bag is packed for a game or a practice; another trip opens the next one. */
export const bagOf = ({ id, kind }: Plan) =>
  kind === "game" || kind === "practice" ? id : undefined;
export const roomOf = (plan: Plan) =>
  plan.room?.replace(/^(locker )?room\s+/i, "").trim() || undefined;
const roomWords = (plan: Plan) => {
  const room = roomOf(plan);
  return room && (/^\w{1,3}$/.test(room) ? `Room ${room}` : room);
};
export const startWord = ({ kind }: Plan) =>
  kind === "game" ? "Puck drop" : kind === "event" ? "Starts" : "On the ice";
const endWord = ({ kind }: Plan) =>
  kind === "game" ? "Final horn" : kind === "event" ? "Ends" : "Off the ice";
const driveOf = ({ leave, arrive }: Plan, parking: number) =>
  leave === undefined || arrive === undefined
    ? undefined
    : (arrive - leave) / MINUTE - parking;
export const jerseyWords = ({ jersey }: Plan) =>
  jersey && `${/dark/i.test(jersey) ? "Dark" : "Light"} jersey`;

/** The trip from the bag to the front door, with what lies between two of its times. */
export function stopsOf(plan: Plan, parking: number): Stop[] {
  const drive = driveOf(plan, parking);
  const driving = drive ? `${drive} min drive` : undefined;
  const home =
    plan.back !== undefined && plan.headHome !== undefined
      ? `${(plan.back - plan.headHome) / MINUTE} min drive`
      : undefined;
  const all: [string, number | undefined, Part, string?][] = [
    ["Pack", plan.pack, "night"],
    ["Leave", plan.leave, "drive", driving],
    [
      "Park",
      parking && plan.leave !== undefined && plan.arrive !== undefined
        ? plan.arrive - parking * MINUTE
        : undefined,
      "arrive",
    ],
    [
      "Arrive",
      plan.arrive,
      plan.dress === undefined ? "arrive" : "dressing",
      roomOf(plan) && `Locker room ${roomOf(plan)}`,
    ],
    ["Dressed", plan.dress, "dressing", jerseyWords(plan) || undefined],
    [startWord(plan), plan.start, "playing", plan.place || undefined],
    [endWord(plan), plan.end, "playing"],
    ["Head home", plays(plan) ? plan.headHome : undefined, "home", home],
    ["Home", plan.back, "home"],
  ];
  const known = all.flatMap(([name, at, part, fact]) =>
    at === undefined ? [] : [{ name, at, part, fact }],
  );
  return known.map((stop, index) => {
    const next = known[index + 1];
    return next ? { ...stop, lasts: (next.at - stop.at) / MINUTE } : stop;
  });
}

/** What a waiting part is called, and when it begins to matter. */
export function waiting(plan: Plan, part: Part): { name: string; at: number } {
  if (part === "drive") return { name: "Drive", at: plan.leave ?? plan.start };
  if (part === "arrive")
    return {
      name: roomOf(plan) ? `Locker room ${roomOf(plan)}` : "Arrive",
      at: plan.arrive ?? plan.start,
    };
  if (part === "dressing")
    return { name: "Get dressed", at: plan.dress ?? plan.start };
  if (part === "home") return { name: "Home", at: plan.back ?? plan.end };
  return { name: startWord(plan), at: plan.start };
}

const min = (ms: number) => `${Math.max(1, Math.ceil(ms / MINUTE))} min`;
/** The words of a part: counted down while it is now, plain times while it is looked at. */
export function wordsOf(
  plan: Plan,
  part: Part,
  now: number,
  live: boolean,
): Said {
  const { leave, arrive, start, end, back } = plan;
  const time = (at: number) => short(plan, at);
  if (part === "drive") {
    const at = arrive ?? start;
    return {
      lede: !live
        ? "Arrive"
        : at > now
          ? `Arrive in ${min(at - now)}`
          : "You are here",
      big: time(at),
    };
  }
  if (part === "arrive") {
    const room = roomWords(plan);
    const by = time(arrive ?? start);
    return room
      ? { lede: "Go to", aside: `be there by ${by}`, big: room }
      : { lede: "Be there by", big: by };
  }
  if (part === "dressing") {
    const dress = plan.dress ?? start;
    if (!live) return { lede: "Dressed by", big: time(dress) };
    return dress > now
      ? { lede: "Dressed in", big: min(dress - now) }
      : { lede: "On the ice in", big: min(start - now) };
  }
  if (part === "playing") return { lede: endWord(plan), big: time(end) };
  if (part === "home") {
    const at = back ?? end;
    return {
      lede: live && at > now ? `Home in ${min(at - now)}` : "Home",
      big: time(at),
    };
  }
  const at = leave ?? start;
  const word = leave === undefined ? startWord(plan) : "Leave";
  const day = dayWord(at / 1000, now / 1000, plan.zone);
  const today = day === "Today" || day === "Tonight";
  return {
    lede: !today
      ? `${word} ${day === "Tomorrow" ? "tomorrow" : day}`
      : at <= now
        ? leave === undefined
          ? word
          : live
            ? "Leave now"
            : "Leave"
        : `${word} in ${leftWords((at - now) / 1000, now / 1000, plan.zone)}`,
    big: time(at),
  };
}
/** A morning skate has a morning sky. */
export function daylight(plan: Plan) {
  const hour = Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: plan.zone,
      hour: "numeric",
      hourCycle: "h23",
    }).format(plan.leave ?? plan.start),
  );
  return hour >= 7 && hour < 17;
}

type Answered = {
  reconfirm?: boolean;
  mine?: { status: string } | null;
  guest?: object | null;
};

/** What the trip asks of my answer: a first one, or again because the game moved. */
export function answerAsk(
  row: Answered,
  ahead: boolean,
): "first" | "again" | undefined {
  if (!ahead || row.guest) return;
  if (!row.mine) return "first";
  if (row.reconfirm) return "again";
}

/** The agenda is read less often than the game, so a saved In counts at once. */
export const holdsSpot = (confirmed: boolean, row?: Answered) =>
  confirmed || (!row?.reconfirm && row?.mine?.status === "in");
