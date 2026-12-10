import type { JobKind } from "../../provider";
import type { JobSpec, LeagueSource } from "../../source";
import { LEAGUE_SOURCES } from "../../sources";
import {
  khlProvider,
  looksLikeKhlCsv,
  parseScheduleCsv,
  parseTicker,
} from "./khl";
import { parseSuspensions } from "./khl-pages";

/** The Kraken Hockey League's runtime: today's KHL plan and parsers behind the source contract. */
export const khlSource: LeagueSource = {
  ...LEAGUE_SOURCES.khl,
  jobsFor(need, ctx) {
    if (ctx.scope === "off") return [];
    // Sync now: the team's schedule check, the ticker, and at full scope its roster.
    const key = `${need.link.teamId}:${need.link.seasonRef}`;
    const jobs: JobSpec[] = [
      {
        kind: "schedule-check",
        key,
        part: "schedule",
        page: "schedule",
        cls: 5,
      },
      {
        kind: "results",
        key,
        part: "ticker",
        page: "ticker",
        cls: 5,
        payload: { step: "ticker" },
        leagueWide: true,
      },
    ];
    if (ctx.scope === "full")
      jobs.push({
        kind: "roster",
        key,
        part: "roster",
        page: "roster",
        cls: 5,
      });
    return jobs;
  },
  request({ kind, payload, page }, { scope }) {
    const plan = khlProvider.plan(
      {
        // A backfill job sends the same game-sheet page, at class 0.
        kind: (kind === "sheet-backfill" ? "game-sheet" : kind) as JobKind,
        seasonRef: payload.seasonRef,
        leagueTeamRef: payload.leagueTeamRef,
        file: payload.file,
        gameRef: payload.gameRef,
        pageNumber: payload.pageNumber,
      },
      { scope },
    );
    // A probe job sends one of the plan's three requests: the season it was planned for.
    if (kind === "season-probe") return plan[(payload.probe ?? 1) - 1] ?? null;
    return plan.find((request) => request.page === page) ?? null;
  },
  parse({ kind, payload, page }, response) {
    if (page === "ticker")
      return { batch: parseTicker(response.body, { seasonRef: "" }) };
    if (kind === "suspensions") {
      const list = parseSuspensions(response.body);
      return {
        batch: {
          coverage: { season: "", complete: list.coverage.complete },
          suspensions: list.suspensions,
          warnings: list.warnings,
        },
      };
    }
    return {
      batch: khlProvider.parse(
        {
          kind:
            kind === "roster" ||
            kind === "logo" ||
            kind === "preview" ||
            kind === "season-probe"
              ? kind
              : "schedule-check",
          seasonRef: payload.seasonRef,
          leagueTeamRef: payload.leagueTeamRef,
          file: payload.file,
          gameRef: payload.gameRef,
        },
        [response],
        {
          seasonRef: payload.seasonRef,
          leagueTeamRef: payload.leagueTeamRef,
          gameRef: payload.gameRef,
        },
      ),
    };
  },
  // A team with no logo file, or a season not on the site yet: settled, not a failure.
  notFound: ({ kind }) =>
    kind === "logo" ? "no image" : kind === "season-probe" ? "no season" : null,
  staging: { prefix: "sheet-pages:" },
  uploads: [
    { id: "khl-csv", detect: looksLikeKhlCsv, parse: parseScheduleCsv },
  ],
};
