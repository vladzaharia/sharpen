import type { Capability, Scope } from "../../provider";
import type { JobSpec, Need, PlanCtx } from "../../source";
import { LEAGUE_SOURCES } from "../../sources";

/** Whether the scope reaches a capability: schedule scope has the schedule pages, full scope the rest. */
const allows = (scope: Scope, capability: Capability) =>
  scope !== "off" &&
  (LEAGUE_SOURCES.khl.scopes[scope] ?? []).includes(capability);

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
