import { summaries, validSetup } from "../../training/summary";
import {
  type EvidenceGame,
  type Finding,
  type Metric,
  type ScoutProfile,
  topics,
} from "./topics";
import type { HoneData, HoneGame, Recap } from "./view";

export type DateRow = Pick<EvidenceGame, "id" | "at" | "title">;

export function gameDates(findings: Finding[], reviews: Recap[] = []) {
  const dates = new Map<string, DateRow>();
  for (const finding of findings)
    for (const { id, at, title } of finding.games)
      dates.set(id, { id, at, title });
  for (const review of reviews)
    dates.set(review.gameId, {
      id: review.gameId,
      at: review.startsAt,
      title: review.title,
    });
  return [...dates.values()].sort((a, b) => b.at - a.at);
}

export function comparisonGames(f: Finding, id?: string) {
  const scope = id
    ? f.games.find((g) => g.id === id)
    : (f.games.find((g) => !g.session && g.seen) ??
      f.games.find((g) => g.seen));
  return f.games.filter((g) => g.session === scope?.session);
}
export function sampleLabel(f: Finding) {
  const group = comparisonGames(f);
  const unit = group[0]?.session ?? "game";
  return `${group.length} ${unit}${group.length === 1 ? "" : "s"}`;
}

// A retained clip is an example. Its presence or expiry never changes either count.
export function forGame(findings: Finding[], game?: string): Finding[] {
  if (!game) return findings;
  return findings.flatMap(({ key, games }) => {
    const row = games.find((g) => g.id === game);
    if (!row?.seen) return [];
    return [
      {
        key,
        hits: row.hits,
        seen: row.seen,
        unclear: row.unclear,
        games: [row],
      },
    ];
  });
}

export function count(value: Pick<Finding, "hits" | "seen">) {
  return `${value.hits} of ${value.seen}`;
}

// Use team and opponent observations only. A captain's own coaching and the
// players' private reports never supply a bench cue.
export function benchReads(team: Finding[], opponent?: ScoutProfile) {
  const ours = team.filter((f) => topics[f.key].kind === "own" && f.seen > 0);
  const theirs =
    opponent?.findings.filter(
      (f) => topics[f.key].kind === "scout" && f.hits > 0,
    ) ?? [];
  const result: {
    subject: { kind: "team" } | { kind: "scout"; id: string };
    finding: Finding;
  }[] = [];
  for (let i = 0; i < Math.max(ours.length, theirs.length); i++) {
    const away = theirs[i],
      home = ours[i];
    if (away && opponent)
      result.push({
        subject: { kind: "scout", id: opponent.id },
        finding: away,
      });
    if (home) result.push({ subject: { kind: "team" }, finding: home });
    if (result.length >= 5) break;
  }
  return result.slice(0, 5);
}

export function roleOf(finding: Finding) {
  return topics[finding.key].kind === "goalie" ? "goalie" : "skater";
}

// A published seat informs prep only. It never reclassifies a past shift.
export function firstShift(
  game: Pick<HoneGame, "spot" | "kind" | "role">,
  personal: Finding[],
  own: Recap[],
) {
  const roles = new Set([...personal.map(roleOf), ...own.map((r) => r.role)]);
  const role =
    game.role === null ||
    game.spot === "Spare" ||
    game.spot === "Not placed" ||
    game.spot === "Not playing"
      ? undefined
      : game.kind === "scrimmage"
        ? "skater"
        : (game.role ??
          (game.spot
            ? game.spot === "Goalie" || game.spot === "Backup goalie"
              ? "goalie"
              : "skater"
            : roles.size === 1
              ? [...roles][0]
              : undefined));
  return {
    role,
    goalie: role === "goalie",
    focus: personal.find((f) => roleOf(f) === role),
    recap: own.find((r) => r.role === role),
  };
}

// Goalie counters are tied to the four reviewed situations that have a
// distinct in-net response. The rink comparison still shows the skaters.
export const goalieCounters: Partial<
  Record<Metric, { action: string; drill: number }>
> = {
  scout1: {
    action:
      "Stay square to the puck on wide drives. Scan for the second skater.",
    drill: 29,
  },
  scout2: {
    action:
      "When the puck goes high, find a view through traffic and set to the shot.",
    drill: 28,
  },
  scout3: {
    action:
      "Seal the near post while the carrier stays tight. Track a pass across.",
    drill: 7,
  },
  scout6: {
    action:
      "Call loose pucks. Follow the rebound and recover toward the next threat.",
    drill: 30,
  },
};

// A wall outlet against two needs a third skater. The near-post
// counter needs a goalie, a passer and a receiver. Use the same setup
// for the bench, clip history and a player's practice link.
export function teachingSetup(key: Metric, goalieCounter = false) {
  const topic = topics[key];
  const i = goalieCounter ? goalieCounters[key]?.drill : topic.drill;
  if (i === undefined) return;
  const drill = summaries[i];
  if (!drill) return;
  const net = goalieCounter || topic.kind === "goalie";
  const count =
    key === "press2" || key === "support" || (goalieCounter && key === "scout3")
      ? 3
      : Math.max(net ? 1 : 2, drill.min);
  if (validSetup(i, count, net))
    return { i, count, net, detail: `${count}${net ? "g" : "s"}` };
}

/** Every route to the upcoming game uses the same announced position.
 * A scrimmage never uses the player's regular position in net. */
export function briefing(
  data: Pick<HoneData, "next" | "reviews" | "evidence">,
  staff: boolean,
) {
  const { next, evidence, reviews } = data;
  if (!next) return;
  const self = firstShift(next, evidence?.personal ?? [], reviews ?? []);
  const eligible = next.kind === "game" || next.kind === "playoff";
  const scout = eligible
    ? evidence?.scouts.find((s) => s.id === next.opponent)
    : undefined;
  const counter = scout?.findings.find(
    (f) => staff || !self.goalie || goalieCounters[f.key],
  );
  const team = evidence?.team[0];
  // The player's first shift on the card follows the same order as game prep.
  // An individual report takes priority over general opponent tendencies.
  let focus = self.focus;
  if (staff) focus = counter ?? team;
  else if (self.role && !focus && !self.recap)
    focus = self.role === "skater" ? (team ?? counter) : counter;
  const cue = focus
    ? ((!staff && self.goalie
        ? goalieCounters[focus.key]?.action
        : undefined) ?? topics[focus.key].action)
    : !staff
      ? self.recap?.plan.before
      : undefined;
  return { cue, counter, focus, role: staff ? undefined : self.role };
}
