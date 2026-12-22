import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const read = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQuery: () => ({ refetch: () => undefined, ...read.current }),
  useQueryClient: () => ({}),
}));
// A style file has no address here.
vi.mock("../styles", () => ({ Styles: () => null }));

import { BlockedPeople } from "./block";

const page = () => renderToStaticMarkup(<BlockedPeople guild="g" />);
const entry = (at: string) => ({
  id: at,
  personId: at,
  name: "Sam",
  number: "9",
  at: Date.parse(at) / 1000,
});

describe("Blocked people", () => {
  afterEach(() => vi.useRealTimers());

  it("says there is no signal where nothing was read", () => {
    read.current = { data: undefined, error: null, isPaused: true };
    expect(page()).toContain("Try again");
    expect(page()).toContain("No signal");
  });

  it("keeps the list and the search when a later read fails", () => {
    read.current = {
      data: {
        blocked: [],
        players: [{ personId: "p", team: "t", name: "Bo", number: "4" }],
      },
      error: new Error("Server error"),
    };
    expect(page()).toContain("Server error");
    expect(page()).toContain("Name or number");
    expect(page()).toContain("Block Bo");
  });

  it("names the year of a block made in another one", () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-22T20:00:00Z") });
    read.current = {
      data: {
        blocked: [entry("2025-03-04T20:00:00Z"), entry("2026-03-04T20:00:00Z")],
        players: [],
      },
      error: null,
    };
    expect(page()).toContain("Since Tue Mar 4, 2025");
    expect(page()).toContain("Since Wed Mar 4<");
  });
});
