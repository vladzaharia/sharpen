import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ModuleId } from "../src/core/module-registry";
import type { OfficeHome } from "../web/client";

vi.hoisted(() => {
  vi.stubGlobal("location", {
    origin: "https://sharpen.example",
    search: "",
    pathname: "/",
  });
});

const view = vi.hoisted(() => ({
  reads: [] as string[],
  scope: {
    guild: "g",
    administrator: false,
    operator: false,
    manager: true,
    scheduler: false,
    enabledModules: [] as ModuleId[],
  },
}));

// Seed a superset of the response to catch a stale role ever revealing an
// unauthorized section. Worker projection has separate integration coverage.
const totals: OfficeHome = {
  timeZone: "America/Los_Angeles",
  registered: 21,
  server: {
    modulesOn: 3,
    unavailable: [],
    roles: 4,
    channels: 3,
    teams: { count: 3, held: 2 },
    ice: { rinks: 4 },
  },
  sharpening: {
    completed: 16,
    served: 13,
    requests: 2,
    failedPanels: 0,
    lowRings: 1,
  },
};

// Workers tests skip CSS. Give React the URL the browser build supplies.
vi.mock("../web/office-overview.css?url", () => ({
  default: "/office-overview.css",
}));

vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQuery: (options: { queryKey: readonly unknown[]; enabled?: boolean }) => {
    if (options.enabled === false)
      return { isPending: true, fetchStatus: "idle" };
    const name = options.queryKey.find(
      (key) => key === "office-home" || key === "sync-history",
    );
    if (!name)
      throw new Error(`Unexpected read: ${options.queryKey.join("/")}`);
    view.reads.push(name);
    const { enabledModules } = view.scope;
    return {
      isSuccess: true,
      isFetching: false,
      data:
        name === "sync-history"
          ? []
          : {
              ...totals,
              server: { ...totals.server, modulesOn: enabledModules.length },
            },
    };
  },
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
  useSearch: () => ({}),
}));
vi.mock("../web/workspace", () => ({
  linkSearch: () => ({}),
  scopedSearch: () => ({}),
  useWorkspace: () => view.scope,
  ExternalLink: () => null,
}));

import { Overview } from "../web/operations";

describe("Front Office home by grant", () => {
  beforeEach(() => {
    view.reads.length = 0;
    Object.assign(view.scope, {
      administrator: false,
      manager: true,
      operator: false,
      scheduler: false,
      enabledModules: ["sharpening", "team", "stick-puck"],
    });
  });

  it("reads server totals and history without a schedule or the Grind dashboard", () => {
    const html = renderToStaticMarkup(<Overview />);
    expect(view.reads).toEqual(["office-home", "sync-history"]);
    for (const visible of [
      "Server overview",
      "Registered profiles",
      "2 league changes",
      "3 teams",
      "Server settings",
      "Recent syncs",
    ])
      expect(html, visible).toContain(visible);
    for (const absent of [
      "Next game",
      "No game scheduled",
      "hollow request",
      "low ring",
      "people served",
      "4 rinks",
      "Sharpenings",
    ])
      expect(html, absent).not.toContain(absent);
  });

  it("keeps public ice administration without the disabled team or bench totals", () => {
    view.scope.administrator = true;
    view.scope.enabledModules = ["stick-puck"];
    const html = renderToStaticMarkup(<Overview />);
    expect(view.reads).toEqual(["office-home", "sync-history"]);
    expect(html).toContain("4 rinks");
    for (const absent of [
      "3 teams",
      "Registered profiles",
      "league changes",
      "hollow request",
    ])
      expect(html, absent).not.toContain(absent);
  });

  it("opens the module chooser from a new server and keeps roles and channels", () => {
    view.scope.administrator = true;
    view.scope.enabledModules = [];
    const html = renderToStaticMarkup(<Overview />);
    expect(html).toContain("Choose modules");
    expect(html).toContain("Roles");
    expect(html).toContain("Channels");
    expect(html).not.toContain("Enabled modules");
  });

  it("shows only work and tools for a Sharpener, with no server history read", () => {
    view.scope.manager = false;
    view.scope.operator = true;
    const html = renderToStaticMarkup(<Overview />);
    expect(view.reads).toEqual(["office-home"]);
    for (const visible of [
      "Sharpenings",
      "People served",
      "2 hollow requests",
      "1 low ring",
      "Reports",
    ])
      expect(html, visible).toContain(visible);
    for (const absent of [
      "Server settings",
      "Recent syncs",
      "3 teams",
      "4 rinks",
    ])
      expect(html, absent).not.toContain(absent);
  });

  it("stops both reads on role loss even if the person still schedules sessions", () => {
    view.scope.manager = false;
    view.scope.scheduler = true;
    expect(renderToStaticMarkup(<Overview />)).toContain(
      "Staff access required",
    );
    expect(view.reads).toEqual([]);
  });
});
