import { minimum, summaries, validSetup } from "../../training/summary";
import {
  type EvidenceGame,
  type Finding,
  isRisk,
  type Matchup,
  type Metric,
  type ReplayWords,
  type ScoutProfile,
  topics,
} from "./topics";
import type { HoneData, HoneGame, Recap } from "./view";

/** Sorts what a person found not useful after the rest. Nothing else moves. */
export const lastly =
  (last: readonly Metric[] = []) =>
  (a: { key?: Metric }, b: { key?: Metric }) =>
    Number(!!a.key && last.includes(a.key)) -
    Number(!!b.key && last.includes(b.key));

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

export function directGames(match: Matchup) {
  const own = gameDates([
    ...match.findings,
    ...match.units.flatMap((u) => u.findings),
  ]);
  if (!match.meetings?.length) return own;
  const dates = new Map([...match.meetings, ...own].map((g) => [g.id, g]));
  return [...dates.values()].sort((a, b) => b.at - a.at);
}

export function comparisonGames(f: Finding, id?: string) {
  const scope = id
    ? f.games.find((g) => g.id === id)
    : (f.games.find((g) => !g.session && g.seen) ??
      f.games.find((g) => g.seen));
  return f.games.filter((g) => g.session === scope?.session);
}
export function supportGames(f: Finding) {
  const games = comparisonGames(f);
  return topics[f.key].kind === "scout"
    ? games.filter((g) => g.seen > 0)
    : games;
}
/** The thing a habit's count counts, in one or two words. */
export const unitOf = (key: Metric, seen: number) =>
  topics[key].unit[seen === 1 ? 0 : 1];
export function sampleLabel(f: Finding) {
  const group = supportGames(f);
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

function usable({ key, hits, seen }: Pick<Finding, "key" | "hits" | "seen">) {
  return (
    seen > 0 &&
    hits >= 0 &&
    hits <= seen &&
    (hits > 0 || (!isRisk(key) && topics[key].kind !== "scout"))
  );
}

/** A date that can inform a group decision. */
export function competitive(g: Finding["games"][number]) {
  return (
    !g.session &&
    !g.print &&
    !g.clips.some(
      (c) =>
        c.angle !== "rink" ||
        c.print ||
        c.control?.some((w) => w.control === "player"),
    )
  );
}

// Recount only the dates that can inform a group decision. Keep the original
// report intact for date-specific coaching, including sessions and expired film.
function competitiveReads(
  findings: Finding[],
  kind: "own" | "goalie" | "scout",
) {
  return findings.flatMap((f) => {
    if (topics[f.key].kind !== kind) return [];
    const games = f.games.filter(competitive);
    let hits = 0,
      seen = 0,
      unclear = 0;
    for (const g of games) {
      hits += g.hits;
      seen += g.seen;
      unclear += g.unclear;
    }
    if (!usable({ key: f.key, hits, seen })) return [];
    if (
      games.length === f.games.length &&
      hits === f.hits &&
      seen === f.seen &&
      unclear === f.unclear
    )
      return [f];
    return [{ key: f.key, hits, seen, unclear, games }];
  });
}

export function teamReads(
  findings: Finding[],
  position: "goalie" | "skater" = "skater",
): Finding[] {
  return competitiveReads(findings, position === "goalie" ? "goalie" : "own");
}

// The server can distinguish private observations before combining counts.
// On older reports a date that also contains a personal read of the same
// decision cannot be separated safely, even once all its clips have expired.
export function groupFindings(
  report?: NonNullable<HoneData["evidence"]> & { group?: Finding[] },
) {
  if (!report) return [];
  if (report.group) return report.group;
  const personal = [
    ...report.personal,
    ...report.players.flatMap((p) => p.findings),
  ];
  if (!personal.length) return report.team;
  const dates = new Set<string>();
  for (const f of personal)
    for (const g of f.games) dates.add(`${f.key}:${g.id}`);
  return teamReads(
    report.team.map((f) => {
      const games = f.games.filter((g) => !dates.has(`${f.key}:${g.id}`));
      return games.length === f.games.length ? f : { ...f, games };
    }),
  );
}

export function scoutReads(findings: Finding[]) {
  return competitiveReads(findings, "scout");
}

// Keep bench cues and shared film on the common, cross-camera projection.
export function sharedCounters(scout?: ScoutProfile) {
  return scout?.group ?? scout?.findings ?? [];
}

/** Every place on the ice has something to do about a habit. */
export const places = ["forward", "defense", "goalie"] as const;
type Calls = Record<(typeof places)[number], string> & {
  /** Whom the drawn play is for. */
  lead: "forward" | "defense";
};

// A captain can call out the response between shifts, one line for each place.
// Keep the longer explanation, fallback and examples in the report.
export const calls: Record<Extract<Metric, `scout${number}`>, Calls> = {
  scout0: {
    lead: "forward",
    forward: "Let the first forward press. Stay inside the far wing.",
    defense: "Don’t pinch on the far wall. Back up with their wing.",
    goalie: "Top of the crease early. The rush comes up the far side.",
  },
  scout1: {
    lead: "defense",
    forward: "Skate hard back through the middle. Pick up anyone left open.",
    defense: "Match the carrier’s speed. Keep them outside.",
    goalie: "Stay square on the wide drive. Know where the second skater is.",
  },
  scout2: {
    lead: "forward",
    forward: "Slot covered? Close from inside as the pass goes to the point.",
    defense: "Puck goes high? Get between their forward and the net.",
    goalie: "Look around the screen when it goes high. Then get square.",
  },
  scout3: {
    lead: "defense",
    forward: "Get down to the slot. Find an open stick and cover it.",
    defense: "Cover the slot pass. Leave the post to the goalie.",
    goalie: "Seal the near post. Go across only when the pass leaves.",
  },
  scout4: {
    lead: "forward",
    forward: "Look up the boards. Curl below the hash marks and call if open.",
    defense: "Go up the boards to our wing. Both lanes shut? Turn back.",
    goalie: "Talk to your defense. Call out how many are chasing.",
  },
  scout5: {
    lead: "forward",
    forward:
      "Chip softly up the boards only if our wing can follow onside at speed.",
    defense: "Follow the rush up. Be open behind it if we turn back.",
    goalie: "If it’s picked off, come out and get set for the rush.",
  },
  scout6: {
    lead: "defense",
    forward: "Skate right back to the slot. Take the shooter’s stick.",
    defense: "Get inside. Sweep loose rebounds wide. Stop if covered.",
    goalie: "Steer the rebound wide and follow it. Yell if it’s loose.",
  },
  scout7: {
    lead: "forward",
    forward: "Skate back through the middle. Stay open above both defenders.",
    defense: "First one back gets the puck. Partner takes the front.",
    goalie: "Got time? Stop it for your defense. No time? Stay home.",
  },
  scout8: {
    lead: "defense",
    forward: "Center, swing low and show your blade. Wing, stay on the wall.",
    defense: "Look over your shoulder first. Pass low to center if it’s open.",
    goalie: "Tell your defense where the second one is. Stay in your net.",
  },
  scout9: {
    lead: "forward",
    forward:
      "Block the low pass to their center. First forward goes at the puck.",
    defense: "Hold the blue line until their center gets it. Then back up.",
    goalie:
      "Watch their center through the middle. Come out and stay centered.",
  },
  scout10: {
    lead: "defense",
    forward: "Don’t stop at the blue line. Center, take the trailer.",
    defense:
      "As they slow, shorten your pushes. Stay inside and call out the trailer.",
    goalie: "Stop when the carrier slows. Hold your depth until they go again.",
  },
  scout11: {
    lead: "defense",
    forward: "Get back to the high slot. Take the third one in.",
    defense: "Find the far wing. Stay goal side, stick in the passing lane.",
    goalie: "Check the far stick, then back to the puck. Push on the pass.",
  },
  scout12: {
    lead: "forward",
    forward:
      "Close from inside as the pass travels. Stay balanced, stick down.",
    defense: "Tie up the stick in front. Give the goalie a clear look.",
    goalie: "Push out while the pass travels. Be set before the shot.",
  },
  scout13: {
    lead: "defense",
    forward: "Center, hold the front. Far wing, get open for the next pass.",
    defense:
      "Bank it behind the net only if your partner calls and it’s clear.",
    goalie: "Look both ways before you play the rim. Pass to the open stick.",
  },
  scout14: {
    lead: "defense",
    forward: "Lose the puck, turn right away. Come back through the middle.",
    defense:
      "Find the deep wing on every turnover. Stay between them and our net.",
    goalie: "Turnover? Look for the long pass and come out early.",
  },
  scout15: {
    lead: "defense",
    forward: "Don’t stop for the offside. Keep coming back until the whistle.",
    defense: "Keep the carrier in front. Protect the middle until the whistle.",
    goalie:
      "Forget the offside. Stay square to the puck until it’s blown dead.",
  },
  scout16: {
    lead: "forward",
    forward: "Wait inside the far wing when their goalie stops the rim.",
    defense: "Stay at the blue line. Get back if their pass gets through.",
    goalie:
      "Check who’s chasing before you leave the net. Pass only if someone’s open.",
  },
  scout17: {
    lead: "forward",
    forward: "Pass, then cut to open ice in front. Stop if the goalie covers.",
    defense: "Shoot low when the lane is clear. We want the rebound.",
    goalie:
      "Don’t leave rebounds in the middle. Turn your blade and send them wide.",
  },
};

export function callsFor(key: Metric): Calls | undefined {
  return (calls as Partial<Record<Metric, Calls>>)[key];
}

export function benchCall(key: Metric) {
  const own = callsFor(key);
  return own ? own[own.lead] : topics[key].action;
}

// Only a current group projection has had individual decisions removed
// across cameras. Legacy totals cannot supply goalie cues for the bench.
export function staffReads(report: HoneData["evidence"], game?: string) {
  const group = forGame(groupFindings(report), game);
  const ours = teamReads(group);
  const goalie = report?.group && teamReads(group, "goalie")[0];
  if (goalie) ours.splice(1, 0, goalie);
  return ours;
}

export function benchReads(
  report: HoneData["evidence"],
  opponent?: ScoutProfile,
  game?: string,
) {
  const ours = staffReads(report, game);
  const theirs = scoutReads(sharedCounters(opponent));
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

type Shift = Pick<HoneGame, "spot" | "kind" | "role">;

// A published seat informs prep only. It never reclassifies a past shift.
function shiftRole(
  { role, kind, spot }: Shift,
  reads: Finding[],
  own: Recap[],
) {
  if (
    role === null ||
    spot === "Spare" ||
    spot === "Not placed" ||
    spot === "Not playing"
  )
    return;
  if (kind === "scrimmage") return "skater";
  if (role !== undefined)
    return role === "goalie" || role === "skater" ? role : undefined;
  if (spot) {
    if (spot === "Goalie" || spot === "Backup goalie") return "goalie";
    if (
      /^(?:Line|Pair|D pair) [1-9]\d*\b|^(?:Center|(?:Left|Right) (?:D|wing))$/.test(
        spot,
      )
    )
      return "skater";
    return;
  }
  const roles = new Set([...reads.map(roleOf), ...own.map((r) => r.role)]);
  if (roles.size === 1) return [...roles][0];
}

export function firstShift(game: Shift, personal: Finding[], own: Recap[]) {
  const reads = personal.filter(
    (f) => topics[f.key].kind !== "scout" && f.seen > 0,
  );
  const role = shiftRole(game, reads, own);
  return {
    role,
    goalie: role === "goalie",
    focus: reads.find((f) => roleOf(f) === role && usable(f)),
    recap: own.find((r) => r.role === role),
  };
}

// Goalie counters are tied to reviewed situations that have a
// distinct in-net response. The rink comparison still shows the skaters.
export const goalieCounters: Partial<
  Record<Metric, { action: string; drill: number } & ReplayWords>
> = {
  scout7: {
    drill: 50,
    action:
      "Play the rim only if you have time. Check both shoulders first, and know your way back to the net.",
    wrong: "Puck sent deep",
    right: "Look, then leave",
    steps: ["Behind the net", "Stop it", "Flat pass"],
  },
  scout10: {
    drill: 59,
    action:
      "Match the carrier’s speed. Brake as they slow and hold depth until the next push.",
    wrong: "Rush slowed down",
    right: "Stop when they stop",
    steps: ["Back in", "Stop with them", "Go again"],
  },
  scout11: {
    drill: 67,
    action:
      "Check the far stick, then return to the puck. Push across only when the pass leaves the blade.",
    wrong: "Far side open",
    right: "Check the far stick",
    steps: ["Look across", "Back to puck", "Push across"],
  },
  scout12: {
    drill: 65,
    action:
      "Follow the pass up to the point. Move out on the puck line while it travels.",
    wrong: "Shot from high",
    right: "Push out with it",
    steps: ["Puck goes up", "Push out", "Back to post"],
  },
  scout13: {
    drill: 69,
    action:
      "Scan both corners before playing a rim. Look away from the pressure for the open stick.",
    wrong: "Two chasing",
    right: "Look both ways",
    steps: ["Stop it", "Look across", "Flat pass"],
  },
  scout14: {
    drill: 47,
    action:
      "Check the high attacker on a turnover. Set your depth before matching their speed.",
    wrong: "Wing takes off",
    right: "Get out early",
    steps: ["Start out front", "Back in together", "Set at crease"],
  },
  scout16: {
    drill: 69,
    action:
      "Check the forecheck before leaving your crease. Pass only to a visible open stick.",
    wrong: "Goalie came out",
    right: "Pass only if open",
    steps: ["Stop it", "Look across", "Flat pass"],
  },
  scout17: {
    drill: 60,
    action:
      "Track the first contact and angle a loose puck away from the slot.",
    wrong: "Left in front",
    right: "Angle it wide",
    steps: ["Meet it", "Turn the blade", "To the side"],
  },
  scout1: {
    action:
      "Stay square to the puck on wide drives. Scan for the second skater.",
    drill: 29,
    wrong: "Wide drive",
    right: "Stay square",
    steps: ["Line up", "Slide and stop", "Slide back"],
  },
  scout2: {
    action:
      "When the puck goes high, look around the screen and set square to the puck.",
    drill: 48,
    wrong: "Puck went high",
    right: "Look around the screen",
    steps: ["Watch the blade", "Look around", "Square to it"],
  },
  scout3: {
    action:
      "Seal the near post while the carrier stays tight. Track a pass across.",
    drill: 7,
    wrong: "In tight",
    right: "Hold the post",
    steps: ["On the post", "Wait for it", "Across and set"],
  },
  scout6: {
    action:
      "Call loose pucks. Follow the rebound and get back toward the next shooter.",
    drill: 30,
    wrong: "Second chance",
    right: "Follow the rebound",
    steps: ["Square to it", "Steer it wide", "Follow it"],
  },
};

// Use the smallest setup that teaches the read. Two outlet calls need
// separate targets, and the post read needs both passer and receiver.
// The loose-puck clearance has just one active skater.
export function teachingSetup(key: Metric, goalieCounter = false) {
  const topic = topics[key];
  const i = goalieCounter ? goalieCounters[key]?.drill : topic?.drill;
  if (i === undefined || !summaries[i]) return;
  const net = goalieCounter || topic.kind === "goalie";
  const roles =
    key === "press2" || key === "support" || (goalieCounter && key === "scout3")
      ? 3
      : net || key === "scout6"
        ? 1
        : 2;
  const count = Math.max(roles, minimum(i));
  if (validSetup(i, count, net))
    return { i, count, net, detail: `${count}${net ? "g" : "s"}` };
}

/** Tie a small-group practice to the actual matchup and the current unit.
 * Two reasons can point to the same drill. Keep one of each setup, in
 * priority order. A proposed combination is never treated as the roster. */
export function lineDrills(draft: NonNullable<HoneData["draft"]>) {
  if (!Number.isSafeInteger(draft.evidenceVersion)) return [];
  const keys: Metric[] = [];
  if (draft.matchup)
    keys.push(draft.matchup.pressure === "two" ? "press2" : "press1");
  for (const unit of draft.units ?? []) keys.push(unit.key);
  if (draft.alternative && draft.comparison?.review)
    keys.push(draft.comparison.review.key);
  if (draft.alternative)
    for (const unit of draft.comparison?.related ?? []) keys.push(unit.key);
  const offered = new Set<string>();
  return keys.flatMap((key) => {
    if (!["press1", "press2", "retrieval", "support", "finish"].includes(key))
      return [];
    const setup = teachingSetup(key);
    if (!setup || setup.net || setup.count < 2) return [];
    const id = `${setup.i}.${setup.detail}`;
    const summary = summaries[setup.i];
    if (!summary || offered.has(id)) return [];
    offered.add(id);
    return [{ ...setup, key, title: summary.title, cue: topics[key].action }];
  });
}

/** Every route to the upcoming game uses the same announced position.
 * A scrimmage never uses the player's regular position in net. */
export function briefing(
  data: Pick<HoneData, "next" | "reviews" | "evidence"> &
    Partial<Pick<HoneData, "practice" | "hone" | "plus" | "rate">>,
  staff: boolean,
) {
  const { next, evidence, reviews, practice } = data;
  if (!next || data.hone === false || data.plus === false) return;
  const own = practice
    ? reviews?.filter((r) => r.personId === practice.self?.id)
    : reviews;
  const self = staff
    ? undefined
    : firstShift(next, evidence?.personal ?? [], own ?? []);
  if (
    !staff &&
    practice?.position &&
    self?.role &&
    practice.position !== self.role
  )
    return;
  const eligible = next.kind === "game" || next.kind === "playoff";
  const scout =
    eligible && next.opponent && (staff || self?.role)
      ? evidence?.scouts.find((s) => s.id === next.opponent)
      : undefined;
  const against = scoutReads(sharedCounters(scout)).filter(
    (f) => !self?.goalie || goalieCounters[f.key],
  );
  const counter = against[0];
  const team = staff
    ? staffReads(evidence).sort(lastly(data.rate?.last.topics))
    : self?.role === "skater"
      ? teamReads(groupFindings(evidence))
      : self?.goalie && evidence?.group
        ? teamReads(evidence.group, "goalie")
        : [];
  // A member's own decision or recap takes priority over a group cue.
  const focus = staff
    ? (counter ?? team[0])
    : (self?.focus ?? (self?.recap ? undefined : (team[0] ?? counter)));
  const source: "personal" | "team" | "scout" | undefined = !focus
    ? undefined
    : focus === self?.focus
      ? "personal"
      : focus === counter
        ? "scout"
        : "team";
  const cue = focus
    ? self?.goalie && source === "scout"
      ? goalieCounters[focus.key]?.action
      : topics[focus.key].action
    : self?.recap?.plan.before;
  return {
    cue,
    counter,
    focus,
    role: self?.role,
    source,
    team,
    against,
    recap: self?.recap,
  };
}
