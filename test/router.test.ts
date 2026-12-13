import {
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { internalPath, ownerOf, publicUrl } from "../src/hosts";
import { CANONICAL_ORIGIN } from "../src/origin";
import { dashboardOpens } from "../web/navigation";
import {
  grindPaths,
  isGrindPath,
  labelScanCaseSensitive,
  routePaths,
} from "../web/routes";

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

  it("keeps every Grind deep link on its own host, including links opened from Front Office", () => {
    const root = createRootRoute();
    const paths = [routePaths.scan, ...Object.values(grindPaths)];
    const router = createRouter({
      routeTree: root.addChildren(
        paths.map((path) => createRoute({ getParentRoute: () => root, path })),
      ),
    });
    const admin = new URL(publicUrl("/sessions", CANONICAL_ORIGIN));
    const home = new URL(publicUrl(routePaths.scan, CANONICAL_ORIGIN));
    for (const path of paths) {
      const suffix = "?guild=100000000000000002&event=11";
      const url = new URL(publicUrl(path + suffix, admin.origin));
      expect(url.origin).toBe(home.origin);
      expect(url.search).toBe(suffix);
      expect(ownerOf(path)).toBe("sharpening");
      expect(internalPath(url)).toBe(path);
      expect(router.matchRoutes(internalPath(url)).at(-1)?.routeId).toBe(path);
    }
    expect(isGrindPath("/sessions")).toBe(false);
    expect(isGrindPath(`${routePaths.scan}-backup`)).toBe(false);
  });
  it("keeps Grind data behind the operator grant including for schedulers", () => {
    const scope = {
      operator: false,
      scheduler: false,
      manager: false,
      administrator: false,
      enabledModules: ["sharpening"] as const,
    };
    for (const path of [routePaths.scan, ...Object.values(grindPaths)]) {
      expect(dashboardOpens(path, scope), path).toBe(false);
      expect(
        dashboardOpens(path, { ...scope, manager: true, scheduler: true }),
        path,
      ).toBe(false);
      expect(dashboardOpens(path, { ...scope, operator: true }), path).toBe(
        true,
      );
    }
    expect(dashboardOpens("/sessions", { ...scope, scheduler: true })).toBe(
      true,
    );
    expect(
      dashboardOpens("/sessions", {
        ...scope,
        scheduler: true,
        enabledModules: [],
      }),
    ).toBe(false);
  });
});
