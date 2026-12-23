import { describe, expect, it } from "vitest";
import config from "../cloudflare.config.ts";
import {
  HOST_ROLES,
  LEGACY_APP_HOSTS,
  productionOrigins,
} from "../src/hosts.ts";

describe("deploy hosts", () => {
  it("lists every app address and its existing install origin, apex first", () => {
    const origins = productionOrigins();
    // These two are bound ahead of their pages and answer 404 until then.
    expect(config.worker.domains).toEqual([
      ...origins.map((origin) => new URL(origin).hostname),
      "guides.sharpen.here",
      "rinks.sharpen.here",
    ]);
    expect(origins).toHaveLength(HOST_ROLES.length + LEGACY_APP_HOSTS.length);
    expect(origins[0]).toBe("https://sharpen.here");
    expect(new Set(origins).size).toBe(origins.length);
    for (const origin of origins.slice(1))
      expect(origin).toMatch(/^https:\/\/[a-z]+\.sharpen\.here$/);
  });
});
