import type { LeagueSource } from "../../source";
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
  zone: "America/Los_Angeles",
  scopes: { schedule: ["schedule"] },
  politeness: {
    minGapMs: 10_000,
    perServerDay: 24,
    sourceDay: 500,
    perHostDay: 48,
    minIntervalMs: 6 * HOUR,
  },
  auth: { kind: "none" },
  parserVersion: 1,
  botLine:
    "SharpenBot reads the calendar feed a team supplies, to keep its schedule current.",
  terms: {
    basis: "user-supplied",
    note: "A calendar link a server admin supplies; robots.txt obeyed.",
  },
  jobsFor(need, ctx) {
    // One scope: the schedule. Nothing at scope off.
    if (ctx.scope === "off") return [];
    return [
      {
        kind: "schedule-check",
        key: `${need.link.teamId}:${CAL_SEASON}`,
        cls: 4,
      },
    ];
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
    const { batch, zone } = calendarBatch(response.body, {
      zone: link.zone,
      leagueTeamRef: payload.leagueTeamRef,
      seasonRef: CAL_SEASON,
    });
    return { batch, ...(zone ? { link: { zone } } : {}) };
  },
  // A missing calendar is a failure the person should see.
  notFound: () => null,
};
