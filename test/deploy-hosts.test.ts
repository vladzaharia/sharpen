import { describe, expect, it } from "vitest";
import { hostOrigins } from "../scripts/deploy-hosts.ts";
import { HOST_ROLES } from "../src/hosts.ts";

describe("deploy hosts", () => {
  it("lists one https origin per role, apex first", () => {
    const origins = hostOrigins();
    expect(origins).toHaveLength(HOST_ROLES.length);
    expect(origins[0]).toBe("https://sharpen.here");
    expect(new Set(origins).size).toBe(origins.length);
    for (const origin of origins.slice(1))
      expect(origin).toMatch(/^https:\/\/[a-z]+\.sharpen\.here$/);
  });
});
