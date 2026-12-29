import type { ReactNode } from "react";
import { REVIEWS } from "../../../../src/copy";
import { clock, dayLabel } from "../../../../src/core/game-clock";
import type { PracticePerson } from "../../../../src/team/coaching/practice-api";
import {
  type DateRow,
  directGames,
  gameDates,
  goalieCounters,
  groupFindings,
  sharedCounters,
} from "../../../../src/team/coaching/reads";
import {
  shirtColors,
  validColor,
} from "../../../../src/team/coaching/replay-print";
import { linkedSession } from "../../../../src/team/coaching/skating-review";
import type { RouteKind } from "../../../../src/team/coaching/study-skating";
import type {
  Finding,
  Metric,
  ScoutProfile,
} from "../../../../src/team/coaching/topics";
import type { HoneData, Recap } from "../../../../src/team/coaching/view";
import type { Visit } from "../data";
import type { DrillChoice } from "../practice/session";

export {
  benchReads,
  count,
  type DateRow,
  directGames,
  firstShift,
  forGame,
  gameDates,
  roleOf,
} from "../../../../src/team/coaching/reads";

type Dispute = { action: "dispute"; game: string; version: string };
export type PersonalGame = DateRow & { version: string };

export type PlayerReplay = {
  page: "scrimmages" | "replays";
  game: string;
  at: number;
  detail?: string;
  playerView?: true;
  /** Open the drawing tool here, for this player's clip. */
  draw?: { player: string; clip: string };
};

// The game ID must still resolve in this viewer's private replay list.
// A report never grants a movie or associates a sweater across dates.
export function playerReplay(
  data: HoneData,
  staff: boolean,
  game: string,
  recap?: Recap,
): PlayerReplay | undefined {
  if (!data.hone || !data.plus) return;
  const available = data.replays?.filter((r) => r.game === game);
  if (available?.length === 1 && available[0])
    return { page: "replays", game: available[0].id, at: 0, playerView: true };
  if (!recap || recap.gameId !== game) return;
  const session = linkedSession({ data, staff }, recap);
  if (session)
    return {
      page: "scrimmages",
      game: session.date,
      at: 0,
      detail: String(recap.number),
      playerView: true,
    };
}
export type ReviewProps = {
  data: HoneData;
  staff: boolean;
  /** The team's own color. */
  color?: string;
  logo?: string | null;
  start: "prep" | "review" | "scouting" | "matchups" | "team" | "players";
  opponentRef?: string;
  prep?: { phase?: number; key?: Metric };
  move?: RouteKind;
  choice?: ObservationChoice;
  game?: string;
  player?: string;
  example?: FilmExample;
  reports?: {
    positions?: ReactNode;
    picker: ReactNode;
    team?: string;
    goalies: boolean;
    readings: Finding[];
    reviews: Recap[];
    /** The drill for a skill that film showed, or the next one of the skill being built. */
    drill?: (focus?: Finding) => ReactNode;
    /** The recording that was asked for is not there. */
    gone?: boolean;
    /** Set by the review surface: the other pages about the same film. */
    links?: { name: string; coaching?: boolean; go: () => void }[];
  };
  busy?: boolean;
  /** No signal: nothing that saves is offered. */
  offline?: boolean;
  onBack: () => void;
  resume?: ReviewReturn;
  openVisit?: (visit: Visit, from: ReviewReturn) => void;
  practice: (
    drill: number,
    detail: string | undefined,
    from: ReviewReturn,
    run?: true,
  ) => void;
  clip: (id: string, signal: AbortSignal) => Promise<Blob>;
  dispute: (request: Dispute) => Promise<boolean>;
  /** The server this team belongs to. */
  guild?: string;
  /** Sends a player a clip and its words. */
  tell?: (
    body: object,
    requestId: string,
    says: {
      failed: (message: string, trouble?: unknown, error?: Error) => void;
    },
  ) => Promise<boolean>;
};

export type Subject =
  | { kind: "personal" }
  | { kind: "team"; group?: true }
  | { kind: "player"; id: string }
  | {
      kind: "scout";
      id: string;
      goalie?: boolean;
      direct?: boolean;
      group?: true;
    }
  | { kind: "matchup"; id: string; unit?: string[] };

export type Page =
  | { name: "prep"; phase?: number; key?: Metric | null }
  | { name: "review"; player?: string; game?: string; move?: RouteKind }
  | { name: "team"; game?: string; key?: Metric | null }
  | { name: "players" | "scouting" | "matchups"; game?: string }
  | {
      name: "opponent";
      id: string;
      game?: string;
      key?: Metric | null;
      lead?: Metric;
      /** Opened for "How they play". */
      habits?: boolean;
    }
  | {
      name: "meeting";
      game: string;
      /** The club whose habits are shown. */
      club?: string;
      reads?: Record<string, Metric | null>;
    }
  | {
      name: "match";
      id: string;
      game?: string;
      key?: Metric;
      /** The skaters of the line that is chosen. */
      line?: string[];
      counter?: Metric | null;
      other?: Metric | null;
    }
  | {
      name: "film";
      subject: Subject;
      key: Metric;
      game?: string;
      watch?: string;
    };

export type FilmExample = Extract<Page, { name: "film" }>;

export type ObservationChoice = { spacing?: string; teamNote?: string };
export type ReviewVisit = {
  page: Page;
  top: number;
  focus?: number;
  choice?: ObservationChoice;
};
export type ReviewReturn = {
  scope: string;
  history: readonly ReviewVisit[];
  current: ReviewVisit;
};

export type Surface = Pick<
  ReviewProps,
  "data" | "staff" | "color" | "logo" | "tell" | "guild"
> & {
  busy?: boolean;
  reports?: ReviewProps["reports"];
  observations?: {
    choice?: ObservationChoice;
    choose: (change: ObservationChoice) => void;
  };
  skating?: { move?: RouteKind; choose: (move: RouteKind) => void };
  visit?: (target: Visit) => void;
  replay?: (visit: PlayerReplay) => void;
  learn?: (detail: string) => void;
  /** Opens a drill; with `run` it starts at once. */
  practice: (drill: number, detail?: string, run?: true) => void;
  /** Takes a drill into the plan and opens it. */
  work?: { disabled: boolean; add: (choice: DrillChoice) => void };
  open: (page: Page) => void;
  select: (page: Page, choice?: ObservationChoice) => void;
  /** Leaves a page without adding it to the way back. */
  stepOut?: (to: Page) => void;
  report: (game: string) => (() => void) | undefined;
  /** The game whose jersey was reported as wrong on this visit. */
  reported?: string;
};

export function reviewScope({
  data,
  staff,
  start,
  opponentRef,
  game,
  player,
  example,
  reports,
  prep,
  move,
}: ReviewProps) {
  return JSON.stringify([
    data.team,
    data.practice.self?.id,
    staff,
    start,
    opponentRef,
    game,
    player,
    data.hone && data.plus,
    example,
    prep?.phase,
    prep?.key,
    move,
    reports?.goalies,
  ]);
}

// An omitted game is the overall review. Returning from a drill must never
// turn it into a specific game or replay a one-time clip request.
export function returnPage(page: Page): Page {
  if (page.name !== "film") return page;
  const { subject, key, game } = page;
  return { name: "film", subject, key, game };
}

export function personalGame(
  data: HoneData,
  id?: string,
): PersonalGame | undefined {
  const me = data.practice.self?.id;
  if (!data.hone || !data.plus || !me || !data.reviewVersions) return;
  const reviews = data.reviews?.filter((r) => r.personId === me);
  const dates = gameDates(data.evidence?.personal ?? [], reviews);
  const date = id === undefined ? dates[0] : dates.find((g) => g.id === id);
  if (!date) return;
  const version = data.reviewVersions[date.id];
  if (typeof version !== "string" || !version) return;
  return { ...date, version };
}

export function disputeRequest(
  pending: PersonalGame,
  current: PersonalGame | undefined,
): Dispute | undefined {
  if (pending.id !== current?.id || pending.version !== current.version) return;
  return { action: "dispute", game: pending.id, version: pending.version };
}

export function observationTime(seconds: number) {
  const s = Math.floor(Math.abs(seconds));
  return `${seconds < 0 ? "−" : ""}${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function person(data: HoneData, id: string): PracticePerson | undefined {
  const player = data.practice.roster.find((p) => p.id === id);
  if (player) return player;
  const review = data.reviews?.find((r) => r.personId === id);
  if (review?.name) return { id, name: review.name };
}

// Resolve only this person's dated assignments. Clip sightings can expire
// independently and the same number can belong to either sweater.
export function reviewJersey(
  dates: DateRow[],
  findings: Finding[],
  reviews: Recap[],
  roster?: string,
) {
  const games = findings.flatMap((f) => f.games);
  let common: { number: string; color?: string } | undefined;
  for (const { id } of dates) {
    const rows = games.filter((g) => g.id === id);
    const prints = rows.flatMap((g) => (g.print ? [g.print] : []));
    const numbers = new Set(prints.map((p) => p.number));
    for (const r of reviews) if (r.gameId === id) numbers.add(r.number);
    const colors = new Set(
      prints.flatMap((p) => (validColor(p.color) ? [p.color] : [])),
    );
    if (numbers.size > 1 || colors.size > 1) return;
    const [n] = numbers;
    const [code] = colors;
    const number =
      n != null ? String(n) : rows.some((g) => g.session) ? undefined : roster;
    const color = code != null ? shirtColors[code] : undefined;
    if (
      !number ||
      (common && (common.number !== number || common.color !== color))
    )
      return;
    common = { number, color };
  }
  return common;
}

export function unitName(data: HoneData, ids: string[]) {
  const names = ids.map((id) => person(data, id)?.name);
  return names.every(Boolean) ? names.join(", ") : undefined;
}

export function scout(data: HoneData, id: string) {
  return data.evidence?.scouts.find((s) => s.id === id);
}

export function skatingOf(data: HoneData, id: string) {
  return data.evidence?.skating?.find((s) => s.id === id);
}

/** What the report says of how they skate. That no film of theirs exists says
 * nothing beside habits that were seen on film. */
export function shownSkating(data: HoneData, id: string) {
  const report = skatingOf(data, id);
  return report?.state === "no_film" && scout(data, id) ? undefined : report;
}

/** What the division's scores say of one club. */
export const strengthOf = (data: HoneData, id: string) =>
  data.evidence?.strength?.teams.find((t) => t.id === id);

/** Every club there is a report of: by its habits, by how it skates, or by its scores. */
export function clubs(data: HoneData) {
  const scouts = data.evidence?.scouts ?? [];
  // Without film figures the report has no name; the schedule does.
  const scheduled = (id: string) =>
    [data.next, data.last].find((g) => g?.opponent === id)?.title;
  const alone = new Map(
    (data.evidence?.skating ?? []).map((s) => [
      s.id,
      s.state === "figures" ? s.name : scheduled(s.id),
    ]),
  );
  for (const { id } of data.evidence?.strength?.teams ?? [])
    if (!alone.get(id)) alone.set(id, scheduled(id));
  return [
    ...scouts.map((side) => ({ id: side.id, name: side.name, side })),
    ...[...alone].flatMap(([id, name]) =>
      !name || scouts.some((side) => side.id === id)
        ? []
        : [{ id, name, side: undefined }],
    ),
  ];
}

export function matchup(data: HoneData, id: string) {
  return data.evidence?.matchups.find((m) => m.id === id);
}

// Navigation holds identifiers only. Resolve all names, observations and clip
// permissions from the current response when the roster or evidence changes.
export function resolve(data: HoneData, subject: Subject) {
  const e = data.evidence;
  switch (subject.kind) {
    case "personal":
      return {
        title: data.practice.self?.name ?? REVIEWS,
        findings: e?.personal,
      };
    case "team":
      return {
        title: data.name,
        findings: subject.group ? groupFindings(e) : e?.team,
      };
    case "player":
      return {
        title: person(data, subject.id)?.name,
        findings: e?.players.find((p) => p.id === subject.id)?.findings,
      };
    case "scout": {
      const side = scout(data, subject.id);
      return {
        title: side?.name,
        findings: subject.group
          ? sharedCounters(side)
          : subject.direct
            ? counterFindings(data, subject.id)
            : side?.findings,
      };
    }
    case "matchup": {
      const match = matchup(data, subject.id);
      const { unit } = subject;
      if (!unit)
        return {
          title: match && `${data.name} vs ${match.name}`,
          findings: match?.findings,
        };
      const group = match?.units.find(
        (u) =>
          u.players.length === unit.length &&
          u.players.every((id) => unit.includes(id)),
      );
      return { title: unitName(data, unit), findings: group?.findings };
    }
  }
}

export function meetings(scouts: ScoutProfile[]) {
  const list = new Map<string, DateRow & { sides: ScoutProfile[] }>();
  for (const side of scouts)
    for (const date of gameDates(side.findings)) {
      const row = list.get(date.id) ?? { ...date, sides: [] };
      row.sides.push(side);
      list.set(date.id, row);
    }
  return [...list.values()].sort((a, b) => b.at - a.at);
}

// Restrict both the counter and its film room to head-to-head meetings.
export function counterFindings(data: HoneData, id: string) {
  const match = matchup(data, id);
  const opponent = scout(data, id);
  if (!match || !opponent) return [];
  const direct = new Set(directGames(match).map((d) => d.id));
  return opponent.findings.flatMap((f) => {
    const games = f.games.filter((g) => direct.has(g.id));
    if (!games.some((g) => g.seen > 0)) return [];
    const total = games.reduce(
      (sum, g) => ({
        hits: sum.hits + g.hits,
        seen: sum.seen + g.seen,
        unclear: sum.unclear + g.unclear,
      }),
      { hits: 0, seen: 0, unclear: 0 },
    );
    return [{ ...f, ...total, games }];
  });
}

export function counter(key: Metric, subject: Subject) {
  return subject.kind === "scout" && subject.goalie
    ? goalieCounters[key]
    : undefined;
}

/** "Sun Dec 13": the short name of each game's day, with the time when one day had two. */
export function gameDays(starts: number[]) {
  const now = Date.now() / 1000;
  const days = [...new Set(starts)].map((at) => dayLabel(at, now));
  return (at: number) => {
    const day = dayLabel(at, now);
    return days.filter((d) => d === day).length > 1
      ? `${clock(at)}, ${day}`
      : day;
  };
}
