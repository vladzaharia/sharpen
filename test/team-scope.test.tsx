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
vi.mock("@tanstack/react-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-query")>()),
  useQuery: () => ({ data: { teams: [{ id: "a" }, { id: "b" }] } }),
}));

import { useTeamScope } from "../web/workspace";

function scopeFor(search: Record<string, string>) {
  state.search = search;
  let scope = "";
  function Probe() {
    scope = useTeamScope();
    return null;
  }
  renderToStaticMarkup(<Probe />);
  return scope;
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
});
