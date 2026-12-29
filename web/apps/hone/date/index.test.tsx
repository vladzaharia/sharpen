import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StageContext } from "../../../shell/stage";
import type { HubData, Visit } from "../data";
import { DatePage } from "./index";

const seen = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
}));
vi.mock("../one/row", async (original) => ({
  ...(await original<object>()),
  Row: (props: Record<string, unknown>) => {
    seen.rows.push(props);
    return null;
  },
}));
vi.mock("../film/still", async (original) => ({
  ...(await original<object>()),
  FilmStill: () => null,
}));
vi.mock("../../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));

const self = { id: "one", name: "Hollander", number: "24" };
const clip = {
  id: "shared",
  reel: "game-1",
  at: 40,
  matched: false,
  score: 90,
  angle: "rink",
  replay: { start: 36, end: 44 },
};
const finding = (key: string) => ({
  key,
  hits: 1,
  seen: 2,
  unclear: 0,
  games: [
    {
      id: "g1",
      title: "Lakers",
      at: 1800000000,
      hits: 1,
      seen: 2,
      clips: [clip],
    },
  ],
});
const read = {
  hone: true,
  plus: true,
  name: "Ice Owls",
  team: "t",
  guildId: "g",
  now: 1800000000,
  practice: { self, roster: [self], drills: [] },
  reviews: [],
  evidence: {
    personal: [finding("support"), finding("retrieval")],
    team: [],
    players: [],
    scouts: [],
    matchups: [],
  },
} as unknown as HubData;

const change = vi.fn();
const go = vi.fn();
const page = (visit: Partial<Visit> = {}, staff = false, data = read) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <StageContext value={{ stage: null } as never}>
        <DatePage
          data={data}
          staff={staff}
          visit={{ page: "date", game: "g1", ...visit }}
          busy={false}
          offline={false}
          both={false}
          clip={vi.fn()}
          write={vi.fn()}
          change={change}
          go={go}
          onBack={vi.fn()}
        />
      </StageContext>
    </QueryClientProvider>,
  );

beforeEach(() => {
  seen.rows.length = 0;
  change.mockClear();
  go.mockClear();
});

const marked = () => seen.rows.filter((r) => r.here).map((r) => r.item);

describe("the page of one date", () => {
  it("marks the row of the asked habit where two habits share a clip", () => {
    for (const habit of ["support", "retrieval"]) {
      seen.rows.length = 0;
      page({ detail: habit, watch: "shared" });
      expect(marked()).toEqual([`${habit}-shared`]);
    }
  });
});
