import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("location", {
    origin: "https://sharpen.example",
    search: "",
    pathname: "/",
  });
});
const urls = vi.hoisted(() => [] as string[]);
const keys = vi.hoisted(() => [] as string[]);
const who = vi.hoisted(() => ({ operator: false }));
const team = vi.hoisted(
  () =>
    ({}) as {
      data?: object;
      error?: Error & { status?: number };
    },
);

vi.mock("../web/client", async (original) => ({
  ...(await original<typeof import("../web/client")>()),
  get: (path: string) => {
    urls.push(path);
    return new Promise(() => undefined);
  },
}));
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQuery: (options: {
    queryKey: string[];
    queryFn: (context: { signal: AbortSignal }) => unknown;
    enabled?: boolean;
  }) => {
    if (options.enabled === false)
      return { isPending: true, isLoading: false, fetchStatus: "idle" };
    keys.push(options.queryKey.join("/"));
    if (options.queryKey.includes("settings"))
      return {
        data: {
          scope: "manager",
          enabledModules: team.error
            ? ["stick-puck"]
            : ["sharpening", "team", "stick-puck"],
          settings: { timeZone: "America/Los_Angeles" },
          own: { "ice-times": { area: "seattle" } },
        },
      };
    if (options.queryKey.includes("overview-games"))
      void options.queryFn({ signal: new AbortController().signal });
    return options.queryKey.includes("overview-games")
      ? {
          isPending: false,
          isLoading: false,
          data: { today: "2030-01-01", teams: [], games: [] },
        }
      : { isPending: true, isLoading: true, fetchStatus: "fetching" };
  },
  queryOptions: (options: unknown) => options,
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
  useTeamOverview: () => ({ isPending: false, ...team }),
  useTeamScope: () => ({ ready: true, team: "all" }),
  useWorkspace: () => ({ guild: "g", operator: who.operator }),
  ExternalLink: () => null,
}));

import { ApiError } from "../web/client";
import { Overview } from "../web/operations";

const on = { teams: [], likelySuspensions: 2, manager: true, games: true };

describe("the Overview for a manager", () => {
  beforeEach(() => {
    urls.length = 0;
    keys.length = 0;
    who.operator = false;
    team.data = on;
    team.error = undefined;
  });

  it("reads the games and never the dashboard, and shows the team parts only", () => {
    const html = renderToStaticMarkup(<Overview />);
    expect(urls).toEqual(["/api/team/overview-games"]);
    expect(keys.some((key) => key.includes("dashboard"))).toBe(false);
    expect(html).toContain("Overview");
    expect(html).toContain("2 likely suspensions");
    expect(html).toContain("No game scheduled.");
    for (const absent of [
      "Export CSV",
      "Reservations",
      "Rings running low",
      "Hollow requests",
      "hollow request",
      "ring",
      "Usage by hollow",
      "No upcoming sessions",
    ])
      expect(html, absent).not.toContain(absent);
  });

  it("keeps Ice times when Teams is off", () => {
    team.data = undefined;
    team.error = new ApiError("Teams are off.", 400);
    const html = renderToStaticMarkup(<Overview />);
    expect(html).toContain("Ice times");
    expect(html).not.toContain("Teams are off.");
    expect(urls).toEqual([]);
  });

  it("says there are no games when the person has no game list", () => {
    team.data = { teams: [], manager: false, games: false };
    expect(renderToStaticMarkup(<Overview />)).toContain(
      "No team schedule available.",
    );
  });

  it("is the dashboard read for a Sharpener or administrator", () => {
    who.operator = true;
    renderToStaticMarkup(<Overview />);
    expect(keys.some((key) => key.includes("dashboard"))).toBe(true);
  });
});
