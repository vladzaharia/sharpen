import { describe, expect, it } from "vitest";
import { ADAPTERS, planPack } from "../src/stick-puck/adapters";
import {
  groupKey,
  PACKS,
  packIdOf,
  SEATTLE,
  VANCOUVER,
} from "../src/stick-puck/packs/index";
import { SESSION_KINDS } from "../src/stick-puck/types";
import golden from "./fixtures/stick-puck/seattle-plan.json";
import vancouverGolden from "./fixtures/stick-puck/vancouver-plan.json";

const packs = Object.values(PACKS);

describe("registered packs", () => {
  it("are keyed by their own id", () => {
    for (const [key, pack] of Object.entries(PACKS)) expect(pack.id).toBe(key);
    expect(packIdOf("seattle")).toBe("seattle");
    expect(packIdOf("vancouver")).toBe("vancouver");
    expect(packIdOf("toString")).toBeUndefined();
    expect(packIdOf(null)).toBeUndefined();
  });

  it("keep rink ids unique across all packs and well formed", () => {
    const ids = packs.flatMap((pack) => pack.rinks.map((r) => r.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]{1,40}$/);
  });

  it("resolve every rink region", () => {
    for (const pack of packs) {
      const regions = (pack.regions ?? []).map((r) => r.id);
      expect(new Set(regions).size).toBe(regions.length);
      for (const rink of pack.rinks)
        if (rink.region !== undefined) expect(regions).toContain(rink.region);
    }
  });

  it("link rinks over https", () => {
    for (const pack of packs)
      for (const rink of pack.rinks)
        for (const url of [rink.url, rink.dropInUrl])
          if (url !== undefined) expect(new URL(url).protocol).toBe("https:");
  });

  it("give every source a config its adapter accepts", () => {
    for (const pack of packs)
      for (const rink of pack.rinks)
        for (const config of [rink.source, rink.dropIn])
          if (config) {
            expect(Object.keys(ADAPTERS)).toContain(config.adapter);
            expect(ADAPTERS[config.adapter].isConfig(config)).toBe(true);
          }
  });

  it("keep group keys unique per kind", () => {
    for (const pack of packs) {
      const keys = pack.groups.map(groupKey);
      expect(new Set(keys).size).toBe(keys.length);
      for (const kind of SESSION_KINDS) expect(pack.never[kind]).toBeDefined();
    }
  });

  it("use a valid time zone and a positive budget", () => {
    for (const pack of packs) {
      expect(
        () => new Intl.DateTimeFormat("en", { timeZone: pack.timeZone }),
      ).not.toThrow();
      expect(Number.isInteger(pack.dailyBudget)).toBe(true);
      expect(pack.dailyBudget).toBeGreaterThan(0);
    }
  });
});

describe("Seattle plan", () => {
  it("requests what it requested before the registry", () => {
    const plan = planPack(SEATTLE, { from: "2026-12-14", to: "2026-12-27" });
    expect(JSON.parse(JSON.stringify(plan))).toEqual(golden);
  });
});

describe("Vancouver plan", () => {
  it("requests what the stored plan holds", () => {
    const plan = planPack(VANCOUVER, { from: "2026-12-14", to: "2026-12-27" });
    expect(JSON.parse(JSON.stringify(plan))).toEqual(vancouverGolden);
  });
});
