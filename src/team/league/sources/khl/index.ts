import { type JobKind, type PageKind, ROLLING_WINDOW } from "../../provider";
import type { LeagueSource, SourceJob } from "../../source";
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
import { khlJobsFor, khlSeasons } from "./plan";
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
  if (kind === "game-sheet" || kind === "sheet-backfill") {
    const page = payload.page;
    if (page === "summary" || page === "scoresheet" || page === "team-stats")
      return page;
  }
  if (kind === "suspensions") return "suspensions";
  if (kind === "rules-file") return "rules-file";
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
  seasons: khlSeasons,
  jobsFor: khlJobsFor,
  pageOf: (job) => {
    const page = pageOf(job);
    // The ticker, the suspensions list and the rules file are read for the whole league.
    return {
      page,
      leagueWide:
        page === "ticker" || page === "suspensions" || page === "rules-file",
    };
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
        url: payload.url,
      },
      { scope },
    );
    // A probe job sends one of the plan's three requests: the season it was planned for.
    if (kind === "season-probe") return plan[(payload.probe ?? 1) - 1] ?? null;
    const page = pageOf({ kind, payload });
    return plan.find((request) => request.page === page) ?? null;
  },
  parse({ kind, payload }, response) {
    // The ticker lists some games of the whole league: no one season's coverage. A round after a game never counts a
    // miss, whatever page it reads (sync.ts): only a full schedule read can show a game gone (A16).
    if (pageOf({ kind, payload }) === "ticker")
      return {
        batch: parseTicker(response.body, { seasonRef: ROLLING_WINDOW }),
      };
    if (kind === "suspensions") {
      const list = parseSuspensions(response.body);
      return {
        batch: {
          coverage: {
            season: ROLLING_WINDOW,
            complete: list.coverage.complete,
          },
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
    kind === "logo"
      ? "no image"
      : kind === "season-probe"
        ? "no season"
        : kind === "rules-file"
          ? "no file"
          : null,
  sheet: khlSheet,
  uploads: [
    { id: "khl-csv", detect: looksLikeKhlCsv, parse: parseScheduleCsv },
  ],
};
