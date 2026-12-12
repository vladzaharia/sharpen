import { describe, expect, it } from "vitest";
import config from "../cloudflare.config.ts";
import { HOST_ROLES, productionOrigins } from "../src/hosts.ts";

describe("deploy hosts", () => {
  it("lists one https origin per role, apex first", () => {
    const origins = productionOrigins();
    expect(config.worker.domains).toEqual(
      origins.map((origin) => new URL(origin).hostname),
    );
    expect(origins).toHaveLength(HOST_ROLES.length);
    expect(origins[0]).toBe("https://sharpen.here");
    expect(new Set(origins).size).toBe(origins.length);
    for (const origin of origins.slice(1))
      expect(origin).toMatch(/^https:\/\/[a-z]+\.sharpen\.here$/);
  });
});
