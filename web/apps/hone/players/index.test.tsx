import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { get } from "../../../client";
import { type HubData, honeQuery, type Visit } from "../data";
import { inReviews } from "../reviews/model";
import { PlayersPage } from "./index";

vi.mock("../../../client", async (original) => ({
  ...(await original<object>()),
  get: vi.fn(async () => ({})),
}));
vi.mock("../../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));

const seen = vi.hoisted(() => ({
  ways: [] as { label: string; go: () => void }[],
}));
vi.mock("./list", async (original) => {
  const list = await original<typeof import("./list")>();
  return {
    ...list,
    Ways: (props: Parameters<typeof list.Ways>[0]) => {
      seen.ways.push(...props.ways);
      return <list.Ways {...props} />;
    },
  };
});
vi.mock("../film/still", async (original) => ({
  ...(await original<object>()),
  FilmStill: () => null,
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
const go = vi.fn();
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
        go={go}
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

  it("opens the follow-up and the dates of a player, not the same page again", () => {
    const dates = ["g1", "g2"].map((id, n) => ({
      id,
      title: "Lakers",
      at: 1800000000 - n * 86400,
      hits: 1,
      seen: 2,
      clips: [],
    }));
    const finding = { key: "support", hits: 2, seen: 4, unclear: 0 };
    const data = {
      ...read,
      evidence: {
        ...read.evidence,
        players: [{ id: "two", findings: [{ ...finding, games: dates }] }],
      },
    } as unknown as HubData;
    page(true, { player: "two" }, data);
    for (const [label, to] of [
      ["Follow-up", "coaching"],
      ["Compare dates", "findings"],
    ]) {
      go.mockClear();
      seen.ways.find((w) => w.label === label)?.go();
      const [visit] = go.mock.calls[0] ?? [];
      expect(inReviews(visit as Visit, true).page).toBe(to);
    }
  });
});
