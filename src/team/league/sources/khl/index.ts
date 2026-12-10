import type { JobKind, PageKind } from "../../provider";
import type { JobSpec, LeagueSource, SourceJob } from "../../source";
import { LEAGUE_SOURCES } from "../../sources";
import { khlFeedRules } from "./feed-rules";
import {
  khlProvider,
  looksLikeKhlCsv,
  parseScheduleCsv,
  parseTicker,
} from "./khl";
import { parseSuspensions } from "./khl-pages";
import { khlPenaltyClass } from "./penalty-class";
import { KHL_LEAGUE_REF } from "./refs";
import { khlSheet } from "./sheet";

/** The page a KHL job's request reads. */
function pageOf({
  kind,
  payload,
}: Pick<SourceJob, "kind" | "payload">): PageKind {
  if (kind === "roster") return "roster";
  if (kind === "logo") return "logo";
  if (kind === "preview") return "preview";
  if (kind === "results" && payload.step === "ticker") return "ticker";
  if ((kind === "game-sheet" || kind === "sheet-backfill") && payload.page)
    return payload.page;
  if (kind === "suspensions") return "suspensions";
  return "schedule";
}

/** The Kraken Hockey League's runtime: today's KHL plan and parsers behind the source contract. */
export const khlSource: LeagueSource = {
  ...LEAGUE_SOURCES.khl,
  feed: khlFeedRules,
  penaltyClass: khlPenaltyClass,
  identify(input) {
    const named =
      typeof input === "string" ? khlProvider.parseUrl(input) : input;
    const { seasonRef, leagueTeamRef } = named ?? {};
    return seasonRef && leagueTeamRef
      ? { leagueRef: KHL_LEAGUE_REF, seasonRef, leagueTeamRef }
      : null;
  },
  jobsFor(need, ctx) {
    switch (need.kind) {
      case "sync":
        break;
      default: {
        const unknown: never = need.kind;
        void unknown;
        return [];
      }
    }
    if (ctx.scope === "off") return [];
    // Sync now: the team's schedule check, the ticker, and at full scope its roster.
    const key = `${need.link.teamId}:${need.link.seasonRef}`;
    const jobs: JobSpec[] = [
      {
        kind: "schedule-check",
        key,
        part: "schedule",
        cls: 5,
      },
      {
        kind: "results",
        key,
        part: "ticker",
        cls: 5,
        payload: { step: "ticker" },
      },
    ];
    if (ctx.scope === "full")
      jobs.push({
        kind: "roster",
        key,
        part: "roster",
        cls: 5,
      });
    return jobs;
  },
  pageOf: (job) => {
    const page = pageOf(job);
    // The ticker and the suspensions list are read for the whole league.
    return { page, leagueWide: page === "ticker" || page === "suspensions" };
  },
  // KHL pages are public: no secret.
  async request({ kind, payload }, { scope }) {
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
    const page = pageOf({ kind, payload });
    return plan.find((request) => request.page === page) ?? null;
  },
  parse({ kind, payload }, response) {
    // The ticker lists the whole league: no one season's coverage, so it never counts a miss (A16).
    if (pageOf({ kind, payload }) === "ticker")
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
  sheet: khlSheet,
  uploads: [
    { id: "khl-csv", detect: looksLikeKhlCsv, parse: parseScheduleCsv },
  ],
};
