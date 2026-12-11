// Before this source is registered (L10b), all of this must be true (review of L10a):
// 1. link.zone is applied (#93, jobs.ts drops it when a batch exists): only on the first fetch, while the zone is
//    the untouched default, so a later X-WR-TIMEZONE never overrides an admin. That first fetch parses with the
//    feed's zone (or re-parses) before applying, or the first batch is written in Los Angeles time and moves on
//    the next sync. A later zone edit re-derives the stored wall clocks or forces a full re-apply.
// 2. Applying reads run.zone (L03a: the team's source row, else the descriptor); that row's zone is set and edited by L10b.
// 3. The link supplies the team's name (parse gets teamName; without it "at" summaries are never games and the
//    batch names the team by its ref), and a game whose side is unknown is handled by every reader of games.home.
// 4. `ical` joins the descriptor and registry so icalSource types as LeagueSource without the Omit wrapper.
// 5. Fetch rules 5.4 (SSRF, redirects, content type) and the secret storage exist. None is in L10a.
import type { LeagueSource } from "../../source";
import { DEFAULT_ZONE } from "../../sources";
import { sha256Hex } from "../../util";
import { calendarBatch } from "./parse";

const HOUR = 60 * 60 * 1000;
/** The one season a calendar link has (design 5.3). */
export const CAL_SEASON = "cal";
export const ICAL_MAX_BYTES = 512 * 1024;

/**
 * The calendar-feed source: a schedule from a link a person supplies. It is not in `LEAGUE_SOURCES` or
 * `SOURCE_RUNTIMES`, so no server can select it; tests reach it by import. Its id and name join the registry
 * and `src/copy.ts` with the link storage and fetch rules (L10b).
 */
export const icalSource: Omit<LeagueSource, "id" | "name"> & {
  id: "ical";
  name: string;
} = {
  id: "ical",
  name: "Calendar",
  link: "calendar-url",
  hosts: { perLink: true },
  zone: DEFAULT_ZONE,
  scopes: { schedule: ["schedule"] },
  politeness: {
    minGapMs: 10_000,
    perServerDay: 24,
    sourceDay: 500,
    perHostDay: 48,
    minIntervalMs: 6 * HOUR,
  },
  auth: { kind: "none" },
  // A calendar has no results or sheets: the schedule only, once a day.
  cadence: {
    refresh: { every: "day", hour: 6 },
    preGame: null,
    postGame: null,
  },
  parserVersion: 1,
  botLine:
    "SharpenBot reads the calendar feed a team supplies, to keep its schedule current.",
  terms: {
    basis: "user-supplied",
    note: "A calendar link a server admin supplies; robots.txt obeyed.",
  },
  feed: {
    kinds: ["robots", "schedule"],
    schedule: ["robots", "schedule"],
    leagueWide: ["robots"],
    neverFetched: () => false,
    samples: {},
  },
  jobsFor(need, ctx) {
    // One scope: the schedule. Nothing at scope off.
    if (ctx.scope === "off") return [];
    switch (need.kind) {
      case "schedule":
      case "sync":
        return [
          {
            kind: "schedule-check",
            key: `${need.link.teamId}:${CAL_SEASON}`,
            cls: 4,
          },
        ];
      case "season":
      case "post":
      case "roster":
      case "logo":
      case "preview":
      case "sheet":
      case "suspensions":
      case "rules":
      case "division":
        return [];
      default: {
        const unreachable: never = need;
        return unreachable;
      }
    }
  },
  pageOf: () => ({ page: "schedule", leagueWide: false }),
  async request({ payload }, { guildId, secret }) {
    const url = await secret();
    if (!url) return null;
    return {
      // Per guild and per link: no server is served another's copy, and the URL is not in the key.
      key: `ical:${guildId}:${sha256Hex(new TextEncoder().encode(url))}`,
      url,
      page: "schedule",
      accept: "text",
      ttlMs: 6 * HOUR,
      maxBytes: ICAL_MAX_BYTES,
      ...(payload.syncNow ? { bypassTtl: true as const } : {}),
    };
  },
  parse({ payload }, response, { link }) {
    // The link carries no team name yet (L10b); the clock is the fetch time, not read here.
    const { batch, zone } = calendarBatch(response.body, {
      zone: link.zone,
      leagueTeamRef: payload.leagueTeamRef,
      seasonRef: CAL_SEASON,
      now: response.fetchedAt,
    });
    return { batch, ...(zone ? { link: { zone } } : {}) };
  },
  // A missing calendar is a failure the person should see.
  notFound: () => null,
};
