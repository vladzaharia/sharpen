import { forGame, roleOf, sampleLabel } from "../../../src/team/coaching/reads";
import type { Finding, Metric } from "../../../src/team/coaching/topics";
import type { HoneData } from "../../../src/team/coaching/view";

// Short, countable opportunities for a card. The finding itself spells out
// the visibility rules and shows the clips included in this denominator.
const attempts: Record<Metric, string> = {
  onTime: "entry",
  touch: "wall pass",
  returning: "return",
  change: "line change",
  postSeal: "near-post approach",
  steer: "low rebound",
  goaliePass: "goalie pass",
  scout16: "rim",
  scout17: "loose rebound",
  goalieSet: "release",
  hold: "shot in reach",
  reset: "second shot",
  press1: "exit attempt",
  press2: "exit attempt",
  ownClear: "long clear",
  offside: "entry",
  retrieval: "retrieval",
  finish: "shot attempt",
  support: "retrieval",
  scout0: "breakout",
  scout1: "rush entry",
  scout2: "possession",
  scout3: "play from behind the net",
  scout4: "retrieval",
  scout5: "entry attempt",
  scout6: "loose rebound",
  scout7: "clear attempt",
  scout8: "retrieval",
  scout9: "puck retrieval",
  scout10: "entry attempt",
  scout11: "wide rush",
  scout12: "point reception",
  scout13: "rim",
  scout14: "change of possession",
  scout15: "entry",
};
const plural: Record<string, string> = {
  "goalie pass": "goalie passes",
  "near-post approach": "near-post approaches",
  entry: "entries",
  "wall pass": "wall passes",
  "shot in reach": "shots in reach",
  "rush entry": "rush entries",
  "play from behind the net": "plays from behind the net",
  "wide rush": "wide rushes",
  "change of possession": "changes of possession",
};
export function reviewedUnit({ key, seen }: Pick<Finding, "key" | "seen">) {
  const unit = attempts[key];
  return `reviewed ${seen === 1 ? unit : (plural[unit] ?? `${unit}s`)}`;
}

export function sampleScope(finding: Finding, multiple = true) {
  return [
    multiple && finding.games.length > 0 && sampleLabel(finding),
    finding.unclear > 0 && `${finding.unclear} unclear, excluded`,
  ]
    .filter(Boolean)
    .join(" · ");
}

// Scope the visit to the dated review, leaving the practice preference
// alone. Keep an unfiltered history for accounts without a position.
export function gameReviewPosition(data: HoneData, game: string) {
  const preferred = data.practice?.position ?? data.practice?.usual;
  if (!preferred || data.next?.id === game) return;
  // A scrimmage lives in the skater history even without a personal review.
  if (data.replays?.some((r) => r.game === game && r.kind === "scrimmage"))
    return "skater";
  const self = data.practice.self?.id;
  const recaps = data.reviews?.filter(
    (r) => r.gameId === game && r.personId === self,
  );
  const roles = recaps?.length
    ? recaps.map((r) => r.role)
    : forGame(data.evidence?.personal ?? [], game).map(roleOf);
  return roles.includes(preferred) ? preferred : roles[0];
}

// Only a team finding can supply a cue on the Rally game card.
export function rallyReview(
  { evidence, reviews }: HoneData,
  game: string,
  scoutOnly = false,
) {
  const hasGame = ({ findings }: { findings: Finding[] }) =>
    findings.some((f) => f.games.some((g) => g.id === game && g.seen > 0));
  if (!scoutOnly) {
    const finding = forGame(evidence?.team ?? [], game)[0];
    if (finding) return { section: "team", finding } as const;
    if (
      evidence?.players.some(hasGame) ||
      reviews?.some((r) => r.gameId === game)
    )
      return { section: "players" } as const;
  }
  if (evidence?.scouts.some(hasGame)) return { section: "scouting" } as const;
}
