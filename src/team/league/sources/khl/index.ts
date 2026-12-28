import { ROLLING_WINDOW } from "../../provider";
import type {
  DirectoryTeam,
  JobSpec,
  LeagueSource,
  SourceJob,
  SourceResult,
} from "../../source";
import { LEAGUE_SOURCES } from "../../sources";
import { pageText } from "../plain";
import { attributes, elements, hasClass, matchAt, startTags } from "../scan";
import { khlFeedRules } from "./feed-rules";
import {
  khlProvider,
  looksLikeKhlCsv,
  PAGE_MAX_BYTES,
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

/** The team list is the largest page read: every team of every season in one menu. */
const DIRECTORY_MAX_BYTES = 1_000_000;

/** What each dropdown holds, for those not headed as the division menu. */
function* seasonMenus(html: string) {
  const betweenThem = /<\/button>\s*(?=<ul\b)/iy;
  const listClose = /<\/ul>/gi;
  let consumed = 0;
  for (const button of startTags(html, "button")) {
    if (button.index < consumed || !hasClass(button.tag, "dropdown-toggle"))
      continue;
    const titleEnd = html.indexOf("<", button.end);
    if (titleEnd < 0) return;
    const close = matchAt(betweenThem, html, titleEnd);
    if (!close) continue;
    const list = titleEnd + close[0].length;
    const tagEnd = html.indexOf(">", list);
    if (tagEnd < 0) return;
    if (!hasClass(html.slice(list, tagEnd + 1), "dropdown-menu")) continue;
    listClose.lastIndex = tagEnd + 1;
    const end = listClose.exec(html);
    if (!end) return;
    consumed = listClose.lastIndex;
    const title = pageText(html.slice(button.end, titleEnd));
    if (/^division\b|^all divisions$/i.test(title)) continue;
    yield html.slice(tagEnd + 1, end.index);
  }
}

/** The season links of one menu: the page each leads to, its season and its text. */
function seasonLinks(menu: string) {
  const target = /^(\/(?:standings\/\d+|suspensions)\/?)\?season=(\d{1,20})$/i;
  const linkClose = /<\/a>/iy;
  const links: { path: string; ref: string; text: string }[] = [];
  for (const { tag, end } of startTags(menu, "a")) {
    const found = attributes(tag, "href")
      .map((href) => target.exec(href))
      .find(Boolean);
    if (!found) continue;
    const textEnd = menu.indexOf("<", end);
    if (textEnd <= end || textEnd - end > 256) continue;
    if (!matchAt(linkClose, menu, textEnd)) continue;
    links.push({
      path: found[1] as string,
      ref: found[2] as string,
      text: menu.slice(end, textEnd),
    });
  }
  return links;
}

/** The seasons menu varies the season. The adjacent division menu varies the standings page. */
export function seasonNames(html: string) {
  const names = new Map<string, string>();
  for (const menu of seasonMenus(html)) {
    const links = seasonLinks(menu);
    if (
      !links.length ||
      links.length > 256 ||
      new Set(links.map((l) => l.path)).size !== 1
    )
      continue;
    for (const { ref, text } of links) {
      const name = pageText(text);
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
        PAGE_MAX_BYTES,
      ] as const)
    : ([
        `division:standings:${seasonRef}:${isRef(standingsRef) ? standingsRef : DIRECTORY_SEED}`,
        `/standings/${isRef(standingsRef) ? standingsRef : DIRECTORY_SEED}/?season=${seasonRef}`,
        PAGE_MAX_BYTES,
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

/** The schedule page of one team, with its results. */
const resultsJob = (leagueTeamRef: string): JobSpec => ({
  kind: "division-stats",
  key: leagueTeamRef,
  part: `results-${leagueTeamRef}`,
  cls: 1,
  payload: { leagueTeamRef, page: "results" },
});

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
      next: [resultsJob(leagueTeamRef)],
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
      maxBytes: DIRECTORY_MAX_BYTES,
    },
    parse(html) {
      const teams = new Map<string, DirectoryTeam>();
      const files = new Map<string, string>();
      // The team menu uses names. Ignore the Home/Roster/Schedule links in the body.
      const hrefAttribute = /\bhref=["']([^"']+)["']/i;
      for (const link of elements(html, "a", (tag) =>
        hrefAttribute.test(tag),
      )) {
        const href = (hrefAttribute.exec(link.tag)?.[1] ?? "").replace(
          ORIGIN,
          "",
        );
        if (!/^\/team\/\d+(?:\/home)?\/?(?:\?|$)/i.test(href)) continue;
        const target = khlProvider.parseUrl(ORIGIN + href);
        const logo = teamLogoFile(link.inner);
        if (logo && target?.leagueTeamRef)
          files.set(target.leagueTeamRef, logo);
        const name = pageText(link.inner);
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
  divisionResults: resultsJob,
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
