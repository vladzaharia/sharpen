import {
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { labelScanCaseSensitive, routePaths } from "../web/routes";

describe("client routes", () => {
  it("resolves /s/<code> and /apps/sharpening into the Sharpening routes, case-insensitively", () => {
    const root = createRootRoute();
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: routePaths.scan }),
        createRoute({
          getParentRoute: () => root,
          path: routePaths.labelScan,
          caseSensitive: labelScanCaseSensitive,
        }),
      ]),
    });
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
