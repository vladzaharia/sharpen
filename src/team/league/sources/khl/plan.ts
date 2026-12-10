import type { Capability, Scope } from "../../provider";
import type { JobSpec, Need, PlanCtx, SeasonRule } from "../../source";
import { LEAGUE_SOURCES } from "../../sources";

/** Whether the scope reaches a capability: schedule scope has the schedule pages, full scope the rest. */
const allows = (scope: Scope, capability: Capability) =>
  scope !== "off" &&
  (LEAGUE_SOURCES.khl.scopes[scope] ?? []).includes(capability);

/** The pages of a game sheet, in the order they are asked for. */
const SHEET_PAGES = ["summary", "scoresheet", "team-stats"] as const;

/** KHL seasons are numbered: three after the link's are probed, and a season's place is its leading number (a name with none is 0). */
export const khlSeasons: SeasonRule = {
  probes: 3,
  order: (seasonRef) => Number.parseInt(seasonRef, 10) || 0,
};

/** The Kraken Hockey League's jobs for each need: which jobs it takes and how each is named. When each is due is the engine's (plan.ts). */
export function khlJobsFor(need: Need, ctx: PlanCtx): JobSpec[] {
  const key = `${need.link.teamId}:${need.link.seasonRef}`;
  switch (need.kind) {
    case "season": {
      if (!allows(ctx.scope, "schedule")) return [];
      if (need.probe === undefined)
        return [{ kind: "season-import", key, cls: 5 }];
      // Only numbered seasons have a season after them.
      if (!/^\d+$/.test(need.link.seasonRef)) return [];
      return [
        {
          kind: "season-probe",
          key: `${key}:+${need.probe}`,
          cls: 1,
          payload: { probe: need.probe },
        },
      ];
    }
    case "schedule":
      if (need.window !== "season" || !allows(ctx.scope, "schedule")) return [];
      return [{ kind: "schedule-check", key, cls: need.upcoming ? 5 : 2 }];
    case "results": {
      if (!allows(ctx.scope, "results")) return [];
      const gameId = need.game.id;
      if (need.step === "poll")
        return [
          {
            kind: "results",
            key: gameId,
            part: `t${need.poll ?? 1}`,
            cls: 5,
            payload: { step: "ticker", gameId },
          },
        ];
      if (need.step === "settle")
        return [
          {
            kind: "results",
            key: gameId,
            part: "csv",
            cls: 5,
            payload: { step: "csv", gameId },
            reserve: true,
          },
        ];
      return [
        {
          kind: "results",
          key: gameId,
          part: "late",
          cls: 2,
          payload: { step: "csv", gameId },
        },
      ];
    }
    case "roster":
      return allows(ctx.scope, "roster")
        ? [{ kind: "roster", key, cls: 3 }]
        : [];
    case "logo":
      return allows(ctx.scope, "logos")
        ? [
            {
              kind: "logo",
              key: `${need.link.provider}:${need.link.leagueRef}:${need.teamRef}:${need.file}`,
              cls: 1,
              payload: { leagueTeamRef: need.teamRef, file: need.file },
            },
          ]
        : [];
    case "preview":
      // A preview names both teams of a coming game: it reads the roster's scope.
      return allows(ctx.scope, "roster") && need.game.ref
        ? [
            {
              kind: "preview",
              key: need.game.id,
              cls: 1,
              payload: { gameId: need.game.id, gameRef: need.game.ref },
            },
          ]
        : [];
    case "sheet": {
      if (!allows(ctx.scope, "sheet") || !need.game.ref) return [];
      const { id: gameId, ref: gameRef } = need.game;
      const { round } = need;
      // The final round reads every page, the corrections only the summary, and a backfill is the final round's pages at class 0.
      const pages =
        round === "final" || round === "backfill"
          ? SHEET_PAGES
          : ["summary" as const];
      return pages.map((page) => ({
        kind: round === "backfill" ? "sheet-backfill" : "game-sheet",
        key: gameId,
        part: page,
        cls:
          round === "backfill"
            ? 0
            : round !== "final"
              ? 2
              : page === "team-stats"
                ? 4
                : 5,
        payload: { gameId, gameRef, page, round },
      }));
    }
    case "suspensions":
      return allows(ctx.scope, "suspensions")
        ? [
            {
              kind: "suspensions",
              key: `${need.link.provider}:${need.link.leagueRef}`,
              part: `p${need.page}`,
              cls: need.run === "first" ? 0 : need.run === "warning" ? 2 : 5,
              payload: { pageNumber: need.page, round: need.round },
            },
          ]
        : [];
    case "sync": {
      if (ctx.scope === "off") return [];
      // Sync now: the team's schedule check, the ticker, and at full scope its roster.
      const jobs: JobSpec[] = [
        { kind: "schedule-check", key, part: "schedule", cls: 5 },
        {
          kind: "results",
          key,
          part: "ticker",
          cls: 5,
          payload: { step: "ticker" },
        },
      ];
      if (ctx.scope === "full")
        jobs.push({ kind: "roster", key, part: "roster", cls: 5 });
      return jobs;
    }
    default: {
      const unknown: never = need;
      void unknown;
      return [];
    }
  }
}
