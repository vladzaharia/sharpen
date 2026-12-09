import { describe, expect, it } from "vitest";

describe("client routes", () => {
  it("resolves /s/<code> and /apps/sharpening into the Sharpening routes, case-insensitively", async () => {
    Object.assign(globalThis, {
      location: new URL("https://sharpen.here/"),
    });
    const { router } = await import("../web/router");
    for (const [path, id] of [
      ["/s/0123456789AB", "/s/$code"],
      ["/s/0123456789ab", "/s/$code"],
      ["/apps/sharpening", "/apps/sharpening"],
    ] as const) {
      const matches = router.matchRoutes(path);
      expect(matches.at(-1)?.routeId, path).toBe(id);
      expect(matches.at(-1)?.status, path).not.toBe("notFound");
    }
    expect(router.matchRoutes("/scan").at(-1)?.routeId).not.toBe("/s/$code");
  });
});
