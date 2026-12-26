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
vi.mock("../web/apps/office/week.css?url", () => ({ default: "/week.css" }));
vi.mock("../web/apps/office/states.css?url", () => ({
  default: "/states.css",
}));
// What's new has its own tests.
vi.mock("../web/tour/news", () => ({ News: () => null }));
vi.mock("../web/shell/place", () => ({
  Place: ({
    title,
    fact,
    children,
  }: {
    title: string;
    fact?: React.ReactNode;
    children: React.ReactNode;
  }) => (
    <main>
      <h1>{title}</h1>
      {fact}
      {children}
    </main>
  ),
}));

vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQuery: (options: { queryKey: readonly unknown[]; enabled?: boolean }) => {
    if (options.enabled === false)
      return { isPending: true, fetchStatus: "idle" };
    const name = options.queryKey.find(
      (key) =>
        key === "office-home" ||
        key === "sync-history" ||
        key === "team-overview-games" ||
        key === "team-league" ||
        key === "settings" ||
        key === "team-players" ||
        key === "dashboard",
    );
    if (!name)
      throw new Error(`Unexpected read: ${options.queryKey.join("/")}`);
    view.reads.push(name as string);
    if (name === "team-overview-games")
      return {
        isSuccess: true,
        data: { today: "2030-01-01", teams: [], games: [] },
      };
    // The module chooser, shown with every module off, has its own tests.
    if (name === "settings" && view.scope.enabledModules.length)
      return { isSuccess: true, data: { scope: "manager", paused: false } };
    if (name === "dashboard")
      return { isSuccess: true, data: { sessions: [{}].slice(1) } };
    if (name !== "office-home" && name !== "sync-history")
      return { isPending: true };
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
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  ),
  useSearch: () => ({}),
}));
vi.mock("../web/workspace", () => ({
  linkSearch: () => ({}),
  scopedSearch: () => ({}),
  useWorkspace: () => view.scope,
  ExternalLink: () => null,
}));

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { OfficeWeek } from "../web/apps/office/week";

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

  it("reads the server and its teams without the Grind dashboard", () => {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <OfficeWeek />
      </QueryClientProvider>,
    );
    expect(view.reads).toEqual([
      "office-home",
      "sync-history",
      "settings",
      "team-overview-games",
      "team-league",
      "team-players",
    ]);
    for (const visible of [
      "to fix",
      "This week",
      "Upcoming",
      "2 league changes",
    ])
      expect(html, visible).toContain(visible);
    // The home ends after the week: numbers, settings and syncs have their own pages.
    for (const absent of [
      "hollow request",
      "low ring",
      "Registered profiles",
      "Settings",
      "Recent syncs",
    ])
      expect(html, absent).not.toContain(absent);
  });

  it("keeps public ice administration without the disabled team or bench totals", () => {
    view.scope.administrator = true;
    view.scope.enabledModules = ["stick-puck"];
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <OfficeWeek />
      </QueryClientProvider>,
    );
    expect(view.reads).toEqual(["office-home", "sync-history", "settings"]);
    expect(html).toContain("Nothing to fix");
    for (const absent of [
      "Upcoming",
      "Registered profiles",
      "4 rinks",
      "league changes",
      "hollow request",
    ])
      expect(html, absent).not.toContain(absent);
  });

  it("opens the module chooser from a new server", () => {
    view.scope.administrator = true;
    view.scope.enabledModules = [];
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <OfficeWeek />
      </QueryClientProvider>,
    );
    expect(html).toMatch(/<a href="\/settings"[^>]*>Choose what’s on<\/a>/);
    expect(html).not.toMatch(/Nothing to fix|Upcoming/);
  });

  it("shows only work for a Sharpener, with no server history read", () => {
    view.scope.manager = false;
    view.scope.operator = true;
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <OfficeWeek />
      </QueryClientProvider>,
    );
    expect(view.reads).toEqual(["office-home", "dashboard"]);
    for (const visible of ["2 hollow requests", "1 low ring"])
      expect(html, visible).toContain(visible);
    for (const absent of ["People served", "Settings", "All games", "4 rinks"])
      expect(html, absent).not.toContain(absent);
  });

  it("stops both reads on role loss even if the person still schedules sessions", () => {
    view.scope.manager = false;
    view.scope.scheduler = true;
    expect(
      renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}>
          <OfficeWeek />
        </QueryClientProvider>,
      ),
    ).toMatch(/Staff(<[^>]+>|\s)+access(<[^>]+>|\s)+required/);
    expect(view.reads).toEqual([]);
  });
});
