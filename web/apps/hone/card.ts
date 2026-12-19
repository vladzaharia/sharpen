import { forGame, sampleLabel } from "../../../src/team/coaching/reads";
import type { Finding } from "../../../src/team/coaching/topics";
import type { HoneData } from "../../../src/team/coaching/view";

export function sampleScope(finding: Finding, multiple = true) {
  return [
    multiple && finding.games.length > 0 && sampleLabel(finding),
    finding.unclear > 0 && `${finding.unclear} unclear, excluded`,
  ]
    .filter(Boolean)
    .join(" · ");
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
