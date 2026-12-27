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
  target: (seasonRef, probe) => String(Number(seasonRef) + probe),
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
    case "post": {
      const { game, round, missing } = need;
      const gameId = game.id;
      // The first evening's reads: a film order waits for what they bring.
      const soon = ["h1", "h2", "h3"].includes(round);
      // Nothing is posted for a game whose score is not in: the score first, from the ticker for 1 to 12 hours and from
      // the schedule file after (the ticker's window rolls off), then the sheet pages.
      if (missing.includes("score")) {
        if (!allows(ctx.scope, "results")) return [];
        return [
          {
            kind: "results",
            key: `${gameId}:${game.endsAt}`,
            cls: soon ? 5 : round === "h12" ? 4 : 2,
            payload: {
              step: soon || round === "h12" ? "ticker" : "csv",
              gameId,
            },
            ...(round === "h1" ? { reserve: true as const } : {}),
          },
        ];
      }
      if (!allows(ctx.scope, "sheet") || !game.ref) return [];
      const pages = SHEET_PAGES.filter((page) => missing.includes(page));
      return pages.map((page) => ({
        kind: "game-sheet" as const,
        key: gameId,
        part: page,
        cls: soon ? (page === "team-stats" ? 4 : 5) : round === "h12" ? 4 : 2,
        payload: { gameId, gameRef: game.ref, page, round },
      }));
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
      // A backfill reads the three pages at class 0.
      return SHEET_PAGES.map((page) => ({
        kind: "sheet-backfill" as const,
        key: gameId,
        part: page,
        cls: 0,
        payload: { gameId, gameRef, page, round: need.round },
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
    case "rules":
      return allows(ctx.scope, "rulesFile")
        ? [
            {
              kind: "rules-file",
              key: `${need.link.provider}:${need.link.leagueRef}`,
              cls: 1,
              payload: { url: need.url },
            },
          ]
        : [];
    case "division":
      return allows(ctx.scope, "divisionStats")
        ? [
            {
              kind: "division-stats",
              key: `${need.link.provider}:${need.link.leagueRef}:${need.link.seasonRef}:${need.divisionRef}`,
              cls: 1,
            },
          ]
        : [];
    case "sync": {
      if (ctx.scope === "off") return [];
      if (need.again) {
        const { game, round, missing } = need.again;
        if (!allows(ctx.scope, "sheet") || !game.ref) return [];
        const gameRef = game.ref;
        // The summary is read again whatever is in (a corrected sheet); the pages still missing come with it.
        return SHEET_PAGES.filter(
          (page) => page === "summary" || missing.includes(page),
        ).map((page) => ({
          kind: "game-sheet" as const,
          key: game.id,
          part: page,
          cls: 4,
          payload: { gameId: game.id, gameRef, page, round },
        }));
      }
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
