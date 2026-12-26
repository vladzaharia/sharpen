import { GOING, KIND_NAMES } from "../../../../src/copy";
import type { IceSession as CalendarSession } from "../../../../src/player/views";
import {
  type IceAction,
  type IceCatalog,
  type IcePreview,
  type IcePrint,
  type IceSession,
  iceHighlights,
} from "../../../../src/team/coaching/ice-api";
import type { ReplayListing } from "../../../../src/team/coaching/replay-format";
import {
  printKey,
  printLabel,
  shirtColors,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import { sampleTime } from "../../../../src/team/coaching/time";
import { outcome } from "../../../../src/team/coaching/video-status";
import { clock, dayLabel, plural, stamp } from "../../../team/format";
import { clubDay } from "../club-zone";

// A Going choice opens the event, but only the paired color and number
// can label it as the viewer's jersey. Neither adds a game to their stats.
export function personalIce(replays: ReplayListing[] = []) {
  return replays
    .flatMap(({ sessionId, myNumber, myColor, going, opponent, startsAt }) => {
      if (!sessionId || !/^[a-f0-9]{32}$/.test(sessionId)) return [];
      let label: string;
      if (going === true && myNumber == null && myColor == null) label = GOING;
      else if (
        myNumber != null &&
        Number.isInteger(myNumber) &&
        myNumber >= 0 &&
        myNumber <= 99 &&
        validColor(myColor)
      )
        label = printLabel(printKey(myNumber, myColor));
      else return [];
      return [
        {
          sessionId,
          name: opponent,
          meta: [stamp(startsAt, Date.now() / 1000), label].join(" · "),
        },
      ];
    })
    .slice(0, 3);
}

export function catalog(value: IceCatalog, team: string) {
  if (
    value?.teamId !== team ||
    !Array.isArray(value.events) ||
    new Set(value.events.map((e) => e.id)).size !== value.events.length ||
    value.events.some(
      (e) =>
        !e.id ||
        !KIND_NAMES[e.kind] ||
        !Number.isSafeInteger(e.startsAt) ||
        !Number.isSafeInteger(e.endsAt) ||
        e.endsAt <= e.startsAt ||
        !e.venue ||
        !e.surface,
    )
  )
    throw new Error("Open ice is unavailable.");
  return value;
}

export const active = (event: IceSession) =>
  event.status === "running" || event.status === "reserved";

// Going and unrelated schedule edits do not change the shared film.
export function publication(events: IceSession[]) {
  return JSON.stringify(
    events
      .filter((e) => e.status || e.replay)
      .map((e) => [
        e.id,
        active(e) ? (e.waiting ? "waiting" : "pending") : e.status,
        e.partial,
        e.replay,
        e.version,
        e.reviewed,
        e.reviewedSeconds,
        e.observations,
        e.personal,
      ]),
  );
}

export const canStart = (event: IceSession) =>
  !event.replay &&
  event.requestable === true &&
  (!event.status || event.status === "failed" || event.status === "cancelled");

export function recording(event: IceSession) {
  const end =
    clubDay(event.startsAt) === clubDay(event.endsAt)
      ? clock(event.endsAt)
      : stamp(event.endsAt, Date.now() / 1000);
  const time = `${stamp(event.startsAt, Date.now() / 1000)} – ${end} PT`;
  const rink = [event.venue, event.surface].join(" · ");
  const kind = KIND_NAMES[event.kind];
  const label = [kind, time, rink, event.going && GOING]
    .filter(Boolean)
    .join(" · ");
  return { kind, time, rink, label };
}

export type Standing = {
  state:
    | "new"
    | "starting"
    | "reviewing"
    | "held"
    | "failed"
    | "off"
    | "goalie"
    | "match"
    | "done"
    | "unclear";
  /** The one big line. */
  lines: string[];
};

/** Where a session stands. The poster and its row in the list both ask here. */
export function standing(event: IceSession, staff = false): Standing {
  const { status, replay } = event;
  const partly = event.partial && ["Partly", "reviewed"];
  if (status === "reserved") return { state: "starting", lines: ["Starting"] };
  if (status === "running" && event.waiting)
    return { state: "starting", lines: ["Waiting"] };
  if (status === "running")
    return { state: "reviewing", lines: ["Being", "reviewed"] };
  if (status === "uncertain")
    return { state: "held", lines: ["Needs", "review"] };
  if (status === "failed") return { state: "failed", lines: ["Review failed"] };
  if (canStart(event)) return { state: "new", lines: ["Not reviewed"] };
  if (replay) {
    const [best] = iceHighlights(event);
    const prints = jerseys(event);
    if (
      event.version &&
      prints.some((p) => !p.taken) &&
      !prints.some((p) => p.mine) &&
      (!best || (event.going && !staff))
    )
      return { state: "match", lines: ["Which one", "is you?"] };
    if (best) {
      const own = event.patterns?.find((p) => p.key === best.key);
      const { hits, seen } = (best.example && own?.mine) || own || {};
      return { state: "done", lines: [`${hits} of ${seen}`] };
    }
    if (event.observations || event.personal)
      return { state: "done", lines: partly || ["Reviewed"] };
    return status === "complete"
      ? { state: "unclear", lines: partly || ["No clear", "read"] }
      : { state: "new", lines: ["Not reviewed"] };
  }
  if (status === "complete")
    return { state: "unclear", lines: partly || ["No clear", "read"] };
  if (event.goalieCamera) return { state: "goalie", lines: ["In net"] };
  return { state: "off", lines: ["Analysis", "unavailable"] };
}

/** What a row says of its session, only when there is something to say. */
export function rowState(event: IceSession) {
  const { state, lines } = standing(event);
  if (state === "starting") return lines[0];
  if (state === "reviewing") return "Being reviewed";
  if (state === "held") return "Needs review";
  if (state === "failed") return "Failed";
  if (event.status === "complete") return outcome(event.status, event);
}

/** The calendar knows it: they said they would go, and it is over. */
export const went = (event: IceSession, now: number) =>
  event.going && (event.endsAt <= now ? "You went" : GOING);

/** The person's own sessions and everything that was reviewed, then the days.
 * Newest first in both. */
export function shelves(events: IceSession[], now: number) {
  const mine: IceSession[] = [];
  const days = new Map<string, IceSession[]>();
  for (const event of events.toSorted((a, b) => b.startsAt - a.startsAt)) {
    if (event.going || event.replay || rowState(event)) mine.push(event);
    else {
      const day = dayLabel(event.startsAt, now);
      days.set(day, [...(days.get(day) ?? []), event]);
    }
  }
  return { mine, days: [...days] };
}

export function reviewSummary({
  reviewed,
  reviewedSeconds,
  observations,
}: IceSession) {
  const length =
    reviewedSeconds !== undefined ? sampleTime(reviewedSeconds * 1000) : "";
  return [
    reviewed !== undefined
      ? `${plural(reviewed, "clip")} reviewed${length ? ` (${length})` : ""}`
      : length && `${length} reviewed`,
    observations !== undefined && plural(observations, "observation"),
  ]
    .filter(Boolean)
    .join(" · ");
}

export const jerseyKey = (p: IcePrint) => String(printKey(p.number, p.color));
export const jerseyName = (p: IcePrint) =>
  `${shirtColors[p.color]} ${p.number}`;

/** The cloth of each color a jersey can be read as, and what is sewn on it. */
const cloth = [
  ["#3a4247", "#ffffff"],
  ["#f3f5f6", "#20272b"],
  ["#1b1f22", "#f3f5f6"],
  ["#8a9399", "#ffffff"],
  ["#c62834", "#ffffff"],
  ["#ea6a1c", "#1b1f22"],
  ["#f2cf1d", "#1b1f22"],
  ["#1f8a4c", "#ffffff"],
  ["#0f8f8c", "#ffffff"],
  ["#2461c4", "#ffffff"],
  ["#17305e", "#ffffff"],
  ["#643a94", "#ffffff"],
  ["#e77fae", "#1b1f22"],
  ["#74202f", "#ffffff"],
  ["#84bfe6", "#17305e"],
  ["#c99a2e", "#1b1f22"],
  ["#a5d32d", "#1b1f22"],
] as const;
export function jerseyCloth({ color }: IcePrint) {
  const [primary, secondary] = cloth[color] ?? cloth[0];
  return { primary, secondary };
}

// Never infer the color from the number, even if there's only one option.
// Keep the viewer's own sweater first without treating a taken pair as theirs.
export function jerseys(event: IceSession) {
  if (!event.replay) return [];
  const prints = event.prints ?? [];
  if (
    !Array.isArray(prints) ||
    prints.some(
      (p) =>
        !Number.isInteger(p.number) ||
        p.number < 0 ||
        p.number > 99 ||
        !validColor(p.color) ||
        !Number.isFinite(p.at) ||
        p.at < 0 ||
        p.at >= event.endsAt - event.startsAt ||
        (p.mine !== undefined && p.mine !== "auto" && p.mine !== "manual") ||
        (p.taken !== undefined && (p.taken !== true || !!p.mine)),
    ) ||
    new Set(prints.map(jerseyKey)).size !== prints.length ||
    prints.filter((p) => p.mine).length > 1
  )
    return [];
  return prints.toSorted(
    (a, b) =>
      Number(!!b.mine) - Number(!!a.mine) ||
      a.number - b.number ||
      a.color - b.color,
  );
}

export type Review = { event: IceSession } & (
  | { preview: IcePreview }
  | { print: IcePrint }
);

export function verifyPreview(
  team: string,
  action: Extract<IceAction, { action: "preview" }>,
  reply: IcePreview,
  staff: boolean,
) {
  if (
    reply?.teamId !== team ||
    reply.id !== action.id ||
    reply.sessionId !== action.sessionId ||
    typeof reply.duplicate !== "boolean" ||
    reply.payer !== (action.payer ?? (staff ? "team" : "player")) ||
    !Number.isSafeInteger(reply.credits) ||
    (reply.duplicate ? reply.credits !== 0 : reply.credits < 1) ||
    !Number.isSafeInteger(reply.clips) ||
    reply.clips < 0 ||
    !Number.isSafeInteger(reply.minutes) ||
    reply.minutes < 0 ||
    (!reply.duplicate &&
      (!reply.clips ||
        !reply.minutes ||
        typeof reply.confirmation !== "string" ||
        !reply.confirmation.trim()))
  )
    throw new Error("Couldn’t check this session.");
  return reply;
}

export function sameRecording(a: IceSession, b?: IceSession) {
  return (
    !!b &&
    a.id === b.id &&
    a.kind === b.kind &&
    a.startsAt === b.startsAt &&
    a.endsAt === b.endsAt &&
    a.venue === b.venue &&
    a.surface === b.surface &&
    a.version === b.version &&
    a.replay === b.replay &&
    a.status === b.status &&
    a.requestable === b.requestable
  );
}

export function currentPrint(event: IceSession, print: IcePrint) {
  return jerseys(event).find(
    (p) =>
      p.taken === print.taken &&
      p.number === print.number &&
      p.color === print.color &&
      p.at === print.at &&
      p.mine === print.mine,
  );
}

// Only return the body the person actually reviewed. Going is a private clue,
// not a prerequisite, and a refresh cannot supply a new version to an old dialog.
export function approval(
  review: Review,
  current?: IceSession,
  staff = false,
): IceAction | undefined {
  const { event } = review;
  if (!current || !sameRecording(event, current)) return;
  const sessionId = event.id;
  if ("preview" in review) {
    const { id, duplicate, confirmation, payer } = review.preview;
    if (
      duplicate ||
      !canStart(current) ||
      review.preview.sessionId !== sessionId ||
      review.preview.minutes !== Math.ceil((event.endsAt - event.startsAt) / 60)
    )
      return;
    return {
      action: "run",
      sessionId,
      id,
      confirmation,
      // Only a Captain or Alternate names one, and it is the one they priced.
      ...(staff && { payer }),
    };
  }
  const { version } = event;
  const print = currentPrint(current, review.print);
  if (
    !version ||
    !print ||
    print.taken ||
    (!print.mine && current.prints?.some((p) => p.mine))
  )
    return;
  const { number, color, mine } = print;
  return {
    action: mine ? "unmatch" : "match",
    sessionId,
    version,
    number,
    color,
  };
}

// The calendar key is a listing, never a media grant. The team's current
// catalog supplies the opaque review id or no action at all.
export function openIceId(
  team: string,
  session: Pick<CalendarSession, "key" | "kind" | "startsAt" | "endsAt">,
  catalog: IceCatalog,
) {
  if (!session.key || catalog.teamId !== team) return;
  const matches = catalog.events.filter((e) => e.calendarKey === session.key);
  const event = matches[0];
  if (
    !event?.id ||
    matches.length !== 1 ||
    event.kind !== session.kind ||
    event.startsAt !== session.startsAt ||
    event.endsAt !== session.endsAt ||
    event.status === "withdrawn"
  )
    return;
  if (
    event.goalieCamera ||
    event.replay ||
    event.status === "complete" ||
    active(event) ||
    canStart(event)
  )
    return event.id;
}
