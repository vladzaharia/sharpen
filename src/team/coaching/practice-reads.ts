import { clock, dayLabel, monthDay } from "../../core/game-clock";
import type { Position } from "../../training/platform";
import { validSetup } from "../../training/summary";
import { viewerFirst } from "../viewer-first";
import {
  comparisonGames,
  firstShift,
  forGame,
  gameDates,
  groupFindings,
  lastly,
  roleOf,
  teachingSetup,
  teamReads,
} from "./reads";
import { reviewHistory } from "./review-summary";
import { type Finding, isRisk, type Metric, topics } from "./topics";
import type { HoneData, Recap } from "./view";

// An explicit preference controls personal coaching. It never assigns
// a lineup spot or changes a C/A’s team view.
export function trainingPosition(data: HoneData, staff: boolean) {
  if (staff) return "skater";
  const { next, practice, reviews = [], evidence } = data;
  const film = data.plus && data.hone;
  if (film && practice.position) return practice.position;
  if (film && practice.usual) return practice.usual;
  const own = film
    ? reviews.filter((r) => r.personId === practice.self?.id)
    : [];
  const personal = (film && evidence?.personal) || [];
  const upcoming = next && firstShift(next, personal, own).role;
  if (upcoming) return upcoming;
  const latest = own.reduce<Recap | undefined>(
    (last, r) => (!last || last.startsAt < r.startsAt ? r : last),
    undefined,
  );
  if (latest) return latest.role;
  const date = gameDates(personal)[0];
  const reads = forGame(personal, date?.id);
  return reads.length && reads.every((f) => roleOf(f) === "goalie")
    ? "goalie"
    : "skater";
}

// Work on a fresh projection of the authorized data. Leave the cache,
// schedule and original observations intact when switching or following
// a link to a particular position.
export function positionView<T extends HoneData>(
  data: T,
  staff: boolean,
  override?: Position,
): T {
  if (staff || !data.hone || !data.plus) return data;
  const position = override ?? data.practice.position ?? data.practice.usual;
  // Accounts with neither a preference nor a registered position retain
  // their full history until they choose a view.
  if (!position) return data;
  const goalie = position === "goalie";
  const { practice, learning, evidence } = data;
  const match = (f: Finding) => roleOf(f) === position;
  const cards = learning?.cards.filter((c) => c.role === position);
  return {
    ...data,
    practice: {
      ...practice,
      position,
      priorities: practice.priorities.filter((i) => validSetup(i, 3, goalie)),
    },
    evidence: evidence && {
      ...evidence,
      personal: evidence.personal.filter(match),
      team: evidence.team.filter(match),
      group: groupFindings(evidence).filter(match),
      ...(goalie && { times: undefined, matchups: [] }),
    },
    reviews: data.reviews?.filter((r) => r.role === position),
    ...(goalie && {
      scrimmages: undefined,
      replays: data.replays?.filter((r) => r.kind !== "scrimmage"),
    }),
    learning: learning &&
      cards && {
        ...learning,
        cards,
        personal: cards.some((c) => c.id === learning.personal?.id)
          ? learning.personal
          : undefined,
        team: cards.some((c) => c.id === learning.team?.id)
          ? learning.team
          : undefined,
        recap:
          learning.recap?.card.role === position ? learning.recap : undefined,
      },
  };
}

export type PracticeSubject =
  { kind: "team" | "personal" } | { kind: "player"; id: string };

// Only look for material the player can open from the other review view.
// A roster position alone does not mean this player appeared in a recording.
export function hasReview(data: HoneData, position: Position) {
  if (!data.hone || !data.plus) return false;
  const view = positionView(data, false, position);
  if (
    position === "skater" &&
    (view.scrimmages?.sessions.length ||
      view.replays?.some((r) => r.kind === "scrimmage" || r.sessionId))
  )
    return true;
  return (
    profiles(
      { ...view, reviews: reviewHistory(view, false) },
      false,
      position === "goalie",
    ).length > 0
  );
}

type Profile = {
  subject: PracticeSubject;
  label: string;
  findings: Finding[];
  reviews: Recap[];
};

// Always rebuild choices from the authorized view. A roster seat by itself
// says nothing about whether someone was in net for a particular recording.
export function profiles(
  data: HoneData,
  staff: boolean,
  goalies = false,
): Profile[] {
  if (!data.plus || !data.hone) return [];
  const { practice, evidence: e, reviews: history = [] } = data;
  const result: Profile[] = [];
  function add(
    subject: PracticeSubject,
    label: string,
    findings: Finding[] = [],
    reviews: Recap[] = [],
  ) {
    const reads = findings.filter(
      (f) =>
        f.seen > 0 &&
        topics[f.key].kind !== "scout" &&
        (!goalies || roleOf(f) === "goalie"),
    );
    const recent = reviews.filter((r) => !goalies || r.role === "goalie");
    if (reads.length || recent.length)
      result.push({ subject, label, findings: reads, reviews: recent });
  }
  if (!staff) {
    add(
      { kind: "personal" },
      "My game",
      e?.personal,
      history.filter((r) => r.personId === practice.self?.id),
    );
  }
  const group = groupFindings(e);
  add(
    { kind: "team" },
    data.name,
    goalies || (!staff && practice.position === "goalie")
      ? teamReads(group, "goalie")
      : teamReads(group),
  );
  if (!staff) return result;
  const known = new Set([
    ...(e?.players ?? []).map((p) => p.id),
    ...history.map((r) => r.personId),
  ]);
  for (const id of viewerFirst([...known], (id) => id === practice.self?.id)) {
    const person = practice.roster.find((p) => p.id === id);
    const reviews = history.filter((r) => r.personId === id);
    const name = person?.name || reviews[0]?.name;
    if (!name) continue;
    const label = person?.number ? `${name} · #${person.number}` : name;
    add(
      { kind: "player", id },
      label,
      e?.players.find((p) => p.id === id)?.findings,
      reviews,
    );
  }
  const names = result.map((p) => p.label);
  return result.map((p, i) =>
    names.indexOf(p.label) === names.lastIndexOf(p.label)
      ? p
      : {
          ...p,
          label: `${p.label} (${names.slice(0, i + 1).filter((n) => n === p.label).length})`,
        },
  );
}
export function profileKey(p: Profile) {
  return p.subject.kind === "player"
    ? `player-${p.subject.id}`
    : p.subject.kind;
}

export function clipSources(data: HoneData, staff: boolean) {
  if (!data.plus || !data.hone) return [];
  const sources: {
    id: string;
    label: string;
    subject: PracticeSubject | { kind: "scout"; id: string };
    findings: NonNullable<typeof data.evidence>["team"];
    reviews?: typeof data.reviews;
  }[] = profiles(data, staff).map((p) => ({ ...p, id: profileKey(p) }));
  if (staff)
    for (const scout of data.evidence?.scouts ?? []) {
      sources.push({
        id: `scout-${scout.id}`,
        label: scout.name,
        subject: { kind: "scout", id: scout.id },
        findings: scout.findings,
      });
    }
  return sources.filter((p) =>
    p.findings.some((f) => f.games.some((g) => g.clips.length > 0)),
  );
}
// A tournament can have two games against the same opponent on one day.
// Keep a single date compact. A second faceoff adds the time to both rows.
export function recordingDates(starts: number[], zone?: string) {
  const now = Date.now() / 1000;
  const days = new Map<number, string>();
  const counts = new Map<string, number>();
  for (const at of starts) {
    if (days.has(at)) continue;
    const day = dayLabel(at, now, zone);
    days.set(at, day);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  return (at: number) => {
    const day = days.get(at) ?? dayLabel(at, now, zone);
    return (counts.get(day) ?? 0) > 1
      ? `${clock(at, zone)} · ${monthDay(at, now, zone)}`
      : day;
  };
}

export function sample(p: Profile, game?: string) {
  const dates = gameDates(p.findings, p.reviews);
  const date = dates.find((d) => d.id === game);
  if (game && !date) return { dates, date, findings: [], recap: undefined };
  const findings = forGame(p.findings, date?.id);
  const recap = date
    ? p.reviews.find((r) => r.gameId === date.id)
    : p.reviews[0];
  return { dates, date, findings, recap };
}

// Preserve the evidence service's sample weighting. When dates are narrowed
// prioritize the reads with a visible alternative over a perfect sample.
export function lessons(findings: Finding[], last?: readonly Metric[]) {
  const later = lastly(last);
  return findings
    .flatMap((f) => {
      const setup = teachingSetup(f.key);
      if (!setup || !f.seen || topics[f.key].kind === "scout") return [];
      const missed = isRisk(f.key) ? f.hits : f.seen - f.hits;
      return [{ f, setup, missed }];
    })
    .sort(
      (a, b) => later(a.f, b.f) || Number(b.missed > 0) - Number(a.missed > 0),
    );
}

// Prefer the missed decision. A successful rep can still teach the same
// skill, but a safe clear or entry can never illustrate a risk that expired.
export function decisionExample(f: Finding, game?: string) {
  const positive = isRisk(f.key) || topics[f.key].kind === "scout";
  const group = game
    ? f.games.filter((g) => g.id === game)
    : comparisonGames(f);
  for (const matched of positive ? [true] : [false, true]) {
    for (const row of group) {
      if (!row.seen || (matched ? !row.hits : row.hits >= row.seen)) continue;
      const clip = row.clips.find(
        (c) =>
          !c.out &&
          c.matched === matched &&
          (c.angle === "rink" || roleOf(f) === "goalie"),
      );
      if (clip) return { row, clip };
    }
  }
}

export function exampleFor(f: Finding) {
  const match = decisionExample(f);
  if (match) return { game: match.row.id, watch: match.clip.id };
}
