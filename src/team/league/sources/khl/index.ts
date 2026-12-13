import { ROLLING_WINDOW } from "../../provider";
import type {
  DirectoryTeam,
  LeagueSource,
  SourceJob,
  SourceResult,
} from "../../source";
import { LEAGUE_SOURCES } from "../../sources";
import { htmlText } from "../../util";
import { khlFeedRules } from "./feed-rules";
import {
  khlProvider,
  looksLikeKhlCsv,
  parseScheduleCsv,
  parseTicker,
} from "./khl";
import {
  khlDivisionNeighbours,
  khlDivisionRank,
  parseDivisionDirectory,
  parseDivisionResults,
  parseDivisionStandings,
  parseTeamSeasonStats,
} from "./khl-division";
import { parseSuspensions, teamLogoFile } from "./khl-pages";
import { khlPenaltyClass } from "./penalty-class";
import { khlJobsFor, khlSeasons } from "./plan";
import { KHL_LEAGUE_REF } from "./refs";
import { khlSheet } from "./sheet";

/** The seasons menu varies the season. The adjacent division menu varies the standings page. */
export function seasonNames(html: string) {
  const names = new Map<string, string>();
  for (const menu of html.matchAll(
    /<button\b[^>]*class="[^"]*\bdropdown-toggle\b[^"]*"[^>]*>([^<]*)<\/button>\s*<ul\b[^>]*class="[^"]*\bdropdown-menu\b[^"]*"[^>]*>([\s\S]*?)<\/ul>/gi,
  )) {
    if (/^division\b|^all divisions$/i.test(htmlText(menu[1] ?? ""))) continue;
    const links = [
      ...(menu[2] ?? "").matchAll(
        /<a\b[^>]*href="(\/(?:standings\/\d+|suspensions)\/?)\?season=(\d{1,20})"[^>]*>([^<]{1,256})<\/a>/gi,
      ),
    ];
    if (
      !links.length ||
      links.length > 256 ||
      new Set(links.map((l) => l[1])).size !== 1
    )
      continue;
    for (const [, , ref, text] of links) {
      const name = htmlText(text ?? "");
      if (
        !ref ||
        !name ||
        name.length > 80 ||
        /[<>\p{C}]|:\/\/|www\./iu.test(name)
      )
        continue;
      if (names.size < 256 || names.has(ref))
        names.set(ref, names.has(ref) && names.get(ref) !== name ? "" : name);
    }
  }
  return Object.fromEntries([...names].filter(([, name]) => name));
}

const DAY = 24 * 3600 * 1000;
const ORIGIN = "https://krakenhockeyleague.com";
/**
 * A division standings page kept as the first page of a season's read. No page the source reads for a team links to a
 * division's standings page by id, and every standings page lists all divisions, so any one serves; ids hold across seasons.
 */
const DIRECTORY_SEED = "5033";
const isRef = (value: string | undefined): value is string =>
  value !== undefined && /^\d+$/.test(value);

/**
 * The pages of one division's read, in order: the division's standings page (its teams and their games played, and the menu
 * of every division's standings page, which the engine keeps so later weeks go straight here), then the season stats page of
 * each team that has played and its schedule of results. A team with no games is not asked for. A season whose menu is not stored yet starts at the seed
 * standings page: 2 + 2N pages for the first division, 1 + 2N for each later one and for each later week.
 */
function divisionRequest({ payload }: Pick<SourceJob, "payload">) {
  const { seasonRef, leagueTeamRef, standingsRef } = payload;
  if (!isRef(seasonRef)) return null;
  const teamPage = payload.page === "results" ? "schedule" : "stats";
  const [key, path, maxBytes] = isRef(leagueTeamRef)
    ? ([
        `division:${teamPage}:${seasonRef}:${leagueTeamRef}`,
        `/team/${leagueTeamRef}/${teamPage}/?season=${seasonRef}`,
        1_000_000,
      ] as const)
    : ([
        `division:standings:${seasonRef}:${isRef(standingsRef) ? standingsRef : DIRECTORY_SEED}`,
        `/standings/${isRef(standingsRef) ? standingsRef : DIRECTORY_SEED}/?season=${seasonRef}`,
        1_000_000,
      ] as const);
  return {
    key: `khl:${key}`,
    url: `${ORIGIN}${path}`,
    page: "division" as const,
    accept: "html" as const,
    ttlMs: 7 * DAY,
    maxBytes,
  };
}

/** What one page of a division read gives: the division's own record, and the page after it. */
function divisionParse(
  { payload }: Pick<SourceJob, "payload">,
  html: string,
): SourceResult {
  const divisionRef = payload.divisionRef ?? "";
  const { leagueTeamRef, standingsRef, seasonRef } = payload;
  const coverage = { season: seasonRef, complete: true };
  if (leagueTeamRef && payload.page === "results") {
    const { results, warnings } = parseDivisionResults(html, leagueTeamRef);
    return {
      batch: {
        coverage: { ...coverage, complete: !warnings.length },
        warnings,
        division: { divisionRef, results },
      },
    };
  }
  if (leagueTeamRef) {
    const stats = parseTeamSeasonStats(html, leagueTeamRef);
    return {
      batch: {
        coverage: {
          ...coverage,
          complete: stats.found && !stats.warnings.length,
        },
        warnings: stats.warnings,
        division: {
          divisionRef,
          teams: [leagueTeamRef],
          skaters: stats.skaters,
          goalies: stats.goalies,
        },
      },
      next: [
        {
          kind: "division-stats",
          key: leagueTeamRef,
          part: `results-${leagueTeamRef}`,
          cls: 1,
          payload: { leagueTeamRef, page: "results" },
        },
      ],
    };
  }
  if (standingsRef) {
    const standings = parseDivisionStandings(html);
    const named = standings.divisionRef === divisionRef;
    const teams = named ? standings.teams : [];
    const warnings = named
      ? standings.warnings
      : [...standings.warnings, "standings: not the division asked for"];
    return {
      batch: {
        coverage: { ...coverage, complete: named && !warnings.length },
        warnings,
        // A team with no games has no rows to keep: it is listed with none.
        division: {
          divisionRef,
          teams: teams.filter((t) => !t.played).map((t) => t.leagueTeamRef),
          directory: parseDivisionDirectory(html),
        },
      },
      next: teams
        .filter((team) => team.played)
        .map((team) => ({
          kind: "division-stats" as const,
          key: team.leagueTeamRef,
          part: `t${team.leagueTeamRef}`,
          cls: 1 as const,
          payload: { leagueTeamRef: team.leagueTeamRef },
        })),
    };
  }
  const directory = parseDivisionDirectory(html);
  const id = directory.find((d) => d.divisionRef === divisionRef)?.standingsRef;
  return {
    batch: {
      coverage: { ...coverage, complete: id !== undefined },
      warnings: id ? [] : ["standings: division not listed"],
      division: { divisionRef, directory },
    },
    next: id
      ? [
          {
            kind: "division-stats" as const,
            key: id,
            part: "standings",
            cls: 1 as const,
            payload: { standingsRef: id },
          },
        ]
      : [],
  };
}

/** The page a KHL job's request reads. */
function pageOf({
  kind,
  payload,
}: Pick<SourceJob, "kind" | "payload">): (typeof khlFeedRules.kinds)[number] {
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
  if (kind === "division-stats") return "division";
  return "schedule";
}

/** The Kraken Hockey League's runtime: today's KHL plan and parsers behind the source contract. */
export const khlSource: LeagueSource = {
  ...LEAGUE_SOURCES.khl,
  feed: khlFeedRules,
  directory: {
    request: {
      key: "khl:directory",
      page: "directory",
      url: `${ORIGIN}/teams/`,
      accept: "html",
      ttlMs: DAY * 1000,
      maxBytes: 2_000_000,
    },
    parse(html) {
      const teams = new Map<string, DirectoryTeam>();
      const files = new Map<string, string>();
      // The team menu uses names. Ignore the Home/Roster/Schedule links in the body.
      for (const match of html.matchAll(
        /<a\b[^>]*?\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      )) {
        const href = (match[1] ?? "").replace(ORIGIN, "");
        if (!/^\/team\/\d+(?:\/home)?\/?(?:\?|$)/i.test(href)) continue;
        const target = khlProvider.parseUrl(ORIGIN + href);
        const logo = teamLogoFile(match[2] ?? "");
        if (logo && target?.leagueTeamRef)
          files.set(target.leagueTeamRef, logo);
        const name = htmlText(match[2] ?? "");
        if (
          !target?.leagueTeamRef ||
          !name ||
          name.length > 80 ||
          /^home$/i.test(name)
        )
          continue;
        teams.set(target.leagueTeamRef, {
          name,
          leagueTeamRef: target.leagueTeamRef,
          seasonRef: target.seasonRef ?? "",
        });
      }
      for (const [id, file] of files) {
        const team = teams.get(id);
        if (team) team.logoFile = file;
      }
      return [...teams.values()];
    },
  },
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
    // The ticker, the suspensions list, the rules file and the division stats are read for the whole league.
    return {
      page,
      leagueWide:
        page === "ticker" ||
        page === "suspensions" ||
        page === "rules-file" ||
        page === "division",
    };
  },
  divisionStats: true,
  divisionNeighbours: khlDivisionNeighbours,
  divisionRank: khlDivisionRank,
  // KHL pages are public: no secret.
  async request({ kind, payload }, { scope }) {
    if (kind === "division-stats")
      return scope === "full" ? divisionRequest({ payload }) : null;
    const plan = khlProvider.plan(
      {
        // A backfill job sends the same game-sheet page, at class 0.
        kind: kind === "sheet-backfill" ? "game-sheet" : kind,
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
    if (kind === "division-stats") {
      const result = divisionParse({ payload }, response.body);
      if (!payload.leagueTeamRef)
        result.seasonNames = seasonNames(response.body);
      return result;
    }
    if (kind === "suspensions") {
      const list = parseSuspensions(response.body);
      return {
        seasonNames: seasonNames(response.body),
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
