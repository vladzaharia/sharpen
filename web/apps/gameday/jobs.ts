import type { Job } from "../../../src/shell/jobs";
import type { Finding } from "../../../src/team/coaching/topics";
import type { GamedayHome } from "../../../src/team/gameday-home";
import { sameSpot, slotKind } from "../../../src/team/lineup-slots";
import { skatersOf } from "./game/places";
import type { Game } from "./ops";
import type { GameStep } from "./steps";

type Today = NonNullable<GamedayHome["today"]>;
export type Standing = Today["standing"];
export type Upcoming = GamedayHome["upcoming"][number];
/** `wrapUp`: roll call or the MVP still waits, as the server says of today's game. */
export type DayGame = Game & { standing: Standing; wrapUp: boolean };
export type Placement = ReturnType<typeof placementChanges>[number];
export type Unanswered = Standing["nudge"]["people"][number];
export type Watched = Game["watch"][number];
/** A duty as it stands on this device, with what still waits to be sent. */
export type HeldDuty = {
  duty: string;
  holder: string | null;
  mayEdit: boolean;
  pending: boolean;
  /** Nobody needs to have it for this game. */
  skipped: boolean;
};
export type Roll = {
  here: number;
  late?: number;
  total: number;
  missing: number;
};
/** Skaters who are in, against how many the game needs to start. */
export type Short = { count: number; minimum: number };
/** What the lineup has lost since it stood. */
export type Trouble = { out: string[]; short: Short | null };

type Of<Kind extends string, Holds> = Job & { kind: Kind } & Holds;
type OfGame = { game: DayGame };
export type RallyJob =
  | Of<"goalie", OfGame & { trouble: Trouble }>
  | Of<"accepted", OfGame & { placement: Placement }>
  | Of<"trouble", OfGame & { trouble: Trouble }>
  | Of<"reply", OfGame & { people: Unanswered[]; count: number }>
  | Of<"duty", OfGame & { duty: string }>
  | Of<"watch", OfGame & { player: Watched }>
  | Of<"brief", OfGame & { cues: Finding[] }>
  | Of<"roll", OfGame & { roll: Roll }>
  | Of<"ready", OfGame & { roll: Roll }>
  | Of<"wrap", OfGame>
  | Of<"week", { game: Upcoming }>;

/** The order in which jobs come up. It is a list, not a score. */
const RANKS: RallyJob["kind"][] = [
  "goalie",
  "accepted",
  "trouble",
  "reply",
  "duty",
  "watch",
  "brief",
  "roll",
  "ready",
  "wrap",
  "week",
];
const rank = (kind: RallyJob["kind"]) => RANKS.indexOf(kind) * 10;

/** A person saying yes and a captain publishing their place are separate decisions. */
export function placementChanges(
  game: Pick<Game, "roster" | "answers" | "people" | "lineupEnabled">,
) {
  if (game.lineupEnabled === false) return [];
  const roster = game.roster;
  return game.answers.flatMap(({ sub, personId, status }) => {
    if (!sub || status !== "in") return [];
    const slot = roster?.slots.find((s) => s.personId === personId)?.slot;
    const name = game.people.find((person) => person.id === personId)?.name;
    if (!name || (slot && slotKind(slot) === "scratch")) return [];
    const unplaced = !slot || slotKind(slot) === "unplaced";
    const staged =
      roster?.state === "published" &&
      !roster.published?.slots.some(
        (s) => s.personId === personId && sameSpot(s.slot, slot),
      );
    return unplaced || staged
      ? [{ kind: sub.kind, personId, name, slot, unplaced }]
      : [];
  });
}

export const openGoal = (game: Pick<Game, "roster">) =>
  game.roster?.slots.find((s) => slotKind(s.slot) === "goal" && !s.personId);

/** Who stood in goal and has said no, when the game knows. */
export const goneGoalie = (game: Pick<Game, "roster" | "alerts">) =>
  openGoal(game)?.vacatedBy ??
  game.alerts.find(({ kind }) => kind === "goalie-out")?.personId;

/** Nobody stands in goal, and nobody who said yes is waiting to be placed there. */
export function goalieMissing(
  game: Pick<
    Game,
    | "roster"
    | "answers"
    | "people"
    | "lineupEnabled"
    | "fallbackGoalies"
    | "alerts"
  >,
) {
  const missing =
    game.lineupEnabled === false && game.fallbackGoalies
      ? game.fallbackGoalies.length === 0
      : !!openGoal(game) ||
        game.alerts.some(({ kind }) => kind === "goalie-out");
  return (
    missing && !placementChanges(game).some(({ kind }) => kind === "goalie")
  );
}

/** The first goalie placed in the lineup who has not said they are out. */
export function inGoal(game: Pick<Game, "roster" | "answers" | "people">) {
  const out = new Set(
    game.answers.flatMap(({ personId, status }) =>
      status === "out" ? [personId] : [],
    ),
  );
  const id = game.roster?.slots.find(
    ({ slot, personId }) =>
      slotKind(slot) === "goal" && personId && !out.has(personId),
  )?.personId;
  return game.people.find((person) => person.id === id)?.name;
}

/**
 * Whom the nudge button names: the player picked, else the only one, else (no target)
 * everybody. A pick that is gone stays named, so the button never turns to somebody else.
 */
export function nudgeAim(
  people: Unanswered[],
  count: number,
  picked?: Unanswered,
) {
  const target = picked ?? (count === 1 ? people[0] : undefined);
  return {
    target,
    gone: !!picked && !people.some(({ id }) => id === picked.id),
  };
}

/** After one of several, the others still wait. */
export const afterNudge = (target: Unanswered | undefined, count: number) =>
  target && count > 1 ? ("clear" as const) : ("later" as const);

/** Forwards and defenders in the lineup who have not said Out or Maybe. */
export function skatersIn(
  game: Pick<Game, "roster" | "answers" | "lineupEnabled">,
) {
  if (game.lineupEnabled === false || !game.roster) return null;
  return skatersOf(game.roster.slots, game.answers);
}

export function troubleOf(
  game: DayGame,
  minDressed: number | null | undefined,
): Trouble | null {
  const name = (id?: string | null) =>
    game.people.find((person) => person.id === id)?.name;
  const out = game.alerts.flatMap((alert) =>
    alert.kind === "late-out" ? (name(alert.personId) ?? []) : [],
  );
  const start = game.eligibility?.belowStart;
  const short = start
    ? { count: start.count, minimum: start.minimum }
    : minDressed && game.alerts.some(({ kind }) => kind === "below-min")
      ? { count: game.standing.in, minimum: minDressed }
      : null;
  return out.length || short ? { out, short } : null;
}

export type DayRead = {
  /** Epoch seconds, by the server's clock. */
  now: number;
  /** Which part of the game it is; `today` ends when its wrap-up is written. */
  step: GameStep;
  today: DayGame | null;
  upcoming: Upcoming[];
  played: GamedayHome["played"];
  minDressed: number | null | undefined;
  /** Undefined until they are read. */
  duties?: HeldDuty[];
  /** What Hone+ gives the bench for this game. Undefined until it is read, null without it. */
  cues?: Finding[] | null;
  roll: Roll;
  /** Whether this device knows how today's game ended, sent or still waiting. */
  scored?: boolean;
  /** Answers that still wait to be sent: these people have replied. */
  replied: ReadonlySet<string>;
};

/** Good to know, and nobody waits for it. */
const IDLE = new Set<RallyJob["kind"]>(["ready", "watch", "brief"]);
/** A game that is wrapped up is still told, and asks for nothing. */
const idle = (job: RallyJob) =>
  IDLE.has(job.kind) || (job.kind === "wrap" && !job.game.wrapUp);

/** What a Captain has to do now, in the order it comes up. */
export function rallyJobs(read: DayRead): RallyJob[] {
  const { now, today, upcoming } = read;
  const jobs = today ? gameJobs(read, today) : [];
  // The next game waits until this one asks for nothing more.
  if (!jobs.every(idle)) return jobs;
  const next = upcoming.find(
    ({ id, startsAt }) => id !== today?.id && startsAt > now,
  );
  if (next)
    jobs.push({
      kind: "week",
      id: `week:${next.id}`,
      place: "next",
      rank: rank("week"),
      until: next.startsAt * 1000,
      game: next,
    });
  return jobs;
}

function gameJobs(read: DayRead, game: DayGame): RallyJob[] {
  const { now, step, minDressed, duties, cues, roll, replied, scored } = read;
  const base = <Kind extends RallyJob["kind"]>(kind: Kind, of = game.id) => ({
    kind,
    id: `${kind}:${of}`,
    place: "next",
    rank: rank(kind),
  });
  const jobs: RallyJob[] = [];
  // The score is known, so the game is over, whatever the clock says.
  const told = scored && now >= game.startsAt;
  if (told || step === "after") {
    if (told || game.wrapUp) jobs.push({ ...base("wrap"), game });
    return jobs;
  }
  const until = game.startsAt * 1000;
  if (now < game.startsAt) {
    const trouble = troubleOf(game, minDressed);
    const missing = goalieMissing(game);
    // The goalie's block carries the line about the others, so it is said once.
    if (missing)
      jobs.push({
        ...base("goalie"),
        until,
        game,
        trouble: trouble ?? { out: [], short: null },
      });
    placementChanges(game).forEach((placement, index) => {
      jobs.push({
        ...base("accepted", `${game.id}:${placement.personId}`),
        rank: rank("accepted") + Math.min(index, 9) / 10,
        until,
        game,
        placement,
      });
    });
    if (trouble && !missing)
      jobs.push({ ...base("trouble"), until, game, trouble });
    const { nudge } = game.standing;
    const people = nudge.people.filter(({ id }) => !replied.has(id));
    const count = nudge.count - (nudge.people.length - people.length);
    if (count > 0 && people.length)
      jobs.push({ ...base("reply"), until, game, people, count });
    const open = duties?.find(
      ({ holder, mayEdit, skipped }) => mayEdit && !holder && !skipped,
    );
    if (open)
      jobs.push({
        ...base("duty", `${game.id}:${open.duty}`),
        until,
        game,
        duty: open.duty,
      });
    const [player] = game.watch;
    if (cues?.length) jobs.push({ ...base("brief"), until, game, cues });
    else if (player && cues !== undefined)
      jobs.push({ ...base("watch"), until, game, player });
  }
  const marking = step === "roll" && roll.total > 0 && roll.missing > 0;
  // Under way the score comes first. The roll call, lineup and announcements stay one press away.
  if (now >= game.startsAt)
    jobs.push({ ...base("ready"), rank: rank("roll") - 1, game, roll });
  if (marking) jobs.push({ ...base("roll"), game, roll });
  else if (now < game.startsAt && !goalieMissing(game))
    jobs.push({ ...base("ready"), until, game, roll });
  return jobs;
}
