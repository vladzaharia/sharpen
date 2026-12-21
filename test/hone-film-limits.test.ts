import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/env";
import { replayResponse } from "../src/replay-route";
import { filmLimits } from "../src/team/coaching/film-limits";
import {
  cachedClipCount,
  type ReplayManifest,
  scoutCacheLimit,
} from "../src/team/coaching/replay-format";
import {
  highlightBytes,
  type ReplayHighlight,
  validHighlights,
} from "../src/team/coaching/replay-highlights";

describe("film review limits", () => {
  it("reserves the difference between Medium and Deep for cached cuts", () => {
    expect(filmLimits).toEqual({ quick: 0, medium: 80, deep: 120, own: 384 });
    expect(scoutCacheLimit).toBe(40);
    for (const cachedClips of [1, 20, 21, 39, 40]) {
      expect(cachedClipCount({ cache: true, cachedClips })).toBe(cachedClips);
      expect(cachedClipCount({ cache: false, cachedClips })).toBe(0);
    }
  });

  it("keeps the single-cut legacy fallback only for a missing count", () => {
    expect(cachedClipCount({ cache: true })).toBe(1);
    expect(cachedClipCount({ cache: false })).toBe(0);
    for (const cachedClips of [-1, 0, 1.5, 41, 120, NaN, Infinity])
      expect(cachedClipCount({ cache: true, cachedClips })).toBe(0);
  });
});

describe("private replay highlights", () => {
  const index: ReplayManifest = {
    version: 1,
    seconds: 13200,
    parts: Array.from({ length: 60 }, (_, i) => ({
      start: 12000 + 20 * i,
      seconds: 20,
    })),
  };
  // Exercise five-digit game seconds with all six fractional places.
  const marks: ReplayHighlight[] = Array.from({ length: 385 }, (_, i) => ({
    kind: "takeaway",
    before: 12000.123456 + i * 3,
    at: 12001.123456 + i * 3,
    after: 12002.123456 + i * 3,
  }));
  const full = marks.slice(0, 384);
  const loc = {
    prefix: "replays/limits/",
    seconds: index.seconds,
    fullGame: true,
  } as const;
  const query = new URLSearchParams("highlights=1");
  const path = `${loc.prefix}highlights.json`;

  it("requires an independent check for every marker up to the team limit", () => {
    expect(validHighlights([], index, 0)).toBe(true);
    expect(validHighlights(marks.slice(0, 1), index, 0)).toBe(false);
    expect(validHighlights(marks.slice(0, 193), index, 193)).toBe(true);
    expect(validHighlights(full, index, 383)).toBe(false);
    expect(validHighlights(full, index, 384)).toBe(true);
    expect(validHighlights(full, index)).toBe(true);
    expect(validHighlights(marks, index)).toBe(false);
    for (const checks of [-1, 0.5, 385, NaN, Infinity])
      expect(validHighlights([], index, checks)).toBe(false);
  });

  it("reads a full private sidecar at the byte limit and refuses one extra byte", async () => {
    const bucket = (env as Env).HONE_FILM;
    const padded = JSON.stringify(full).padEnd(64 * 1024);
    expect(new TextEncoder().encode(padded).byteLength).toBe(highlightBytes);
    await bucket.put(`${loc.prefix}index.json`, JSON.stringify(index));
    await bucket.put(path, padded);
    const response = await replayResponse(bucket, loc, query);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual(full);
    await bucket.put(path, `${padded} `);
    const oversized = await replayResponse(bucket, loc, query);
    expect(await oversized.json()).toEqual([]);
  });

  it("withholds every marker from a clip, a scouting window or a replay-only grant", async () => {
    const bucket = (env as Env).HONE_FILM;
    await bucket.put(`${loc.prefix}index.json`, JSON.stringify(index));
    await bucket.put(path, JSON.stringify(full));
    const clip = { prefix: loc.prefix, seconds: loc.seconds };
    const window = { start: 12000, end: 12120 };
    for (const grant of [
      clip,
      { ...clip, window, required: { start: 12050, end: 12070 } },
      { ...loc, replayOnly: true },
    ] as const) {
      const response = await replayResponse(bucket, grant, query);
      expect(response.status).toBe(404);
    }
  });
});
