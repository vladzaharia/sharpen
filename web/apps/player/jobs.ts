import type {
  Hero,
  IceSession,
  PlayerAsk,
  PlayerGameRow,
  PlayerHome,
  PlayerMe,
  SharpeningOffer,
  TeamEvent,
} from "../../../src/player/views";
import type { Job } from "../../../src/shell/jobs";
import { gameStage } from "../../brand/clock";

/** What Home knows of a game. Only the first one comes with its lineup, room and counts. */
export type Night = { game: PlayerGameRow; hero?: Hero };
/** How a request or an offer ended while the person had it before them. */
export type Ending = "taken" | "closed" | "reserved" | "expired";
export type Slot = { slot: number | null; at: number | null };

type Of<Kind extends string, Holds> = Job & { kind: Kind } & Holds;
type Moment = "game" | "moved" | "waitlist" | "live" | "final";
export type GameJob = { [Kind in Moment]: Of<Kind, Night> }[Moment];
export type SubJob = Of<"sub", { ask: PlayerAsk; ended?: Ending }>;
export type OfferJob = Of<
  "offer",
  { offer: SharpeningOffer; ended?: Ending; slot?: Slot }
>;
export type StrideJob =
  | GameJob
  | Of<"clash", { pair: [PlayerGameRow, PlayerGameRow | undefined] }>
  | SubJob
  | OfferJob
  | Of<"event", { event: TeamEvent }>
  | Of<"film", { team: string }>
  | Of<"drill", { team: string }>;

/** The order in which jobs come up. It is a list, not a score. */
const RANKS: StrideJob["kind"][] = [
  "clash",
  "final",
  "live",
  "game",
  "waitlist",
  "sub",
  "moved",
  "offer",
  "event",
  "film",
  "drill",
];
const rank = (kind: StrideJob["kind"]) => RANKS.indexOf(kind) * 10;

/** Sorts within one kind, never past the next one. */
const nth = (kind: StrideJob["kind"], index: number) =>
  rank(kind) + Math.min(index, 9) / 10;

export type JobsRead = Pick<PlayerHome, "hero" | "stream" | "sharpening">;
export type Kept = Record<string, SubJob | OfferJob>;

/** A game keeps its id through everything that happens to it, so a new moment never looks like
 * another job. */
const idOf = (game: PlayerGameRow) => `game-${game.id}`;
export const offerId = (offer: SharpeningOffer) => `offer-${offer.sessionId}`;
export const subId = (ask: Pick<PlayerAsk, "askId">) => `sub-${ask.askId}`;

/** Which moment a game is in, or nothing when it asks for nothing now. */
export function momentOf(
  { game, hero }: Night,
  now: number,
): GameJob["kind"] | undefined {
  if (game.state === "final" || hero?.stage === "final") return "final";
  if (game.state === "cancelled" || game.state === "postponed") return;
  // A practice can stay "started" at the source long after it ended.
  if (
    game.kind === "practice" &&
    gameStage({ ...game, practice: true, now }) === "ended"
  )
    return "final";
  if (
    game.state === "started" ||
    hero?.stage === "started" ||
    game.startsAt <= now
  )
    return "live";
  if (game.guest) return game.guest.state === "accepted" ? "game" : undefined;
  if (game.reconfirm) return "moved";
  if (game.waitlist) return "waitlist";
  return hero?.stage === "day" || !game.mine ? "game" : undefined;
}

/** An offer that ends while it stands open is kept, so that its ending can be said there. */
export const withHeld = (
  kept: Kept,
  held: OfferJob | undefined,
  now: number,
) =>
  held && !kept[held.id] && held.offer.expiresAt <= now
    ? { ...kept, [held.id]: held }
    : kept;

/** The game that is played today comes first and cannot be put off. A final and a clash lead
 * it, and are put away. */
export function strideJobs(
  read: JobsRead,
  kept: Kept,
  now: number,
): StrideJob[] {
  const { hero, stream, sharpening } = read;
  const nights: Night[] = [
    ...(hero ? [{ game: hero.game, hero }] : []),
    ...stream.flatMap((item) =>
      item.kind === "game" ||
      item.kind === "unanswered" ||
      item.kind === "time-changed"
        ? [{ game: item.game }]
        : [],
    ),
  ];
  const jobs: StrideJob[] = [];

  const clash = clashOf(nights, now);
  if (clash) jobs.push(clash);

  nights.forEach(({ game, hero: today }, index) => {
    const kind = momentOf({ game, hero: today }, now);
    if (!kind) return;
    const tonight = !!today && today.stage !== "far" && today.stage !== "week";
    jobs.push({
      kind,
      id: idOf(game),
      place: "next",
      rank: today && kind !== "final" ? nth("live", 1) : nth(kind, index),
      pinned: (tonight && kind !== "final" && !clash) || undefined,
      until: kind === "final" && today?.until ? today.until * 1000 : undefined,
      game,
      hero: today,
    });
  });

  let asks = 0;
  for (const item of stream) {
    if (item.kind !== "ask") continue;
    const id = subId(item.ask);
    if (kept[id]) continue;
    jobs.push({
      kind: "sub",
      id,
      place: "next",
      rank: nth("sub", asks++),
      ask: item.ask,
    });
  }
  sharpening.forEach((offer, index) => {
    if (kept[offerId(offer)] || offer.expiresAt <= now) return;
    jobs.push({
      kind: "offer",
      id: offerId(offer),
      place: "next",
      rank: nth("offer", index),
      offer,
    });
  });
  // What ended before the person's eyes stays until they put it away.
  jobs.push(...Object.values(kept));

  const linked = new Set(hero?.events?.map(({ id }) => id));
  let events = 0;
  for (const item of stream) {
    if (item.kind !== "event") continue;
    const { event } = item;
    if (
      linked.has(event.id) ||
      event.cancelled ||
      !event.canAnswer ||
      event.myAnswer ||
      event.endsAt <= now
    )
      continue;
    jobs.push({
      kind: "event",
      id: `event-${event.id}`,
      place: "next",
      rank: nth("event", events++),
      until: event.endsAt * 1000,
      event,
    });
  }
  return jobs;
}

/** In and playing: a yes that waits for a seat is not. */
const isIn = ({ guest, mine, waitlist }: PlayerGameRow) =>
  guest ? guest.state === "accepted" : mine?.status === "in" && !waitlist;

/** Two games too close to play both, both answered In as they are shown. Each names the other,
 * and that is one job. */
function clashOf(nights: Night[], now: number): StrideJob | undefined {
  for (const { game } of nights) {
    const other = game.clashWith;
    if (
      !other ||
      !isIn(game) ||
      game.state !== "scheduled" ||
      game.startsAt <= now ||
      other.startsAt <= now
    )
      continue;
    const row = nights.find((night) => night.game.id === other.id)?.game;
    if (row && !isIn(row)) continue;
    const pair: [PlayerGameRow, PlayerGameRow | undefined] =
      row && row.startsAt < game.startsAt ? [row, game] : [game, row];
    return {
      kind: "clash",
      id: `clash-${[game.id, other.id].sort().join("-")}`,
      place: "next",
      rank: rank("clash"),
      until: Math.min(game.startsAt, other.startsAt) * 1000,
      pair,
    };
  }
}

/** What waits last: something to watch or to try. */
export const lastJob = (
  kind: "film" | "drill",
  team: string,
): Extract<StrideJob, { kind: "film" | "drill" }> => ({
  kind,
  id: `${kind}-${team}`,
  place: "next",
  rank: rank(kind),
  team,
});

/** When the jobs have to be looked at again, in epoch seconds. */
export const deadlines = ({ hero, stream, sharpening }: JobsRead) => [
  ...(hero ? [hero.game.startsAt] : []),
  ...stream.flatMap((item) =>
    item.kind === "ask"
      ? [item.ask.until, item.ask.closesAt]
      : item.kind === "event"
        ? [item.event.endsAt]
        : item.kind === "ice"
          ? [item.session.endsAt]
          : [item.game.startsAt],
  ),
  ...sharpening.map(({ expiresAt }) => expiresAt),
];

type IceAhead = {
  kind: "ice";
  id: string;
  startsAt: number;
  session: IceSession;
};
type EventAhead = {
  kind: "event";
  id: string;
  startsAt: number;
  event: TeamEvent;
};

/** What is ahead and asks for nothing, for the clean sheet and the pane beside it. */
export function comingUp({ hero, stream }: JobsRead, now: number) {
  const jobs = new Set(
    strideJobs({ hero, stream, sharpening: [] }, {}, now).map(({ id }) => id),
  );
  const games = [
    ...(hero && hero.stage !== "final" ? [hero.game] : []),
    ...stream.flatMap((item) => ("game" in item ? [item.game] : [])),
  ].map((game) => ({
    kind: "game" as const,
    id: idOf(game),
    startsAt: game.startsAt,
    game,
  }));
  const linked = new Set(hero?.events?.map(({ id }) => id));
  const rest = stream.flatMap((item): (IceAhead | EventAhead)[] =>
    item.kind === "ice" && item.session.endsAt > now
      ? [
          {
            kind: "ice",
            id: `ice-${item.session.key}`,
            startsAt: item.startsAt,
            session: item.session,
          },
        ]
      : item.kind === "event" && !linked.has(item.event.id)
        ? [
            {
              kind: "event",
              id: `event-${item.event.id}`,
              startsAt: item.startsAt,
              event: item.event,
            },
          ]
        : [],
  );
  return [...games, ...rest]
    .filter(({ id, startsAt }) => !jobs.has(id) || startsAt <= now)
    .filter((item) => item.kind !== "game" || item.startsAt > now)
    .sort((a, b) => a.startsAt - b.startsAt);
}
export type Ahead = ReturnType<typeof comingUp>[number];

/** Whose training closes the stack: a club that the person belongs to on this server. A
 * membership somebody only asked for never starts a read. */
export function trainingTeam(
  me: PlayerMe | undefined,
  here: PlayerHome["teams"],
  wanted: readonly (string | null | undefined)[],
) {
  if (!me?.registered || !me.personId) return;
  const own = me.teams.filter(
    ({ id, hone }) => hone && here.some((team) => team.id === id),
  );
  for (const id of wanted) {
    const team = own.find((team) => team.id === id);
    if (team) return team;
  }
  return own[0];
}
