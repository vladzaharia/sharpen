import { sha256Hex } from "../../../../sha256";
import type { LeagueSheetRecord } from "../../provider";
import type { SheetCapability } from "../../source";
import {
  parseScoresheet,
  parseSummary,
  parseTeamStats,
  repeatedGoalieTotals,
  type ScoresheetPage,
  type SummaryPage,
  type TeamStatsPage,
} from "./khl-pages";

/** The pages of one league game as last fetched: what the next fetch is compared with, and what the sheet is built from. */
type Staged = {
  summary?: { hash: string; page: SummaryPage };
  scoresheet?: { hash: string; page: ScoresheetPage };
  teamStats?: { hash: string; page: TeamStatsPage };
};

const hashOf = (text: string) => sha256Hex(new TextEncoder().encode(text));

/** The sheet a league game's staged pages make: statistics from team stats, goals from the summary with the scoresheet's strength. */
function composeSheet(gameRef: string, staged: Staged): LeagueSheetRecord {
  const summary = staged.summary?.page;
  const scoresheet = staged.scoresheet?.page;
  const stats = staged.teamStats?.page;
  const sharedTotals = (side: "home" | "away") =>
    repeatedGoalieTotals(
      (stats?.goalies ?? []).filter((g) => g.side === side),
      summary?.score?.[side === "home" ? "away" : "home"],
    );
  const shared = { home: sharedTotals("home"), away: sharedTotals("away") };
  const strength = (goal: SummaryPage["goals"][number]) =>
    scoresheet?.goals.find(
      (g) =>
        g.side === goal.side &&
        g.period === goal.period &&
        g.clock === goal.clock,
    )?.type ||
    goal.strength ||
    undefined;
  return {
    gameRef,
    sections: {
      goals: !!summary,
      dressed: !!scoresheet,
      stats: !!stats,
      penalties: !!summary,
    },
    complete: stagedComplete(staged),
    teams: summary?.teams ?? [],
    ...(summary?.score ? { score: summary.score } : {}),
    dressed: scoresheet?.dressed ?? [],
    ...(scoresheet?.leftOut && { leftOut: true }),
    players: (stats?.players ?? []).flatMap((p) =>
      p.side
        ? [
            {
              side: p.side,
              playerRef: p.playerRef,
              name: p.name,
              number: p.number,
              goals: p.goals,
              assists: p.assists,
              pim: p.pim,
            },
          ]
        : [],
    ),
    goalies: (stats?.goalies ?? []).flatMap((g) =>
      g.side
        ? [
            {
              side: g.side,
              playerRef: g.playerRef,
              name: g.name,
              number: g.number,
              shotsAgainst: shared[g.side] ? null : g.shotsAgainst,
              goalsAgainst: shared[g.side] ? null : g.goalsAgainst,
              saves: shared[g.side] ? null : g.saves,
              minutes: shared[g.side] ? null : g.minutes,
            },
          ]
        : [],
    ),
    goals: (summary?.goals ?? []).map((goal) => {
      const s = strength(goal);
      return {
        seq: goal.seq,
        side: goal.side,
        period: goal.period,
        clock: goal.clock,
        ...(goal.scorerRef ? { scorerRef: goal.scorerRef } : {}),
        assistRefs: goal.assistRefs,
        ...(s ? { strength: s } : {}),
      };
    }),
    penalties: (summary?.penalties ?? []).map((p) => ({
      seq: p.seq,
      side: p.side,
      playerRef: p.playerRef,
      period: p.period,
      clock: p.clock,
      infraction: p.infraction,
      seconds: p.seconds,
    })),
  };
}

/** Whether every staged page parsed whole and the sheet names who dressed: only then does it say who played. */
function stagedComplete(staged: Staged) {
  return (
    !!staged.summary?.page.coverage.complete &&
    !!staged.teamStats?.page.coverage.complete &&
    (!staged.scoresheet || staged.scoresheet.page.coverage.complete)
  );
}

/** The pages a re-check of the summary asks for again. */
const FOLLOWING = ["scoresheet", "team-stats"] as const;

/** The KHL game sheet: three pages, staged under `sheet-pages:` and composed once the summary and team stats are in. */
export const khlSheet: SheetCapability = {
  prefix: "sheet-pages:",
  stage({ staged: stored, page, body, round, sides }) {
    const staged = { ...(stored as Staged) };
    const hash = hashOf(body);
    let changed = false;
    // A page that does not fully parse is a failed attempt: the throw rolls everything back, so nothing is staged or
    // applied, the job system counts it and retries, and the next attempt parses again even though the hash is unchanged.
    const whole = <T extends { coverage: { complete: boolean } }>(
      parsed: T,
    ): T => {
      if (!parsed.coverage.complete)
        throw new Error(`${page} page did not fully parse`);
      return parsed;
    };
    if (page === "summary") {
      changed =
        staged.summary?.hash !== hash || !staged.summary.page.coverage.complete;
      if (changed) staged.summary = { hash, page: whole(parseSummary(body)) };
    } else if (page === "scoresheet") {
      changed = staged.scoresheet?.hash !== hash;
      if (changed)
        staged.scoresheet = { hash, page: whole(parseScoresheet(body)) };
    } else {
      changed = staged.teamStats?.hash !== hash;
      if (changed)
        staged.teamStats = { hash, page: whole(parseTeamStats(body, sides)) };
    }
    // A "Check again" whose summary changed, or whose other pages were never fetched, asks for them now. A round of the
    // cadence reads only the pages still missing, so it asks for nothing.
    const ask =
      page === "summary" && round.startsWith("again")
        ? FOLLOWING.filter((other) => {
            const have =
              other === "scoresheet" ? staged.scoresheet : staged.teamStats;
            return changed || !have;
          })
        : [];
    return { staged, ask: [...ask] };
  },
  compose: (gameRef, staged) => composeSheet(gameRef, staged as Staged),
  // A page is staged only when it parsed whole, so a section's presence is its page being in.
  have: ({ sections }) => ({
    summary: sections.goals && sections.penalties,
    scoresheet: sections.dressed,
    "team-stats": sections.stats,
  }),
  revive(stored) {
    const { pages = {}, ...sheet } = stored as LeagueSheetRecord & {
      pages?: Partial<Record<"summary" | "scoresheet" | "teamStats", boolean>>;
    };
    // Only a complete sheet is ever held for review.
    return {
      ...sheet,
      sections: {
        goals: !!pages.summary,
        dressed: !!pages.scoresheet,
        stats: !!pages.teamStats,
        penalties: !!pages.summary,
      },
      complete: true,
    };
  },
};
