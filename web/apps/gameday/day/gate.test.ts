import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { type Day, DayProvider } from "./context";
import { ByeWeek, FailedGate } from "./gate";

vi.mock("@tanstack/react-router", async (actual) => ({
  ...(await actual<object>()),
  useSearch: () => ({}),
  useLocation: () => ({ pathname: "/" }),
  Link: () => null,
}));

vi.mock("../../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));

vi.mock("../../../shell/area", async (actual) => ({
  ...(await actual<object>()),
  SideLink: () => null,
}));

// The stage draws the one block it is given.
vi.mock("../../../shell/next", () => ({
  Next: ({ render }: { render: { gate(job: object): unknown } }) =>
    render.gate({ id: "gate" }),
}));
vi.mock("../../../../packages/ui/src", async (actual) => ({
  ...(await actual<object>()),
  Block: ({ children }: { children: unknown }) => children,
  Poster: ({ lines }: { lines: string[] }) => lines.join(" "),
}));

const day = {
  home: { team: { id: "t1" }, players: 0, subs: 0, upcoming: [] },
  guild: "g",
  online: true,
} as unknown as Day;

describe("a team without a game to come", () => {
  it("says so, and offers to add one", () => {
    const page = renderToStaticMarkup(
      createElement(DayProvider, { value: day }, createElement(ByeWeek)),
    );
    expect(page).toContain("No upcoming games");
    expect(page).toContain("Add game");
    expect(page).not.toContain("Bye week");
  });
});

describe("a read that failed", () => {
  const gate = (online: boolean) =>
    renderToStaticMarkup(
      createElement(FailedGate, { error: null, online, retry: () => {} }),
    ).replace(/<[^>]*>/g, "");
  it("says it couldn’t load while there is a signal", () => {
    expect(gate(true)).toContain("Couldn’t load");
  });
  it("claims no failure without a signal", () => {
    expect(gate(false)).toContain("No signal");
    expect(gate(false)).not.toContain("Couldn’t load");
    expect(gate(false)).toContain("Try again");
  });
});
