import { describe, expect, it } from "vitest";
import config from "../cloudflare.config.ts?raw";
import { LEAGUE_SOURCE_NAMES } from "../src/copy";
import { providerHost } from "../src/team/league/alerts";
import {
  DEFAULT_DAILY_BUDGET,
  DEFAULT_GLOBAL_BUDGET,
  MIN_GAP_MS,
  PROVIDERS,
} from "../src/team/league/feed";
import { playerTarget } from "../src/team/league/matching";
import {
  LEAGUE_SOURCES,
  sourceOf,
  sourceOff,
  unknownSourcesOff,
} from "../src/team/league/sources";
import { khlProvider } from "../src/team/league/sources/khl/khl";
import khlSource from "../src/team/league/sources/khl/khl.ts?raw";
import { leagueName, playerPage } from "../src/team/players";
import { serverSubject } from "../src/team/players-card";

describe("league source registry", () => {
  it("holds the Kraken Hockey League with today's values", () => {
    expect(Object.keys(LEAGUE_SOURCES)).toEqual(["khl"]);
    const khl = sourceOf("khl");
    expect(khl?.id).toBe("khl");
    expect(khl?.name).toBe("Kraken Hockey League");
    expect(LEAGUE_SOURCE_NAMES.khl).toBe("Kraken Hockey League");
    expect(khl?.hosts).toEqual({
      fixed: ["krakenhockeyleague.com", "www.krakenhockeyleague.com"],
      origin: "https://krakenhockeyleague.com",
    });
    expect(khl?.zone).toBe("America/Los_Angeles");
    expect(khl?.politeness.minGapMs).toBe(10_000);
    expect(khl?.politeness.perServerDay).toBe(150);
    expect(khl?.politeness.sourceDay).toBe(2000);
    expect(khl?.scopes.schedule).toEqual([
      "schedule",
      "results",
      "teamIds",
      "logos",
      "rulesFile",
    ]);
    expect(khl?.scopes.full).toContain("sheet");
    expect(khl?.terms.note).not.toBe("");
  });

  it("looks up only registered ids", () => {
    expect(sourceOf("upload")).toBeUndefined();
    expect(sourceOf("toString")).toBeUndefined();
    expect(sourceOf("__proto__")).toBeUndefined();
  });

  it("keeps the names, host, player page, card subject and logo path", () => {
    expect(leagueName("khl")).toBe("Kraken Hockey League");
    expect(leagueName("other")).toBe("League");
    expect(providerHost("khl")).toBe("krakenhockeyleague.com");
    expect(providerHost("other")).toBe("other");
    expect(playerPage("khl", "900001", "12", "5")).toBe(
      "https://krakenhockeyleague.com/player/900001/home/?team=12&season=5",
    );
    expect(playerPage("other", "900001", "12", "5")).toBeNull();
    expect(serverSubject(playerTarget("khl", "9941", "900001"))).toBe(
      "khl.9941.900001",
    );
  });

  it("switches sources off by id from a comma list", () => {
    expect(sourceOff({}, "khl")).toBe(false);
    expect(sourceOff({ LEAGUE_SOURCES_OFF: "" }, "khl")).toBe(false);
    expect(sourceOff({ LEAGUE_SOURCES_OFF: "khl" }, "khl")).toBe(true);
    expect(sourceOff({ LEAGUE_SOURCES_OFF: " ical , khl " }, "khl")).toBe(true);
    expect(sourceOff({ LEAGUE_SOURCES_OFF: "ical" }, "khl")).toBe(false);
  });

  it("matches the off list without case or stray spaces, and names unknown ids", () => {
    expect(sourceOff({ LEAGUE_SOURCES_OFF: "KHL" }, "khl")).toBe(true);
    expect(sourceOff({ LEAGUE_SOURCES_OFF: " Khl ,x" }, "khl")).toBe(true);
    expect(sourceOff({ LEAGUE_SOURCES_OFF: "khl," }, "")).toBe(false);
    expect(sourceOff({ LEAGUE_SOURCES_OFF: "kh1" }, "khl")).toBe(false);
    expect(unknownSourcesOff({})).toEqual([]);
    expect(unknownSourcesOff({ LEAGUE_SOURCES_OFF: "KHL, khl," })).toEqual([]);
    expect(
      unknownSourcesOff({ LEAGUE_SOURCES_OFF: "kh1, KHL ,upload" }),
    ).toEqual(["kh1", "upload"]);
  });

  it("keeps the feed's own copies equal to the descriptor", () => {
    const khl = sourceOf("khl");
    expect(khl?.politeness.minGapMs).toBe(MIN_GAP_MS);
    expect(khl?.politeness.perServerDay).toBe(DEFAULT_DAILY_BUDGET);
    expect(khl?.politeness.sourceDay).toBe(DEFAULT_GLOBAL_BUDGET);
    expect(khl?.hosts).toEqual({
      fixed: PROVIDERS.khl?.hosts,
      origin: PROVIDERS.khl?.origin,
    });
    expect([...khlProvider.capabilities("schedule")]).toEqual(
      khl?.scopes.schedule,
    );
    expect([...khlProvider.capabilities("full")]).toEqual(khl?.scopes.full);
    expect(khlProvider.capabilities("off").size).toBe(0);
  });

  it("keeps the request limits and the host tied to the descriptor", () => {
    const khl = sourceOf("khl");
    const text = (name: string) =>
      new RegExp(`${name}: bindings\\.text<string>\\("(\\d+)"\\)`).exec(
        config,
      )?.[1];
    expect(Number(text("LEAGUE_DAILY_BUDGET"))).toBe(
      khl?.politeness.perServerDay,
    );
    expect(Number(text("LEAGUE_GLOBAL_BUDGET"))).toBe(
      khl?.politeness.sourceDay,
    );
    const host = /const HOST = "([^"]+)"/.exec(khlSource)?.[1];
    expect(khl?.hosts).toEqual({
      fixed: [host, `www.${host}`],
      origin: `https://${host}`,
    });
  });
});
