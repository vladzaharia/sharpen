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
    expect(config.worker.domains).toEqual(
      origins.map((origin) => new URL(origin).hostname),
    );
    // The guides' first host stays bound beside the present one.
    expect(origins).toHaveLength(
      HOST_ROLES.length + LEGACY_APP_HOSTS.length + 1,
    );
    expect(origins[0]).toBe("https://sharpen.here");
    expect(new Set(origins).size).toBe(origins.length);
    for (const origin of origins.slice(1))
      expect(origin).toMatch(/^https:\/\/[a-z]+\.sharpen\.here$/);
  });
});
