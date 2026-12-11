import { LEAGUE_SOURCE_NAMES } from "../../../../copy";
import type { LeagueSource } from "../../source";
import { DEFAULT_ZONE } from "../../sources";
import { checkLink, guardedFetch, isCalendar } from "./guard";
import { calendarBatch } from "./parse";

const HOUR = 60 * 60 * 1000;
/** The one season a calendar link has (design 5.3). */
export const CAL_SEASON = "cal";
export const ICAL_MAX_BYTES = 512 * 1024;

/**
 * The calendar-feed source: a schedule from a link a person supplies. The link is stored sealed
 * (`link-secret.ts`) and fetched only through `guard`.
 */
export const icalSource: LeagueSource = {
  id: "ical",
  name: LEAGUE_SOURCE_NAMES.ical,
  guard: {
    check: (input, deny) => checkLink(input, false, deny),
    fetch: guardedFetch,
    content: isCalendar,
  },
  link: "calendar-url",
  hosts: { perLink: true },
  zone: DEFAULT_ZONE,
  scopes: { schedule: ["schedule"], full: ["schedule"] },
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
      // A calendar's one season is its schedule: confirming the link reads it at once.
      case "season":
      case "schedule":
      case "sync":
        return [
          {
            kind: "schedule-check",
            key: `${need.link.teamId}:${CAL_SEASON}`,
            cls: 4,
          },
        ];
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
  async request({ payload }, { guildId, secret, linkName }) {
    const url = await secret();
    // The name is keyed per server, so it cannot be compared across servers or guessed from a public link.
    const name = url && linkName ? await linkName(url) : null;
    if (!url || !name) return null;
    return {
      // Per guild and per link: no server is served another's copy, and the URL is not in the key.
      key: `ical:${guildId}:${name}`,
      url,
      page: "schedule",
      accept: "text",
      ttlMs: 6 * HOUR,
      maxBytes: ICAL_MAX_BYTES,
      ...(payload.syncNow ? { bypassTtl: true as const } : {}),
    };
  },
  parse({ payload }, response, { link }) {
    // The clock is the fetch time, not read here.
    const { batch, zone } = calendarBatch(response.body, {
      zone: link.zone,
      ...(link.teamName ? { teamName: link.teamName } : {}),
      leagueTeamRef: payload.leagueTeamRef,
      seasonRef: CAL_SEASON,
      now: response.fetchedAt,
    });
    return { batch, ...(zone ? { link: { zone } } : {}) };
  },
  // A missing calendar is a failure the person should see.
  notFound: () => null,
};
