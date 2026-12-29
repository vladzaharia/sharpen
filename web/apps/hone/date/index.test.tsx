import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StageContext } from "../../../shell/stage";
import type { HubData, Visit } from "../data";
import { reviewsModel } from "../reviews/model";
import { DatePage } from "./index";
import { dateModel, reportKey, watchVisit } from "./model";

const seen = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  send: [] as Record<string, unknown>[],
  scroll: vi.fn(),
}));
vi.mock("../../scroller", () => ({
  scrollerOf: () => ({ scrollTo: seen.scroll }),
}));
vi.mock("../review/clip-send", async (original) => ({
  ...(await original<object>()),
  SendClip: (props: Record<string, unknown>) => {
    seen.send.push(props);
    return null;
  },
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
  seen.send.length = 0;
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

  it("sends the clip that stands on the page", () => {
    const two = {
      ...read,
      evidence: {
        ...read.evidence,
        players: [
          {
            id: "two",
            findings: [
              {
                ...finding("support"),
                games: [
                  {
                    ...finding("support").games[0],
                    clips: [clip, { ...clip, id: "second", at: 90 }],
                  },
                ],
              },
            ],
          },
        ],
      },
      practice: {
        self,
        roster: [self, { id: "two", name: "Rozanov", number: "81" }],
        drills: [],
      },
    } as unknown as HubData;
    page(
      {
        filters: { subject: "player-two" },
        detail: "support",
        watch: "second",
      },
      true,
      two,
    );
    expect(seen.send.at(-1)?.chosen).toBe("second");
  });

  it("asks for the film of the chosen game", () => {
    expect(watchVisit("scout-lakers", "g1")).toEqual({
      page: "watch",
      filters: { subject: "scout-lakers", game: "g1" },
    });
  });

  it("brings the film into view when a clip is chosen", () => {
    page({ detail: "support" });
    (seen.rows[0]?.onOpen as () => void)();
    expect(seen.scroll).toHaveBeenCalledWith({ top: 0 });
  });

  it("keeps a reported jersey to its subject and date", () => {
    const own = reportKey({ kind: "personal" }, "g1");
    expect(own).not.toBe(reportKey({ kind: "team" }, "g1"));
    expect(own).not.toBe(reportKey({ kind: "personal" }, "g2"));
  });

  it("opens a recording the same way from a date as from Reviews", () => {
    const session = "a".repeat(32);
    const data = {
      ...read,
      replays: [
        {
          id: "r1",
          game: "open-ice",
          title: "Open ice",
          startsAt: 1800000100,
          sessionId: session,
        },
        {
          id: "r2",
          game: "skate",
          title: "Scrimmage",
          startsAt: 1800000200,
          kind: "scrimmage",
        },
      ],
    } as unknown as HubData;
    const subject = { kind: "personal" } as const;
    const dates = dateModel(data, subject, "g1").dates;
    const { film } = reviewsModel(data, subject);
    for (const game of ["open-ice", "skate"]) {
      const row = dates.find((d) => d.id === game);
      expect(row?.open).toEqual(film.find((d) => d.id === game)?.open);
      expect(row?.open?.page).toBe("replays");
      expect(row?.note).toBeUndefined();
    }
  });
});
