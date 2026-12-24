import { forGame, roleOf, sampleLabel } from "../../../src/team/coaching/reads";
import type { Finding } from "../../../src/team/coaching/topics";
import type { HoneData } from "../../../src/team/coaching/view";

export function sampleScope(finding: Finding, multiple = true) {
  return multiple && finding.games.length > 0 ? sampleLabel(finding) : "";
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
