import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("location", {
    origin: "https://sharpen.example",
    search: "",
    pathname: "/",
  });
});
const asked = vi.hoisted(() => [] as string[]);
const who = vi.hoisted(() => ({ operator: false }));

vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: { queryKey: string[]; enabled?: boolean }) => {
    if (options.enabled !== false) asked.push(options.queryKey.join("/"));
    return { isPending: true, isLoading: true, fetchStatus: "fetching" };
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
  useTeamOverview: () => ({
    data: { likelySuspensions: 2, manager: true, games: true },
    isPending: false,
  }),
  useTeamScope: () => ({ ready: true, team: "all" }),
  useWorkspace: () => ({ guild: "g", operator: who.operator }),
  ExternalLink: () => null,
}));

import { Overview } from "../web/operations";

describe("the Overview for a manager", () => {
  beforeEach(() => {
    asked.length = 0;
  });

  it("does not read the dashboard", () => {
    who.operator = false;
    renderToStaticMarkup(<Overview />);
    expect(asked.some((key) => key.includes("dashboard"))).toBe(false);
    expect(asked).toContain("workshop/g/overview-games");
  });

  it("is the dashboard read for a Sharpener or administrator", () => {
    who.operator = true;
    renderToStaticMarkup(<Overview />);
    expect(asked.some((key) => key.includes("dashboard"))).toBe(true);
  });
});
