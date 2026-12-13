import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { MODULE_IDS } from "../src/core/module-registry";
import { officeAccess } from "../src/core/office";
import type { Attempt, SyncSource } from "../src/sync-history";
import {
  directoryQuery,
  officeHomeQuery,
  retireProfileReads,
  syncHistoryQuery,
} from "./client";
import { syncOverview, syncStatus } from "./office-home";

const origin = "https://sharpen.example";
vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example" });
});
const manager = {
  guild: "one",
  manager: true,
  operator: false,
  administrator: false,
  scheduler: true,
  enabledModules: MODULE_IDS,
};
const solo = { ...manager, manager: false, operator: true };
const scheduler = { ...solo, operator: false };

describe("Front Office queries", () => {
  it("enables only allowed reads and separates roles, servers, modules and People filters", () => {
    expect(officeAccess(scheduler)).toEqual({
      home: false,
      server: false,
      people: false,
      teams: false,
      sharpening: false,
      sessions: true,
      ice: false,
    });
    expect(officeAccess(solo)).toMatchObject({
      home: true,
      people: true,
      server: false,
      teams: false,
      sharpening: true,
    });
    expect(officeAccess(manager)).toMatchObject({
      home: true,
      people: true,
      server: true,
      teams: true,
      sharpening: false,
      ice: false,
    });
    expect(officeAccess({ ...manager, administrator: true })).toHaveProperty(
      "ice",
      true,
    );
    expect(officeAccess({ ...manager, enabledModules: [] })).toMatchObject({
      home: true,
      server: true,
      people: false,
      sessions: false,
    });
    for (const blocked of [
      scheduler,
      { ...manager, guild: "" },
      { ...solo, enabledModules: [] },
    ]) {
      expect(officeHomeQuery(blocked).enabled).toBe(false);
      expect(syncHistoryQuery(blocked).enabled).toBe(false);
    }
    expect(officeHomeQuery(solo).enabled).toBe(true);
    expect(syncHistoryQuery(solo).enabled).toBe(false);
    expect(syncHistoryQuery(manager).enabled).toBe(true);
    const key = officeHomeQuery(manager).queryKey;
    for (const scope of [
      solo,
      { ...manager, guild: "two" },
      { ...manager, enabledModules: [] },
      { ...manager, administrator: true },
    ]) {
      expect(officeHomeQuery(scope).queryKey).not.toEqual(key);
      expect(syncHistoryQuery(scope).queryKey).not.toEqual(
        syncHistoryQuery(manager).queryKey,
      );
    }
    expect(directoryQuery("one", "J", 100, true).queryKey).not.toEqual(
      directoryQuery("one", "J", 100).queryKey,
    );
  });
  it("requests separate scoped payloads and clears both on revoked grants", async () => {
    vi.stubGlobal("location", { origin });
    const read = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ registered: 2 }))
      .mockResolvedValueOnce(Response.json([]))
      .mockResolvedValueOnce(Response.json({ profiles: [] }))
      .mockResolvedValueOnce(Response.json({ profiles: [] }));
    const client = new QueryClient();
    const home = officeHomeQuery(manager);
    const sync = syncHistoryQuery(manager);
    const filtered = directoryQuery(manager.guild, "A & B", 100, true);
    const all = directoryQuery(manager.guild);
    try {
      await client.fetchQuery(home);
      await client.fetchQuery(sync);
      await client.fetchQuery(filtered);
      await client.fetchQuery(all);
      expect(
        read.mock.calls.map(([input, init]) => {
          const url = new URL(String(input));
          expect(new Headers(init?.headers).get("X-Sharpen-Guild")).toBe(
            manager.guild,
          );
          expect(init?.signal).toBeDefined();
          return [url.pathname, Object.fromEntries(url.searchParams)];
        }),
      ).toEqual([
        ["/api/settings", { guild: "one", home: "1" }],
        ["/api/settings", { guild: "one", sync: "1" }],
        [
          "/api/profiles",
          { guild: "one", registered: "1", q: "A & B", offset: "100" },
        ],
        ["/api/profiles", { guild: "one", offset: "0" }],
      ]);
      expect(client.getQueryData(home.queryKey)).toEqual({ registered: 2 });
      retireProfileReads(client, manager.guild, "grants");
      for (const { queryKey } of [home, sync, filtered, all])
        expect(client.getQueryData(queryKey)).toBeUndefined();
    } finally {
      client.clear();
    }
  });
});

const source = (id: string, ...outcomes: Attempt["outcome"][]): SyncSource => ({
  id,
  name: "Same name",
  task: "Members",
  attempts: outcomes.map((outcome, i) => ({
    id: String(i),
    at: 1000 - i * i,
    outcome,
  })),
});
describe("Sync history", () => {
  it("counts only the latest failure in each distinct source and task", () => {
    const pending = source("retry", "Retrying", "Failed");
    const pendingAttempt = pending.attempts[0];
    if (pendingAttempt) pendingAttempt.retryAt = 2000;
    const result = syncOverview([
      source("first", "Failed", "Failed"),
      source("second", "Updated", "Skipped", "Failed"),
      source("third", "Skipped", "Failed"),
      source("fourth", "Updated", "Updated", "Failed"),
      pending,
      source("empty"),
      { ...source("offline", "Failed"), unavailable: true },
    ]);
    expect(result.failed).toBe(1);
    expect(result.unavailable).toBe(1);
    expect(result.sources.map((s) => s.status)).toEqual([
      "Failed",
      "Recovered",
      "Skipped",
      "Updated",
      "Retrying",
      "No sync yet",
      "Unavailable",
    ]);
    expect(result.sources.find((s) => s.id === "retry")?.latest?.retryAt).toBe(
      2000,
    );
    expect(result.sources.at(-1)?.latest).toBeUndefined();
    expect(syncStatus(source("retry", "Updated", "Retrying"))).toBe(
      "Recovered",
    );
  });
  it("orders only the newest ten actual attempts oldest first and preserves the complete history", () => {
    const feed = source(
      "feed",
      "Failed",
      ...Array<Attempt["outcome"]>(11).fill("Updated"),
    );
    const before = structuredClone(feed);
    const trace = syncOverview([feed]).sources[0];
    expect(trace?.attempts).toEqual(before.attempts.slice(0, 10).reverse());
    expect(trace?.latest).toEqual(before.attempts[0]);
    expect(feed).toEqual(before);
  });
});
