import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  // The workspace module reads the page's location when it loads.
  vi.stubGlobal("location", new URL("https://sharpen.here/dashboard"));
  return { search: {} as Record<string, string> };
});

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useSearch: () => state.search,
}));
const query = vi.hoisted(() => ({
  result: {} as { data?: unknown; isPending?: boolean },
}));
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useQuery: () => query.result,
}));

import { useTeamScope } from "../web/workspace";

function Probe() {
  const { ready, team } = useTeamScope();
  return <>{ready ? team : "loading"}</>;
}

function scopeFor(search: Record<string, string>) {
  state.search = search;
  query.result = { data: { teams: [{ id: "a" }, { id: "b" }] } };
  return renderToStaticMarkup(<Probe />);
}

describe("useTeamScope", () => {
  it("reads the team search parameter", () => {
    expect(scopeFor({ team: "b" })).toBe("b");
    expect(scopeFor({ team: "a" })).toBe("a");
  });

  it("is all teams without the parameter or for a team the server lacks", () => {
    expect(scopeFor({})).toBe("all");
    expect(scopeFor({ team: "z" })).toBe("all");
  });

  it("is loading until the team list arrives, so a page fetches once", () => {
    state.search = { team: "b" };
    query.result = { isPending: true };
    expect(renderToStaticMarkup(<Probe />)).toBe("loading");
  });
});
