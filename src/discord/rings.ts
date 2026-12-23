import { type AllowedMentions, noMentions } from "../protocol";
import { quietSpan } from "../team/timing";

export type Ring = {
  /** Who hears it. "nobody" is also never named: its mentions are shown and ring no one. */
  who:
    | "nobody"
    | "role"
    | "players"
    | "player"
    | "captain"
    | "managers"
    | "installer";
  sound: "ring" | "silent";
  /** What the club's quiet hours do to it: hold it until they end, let it come without a sound, or change nothing. */
  night: "wait" | "silent" | "ring";
};

/** Every message Sharpen starts, and how it arrives. Only the transport reads this. An edit never rings. */
export const RINGS = {
  "ticket.announced": { who: "role", sound: "ring", night: "wait" },
  "ticket.newDate": { who: "role", sound: "ring", night: "wait" },
  "ticket.practice": { who: "nobody", sound: "silent", night: "wait" },
  "ticket.night": { who: "nobody", sound: "silent", night: "wait" },
  "ticket.again": { who: "nobody", sound: "silent", night: "wait" },
  "ice.week": { who: "nobody", sound: "silent", night: "wait" },
  "ice.session": { who: "nobody", sound: "silent", night: "wait" },
  "team.word": { who: "nobody", sound: "silent", night: "wait" },
  "team.question": { who: "nobody", sound: "silent", night: "wait" },
  "change.unreached": { who: "players", sound: "ring", night: "ring" },
  "dm.toAnswer": { who: "player", sound: "ring", night: "wait" },
  "dm.offWaitlist": { who: "player", sound: "ring", night: "wait" },
  "dm.askTeam": { who: "player", sound: "ring", night: "wait" },
  "dm.night": { who: "player", sound: "ring", night: "ring" },
  "dm.moved": { who: "player", sound: "ring", night: "wait" },
  "dm.cancelled": { who: "player", sound: "ring", night: "wait" },
  "dm.newRoom": { who: "player", sound: "ring", night: "wait" },
  "dm.ask": { who: "player", sound: "ring", night: "wait" },
  "dm.duty": { who: "player", sound: "silent", night: "silent" },
  "dm.line": { who: "player", sound: "silent", night: "silent" },
  "dm.answeredFor": { who: "player", sound: "silent", night: "silent" },
  "dm.offer": { who: "player", sound: "silent", night: "silent" },
  "dm.sharpened": { who: "player", sound: "silent", night: "silent" },
  "dm.hollow": { who: "player", sound: "silent", night: "silent" },
  "dm.hone": { who: "player", sound: "silent", night: "silent" },
  "dm.linked": { who: "player", sound: "silent", night: "silent" },
  "dm.suspension": { who: "player", sound: "silent", night: "silent" },
  "dm.honeAsk": { who: "captain", sound: "ring", night: "wait" },
  "captain.trouble": { who: "captain", sound: "ring", night: "wait" },
  "captain.dropout": { who: "captain", sound: "ring", night: "wait" },
  "captain.solved": { who: "captain", sound: "ring", night: "wait" },
  "captain.gone": { who: "captain", sound: "ring", night: "wait" },
  "captain.question": { who: "captain", sound: "ring", night: "wait" },
  "captain.week": { who: "captain", sound: "ring", night: "wait" },
  "captain.today": { who: "captain", sound: "ring", night: "wait" },
  "captain.score": { who: "captain", sound: "silent", night: "silent" },
  "captain.league": { who: "captain", sound: "silent", night: "silent" },
  "captain.jobs": { who: "captain", sound: "silent", night: "silent" },
  "league.alert": { who: "managers", sound: "silent", night: "wait" },
  "setup.welcome": { who: "installer", sound: "ring", night: "ring" },
  "setup.steps": { who: "managers", sound: "silent", night: "wait" },
} as const satisfies Record<string, Ring>;

export type RingId = keyof typeof RINGS;
/** The rings a direct message can have. */
export type NoticeRing = Exclude<
  RingId,
  `ticket.${string}` | `ice.${string}` | `team.${string}` | "change.unreached"
>;

const SILENT = 1 << 12;
/** A game this close always counts as day. */
const SOON_SECONDS = 12 * 3600;

declare global {
  /** Set by the tests: hears of every new message that was given its ring. */
  var __messageRung: ((message: object) => void) | undefined;
}

/** The club's clock. `startsAt` is the start of the game or session the message is about, in epoch seconds. */
export type Clock = {
  timeZone: string;
  quietStart: string;
  quietEnd: string;
  startsAt?: number | null;
};

const quietEnd = (clock: Clock, now: number) => {
  const away = (clock.startsAt ?? 0) - now;
  if (away > 0 && away <= SOON_SECONDS) return undefined;
  return quietSpan(now, clock.timeZone, clock.quietStart, clock.quietEnd)?.end;
};

/** When a new message that has to wait for the morning may go (epoch ms); undefined when it goes now. */
export function waitsUntil(ring: RingId, clock: Clock): number | undefined {
  if (RINGS[ring].night !== "wait") return undefined;
  const end = quietEnd(clock, Date.now() / 1000);
  return end === undefined ? undefined : end * 1000;
}

/** Gives a new message its sound and its mentions. Never for an edit. */
export function rung<T extends { flags?: number }>(
  ring: RingId,
  clock: Clock,
  message: T,
  mentions?: AllowedMentions,
): T & { flags: number; allowed_mentions: AllowedMentions } {
  const { who, sound, night }: Ring = RINGS[ring];
  const silent =
    sound === "silent" ||
    (night === "silent" && quietEnd(clock, Date.now() / 1000) !== undefined);
  const out = {
    ...message,
    flags: (message.flags ?? 0) | (silent ? SILENT : 0),
    allowed_mentions:
      who === "nobody" || !mentions ? noMentions : { ...mentions, parse: [] },
  };
  globalThis.__messageRung?.(out);
  return out;
}
