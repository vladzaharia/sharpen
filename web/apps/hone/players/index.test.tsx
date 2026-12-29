import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { get } from "../../../client";
import { type HubData, honeQuery, type Visit } from "../data";
import { PlayersPage } from "./index";

vi.mock("../../../client", async (original) => ({
  ...(await original<object>()),
  get: vi.fn(async () => ({})),
}));
vi.mock("../../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));

const self = { id: "one", name: "Hollander", number: "24" };
const wu = { id: "two", name: "Wu", number: "22" };
const read = {
  hone: true,
  plus: true,
  team: "t",
  guildId: "g",
  now: 1800000000,
  practice: { self, roster: [self, wu] },
  reviews: [],
  evidence: { personal: [], team: [], players: [], scouts: [], matchups: [] },
} as unknown as HubData;
const page = (staff: boolean, visit: Partial<Visit> = {}, data = read) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <PlayersPage
        data={data}
        staff={staff}
        visit={{ page: "players", ...visit }}
        busy={false}
        offline={false}
        clip={vi.fn()}
        write={vi.fn()}
        change={vi.fn()}
        go={vi.fn()}
        onBack={vi.fn()}
      />
    </QueryClientProvider>,
  );

describe("the page of the players", () => {
  it("is the Captains', and names nobody to a player", () => {
    for (const visit of [{}, { player: "two" }]) {
      const html = page(false, visit);
      expect(html).toContain("For Captains");
      expect(html).toMatch(/> ?Drills</);
      expect(html).not.toMatch(/Wu|Hollander/);
    }
  });

  it("reads only the player's own page for a player", async () => {
    const query = honeQuery("g", "t", false);
    await (query.queryFn as (c: object) => Promise<unknown>)({
      signal: new AbortController().signal,
    });
    expect(vi.mocked(get).mock.calls.map(([url]) => url)).toEqual([
      "/api/player/hone",
    ]);
  });

  it("offers film where nobody has any, and nothing under it", () => {
    const html = page(true);
    expect(html).toContain("Add film");
    expect(html).not.toMatch(/>New<|>Sent</);
  });

  it("says that a player is not here, with the way to the list", () => {
    const html = page(true, { player: "nowhere" });
    expect(html).toMatch(/not found/);
    expect(html).not.toContain("Add film");
  });
});
