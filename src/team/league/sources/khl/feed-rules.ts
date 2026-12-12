import type { FeedRules } from "../../source";
import { neverFetched } from "./khl";

/** The KHL pages the feed knows: kinds, what schedule scope may fetch, league-wide pages and the full-scope paths. */
export const khlFeedRules = {
  kinds: [
    "robots",
    "directory",
    "schedule",
    "ticker",
    "logo",
    "rules-file",
    "roster",
    "preview",
    "summary",
    "scoresheet",
    "team-stats",
    "suspensions",
    "player-home",
    "restricted",
    "division",
  ],
  cacheMissing: ["summary", "scoresheet", "team-stats"],
  minimumAgeMs: { suspensions: 3600_000, division: 7 * 24 * 3600_000 },
  schedule: ["robots", "directory", "schedule", "ticker", "logo", "rules-file"],
  leagueWide: [
    "robots",
    "directory",
    "ticker",
    "suspensions",
    "rules-file",
    "restricted",
    "division",
  ],
  neverFetched,
  fullPage(path) {
    if (
      /^\/standings/.test(path) ||
      /^\/team\/\d+\/(?:stats|schedule)/.test(path)
    )
      return "division";
    if (/^\/team\/\d+\/roster/.test(path)) return "roster";
    if (/^\/game\/\d+\/preview/.test(path)) return "preview";
    if (/^\/game\/\d+\/team-stats/.test(path)) return "team-stats";
    if (/^\/game\/\d+/.test(path)) return "summary";
    if (/^\/scoresheet/.test(path)) return "scoresheet";
    if (/^\/suspensions/.test(path)) return "suspensions";
    if (/^\/player-restricted-list/.test(path)) return "restricted";
    if (/^\/player\//.test(path)) return "player-home";
    if (/^\/team\//.test(path)) return "roster";
    return null;
  },
  samples: {
    directory: "/teams/",
    schedule: "/hlm/schedule_export.asp?season=1&team=1",
    ticker: "/hlm/ticker_api.php",
    logo: "/hockey/images/teamlogos100/logo.png",
    roster: "/team/1/roster/?season=1",
    preview: "/game/1/preview",
    summary: "/game/1/summary",
    scoresheet: "/scoresheet-complete/1",
    "team-stats": "/game/1/team-stats",
    suspensions: "/suspensions/?page=1",
    "player-home": "/player/1/home/?team=1&season=1",
    restricted: "/player-restricted-list",
    division: "/team/1/stats/?season=1",
  },
} as const satisfies FeedRules;
