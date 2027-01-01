import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { evenings } from "../../../src/team/coaching/evening";
import type { Scrimmage } from "../../../src/team/coaching/scrimmage-types";
import type { EvidenceGame, Finding } from "../../../src/team/coaching/topics";
import type { HoneData } from "../../../src/team/coaching/view";
import { scrimmageFixture } from "../../../test/scrimmage-fixture";
import { StageContext } from "../../shell/stage";
import type { HubData } from "./data";
import { DatePage } from "./date/index";
import { dateModel, playersOn, reportOf } from "./date/model";
import { viewPosition } from "./links";
import { ownShifts } from "./one/own-film";
import { playerRows } from "./players/model";
import { usePlayer } from "./players/player";
import { reviewsModel } from "./reviews/model";

vi.mock("./date/scrimmage.css?url", () => ({ default: "/scrimmage.css" }));
vi.mock("./one/numbers.css?url", () => ({ default: "/numbers.css" }));
vi.mock("./film/still", async (original) => ({
  ...(await original<object>()),
  FilmStill: () => null,
}));
vi.mock("../../offline/signal", async (original) => ({
  ...(await original<typeof import("../../offline/signal")>()),
  useSignal: () => ({ on: true }),
}));

const archive = "scrimmage-2026-12-06";
const session: Scrimmage = { ...scrimmageFixture("2026-12-06"), myNumber: 8 };
const self = { id: "one", name: "Hollander", number: "8" };
const games = [
  {
    id: "own",
    title: "White vs Red",
    session: "scrimmage",
    at: session.startsAt,
    hits: 1,
    seen: 1,
    clips: [{ id: "graded", reel: "own", at: 40, matched: true, score: 90 }],
  } as unknown as EvidenceGame,
];
const findings = [
  { key: "support", hits: 1, seen: 1, unclear: 0, games },
] as unknown as Finding[];
const data = {
  name: "Ice Owls",
  practice: { self, roster: [self], position: "skater" },
  evidence: {
    personal: findings,
    team: findings,
    players: [{ id: "one", findings }],
    scouts: [],
    matchups: [],
  },
  scrimmages: { sessions: [session] },
  reviews: [],
  replays: [
    {
      id: "scrimmage-film",
      game: "own",
      kind: "scrimmage",
      opponent: "White vs Red",
      startsAt: session.startsAt,
      seconds: 3600,
    },
  ],
} as unknown as HoneData;
const personal = { kind: "personal" as const };

describe("a scrimmage known twice", () => {
  it("stands once among Reviews, with its score and its film", () => {
    const { film, counted } = reviewsModel(data, personal);
    expect(film).toHaveLength(1);
    expect(film[0]).toMatchObject({
      id: "own",
      list: "scrimmages",
      session: "scrimmage",
      replay: "scrimmage-film",
      open: { page: "date", game: "own" },
    });
    expect(film[0]?.end).toBeDefined();
    expect(film[0]?.clip?.id).toBe("graded");
    expect(counted).toBe(1);
  });

  it("opens one full page by both addresses", () => {
    const own = dateModel(data, personal, "own");
    expect(dateModel(data, personal, archive)).toEqual(own);
    expect(own.dates.map((d) => d.id)).toEqual(["own"]);
    expect(own.clips.map((c) => c.id)).toEqual(["graded"]);
    expect(own.session?.date).toBe("2026-12-06");
    expect(own.replay?.id).toBe("scrimmage-film");
    expect(ownShifts(data, personal).map((f) => f.game)).toEqual(["own"]);
  });

  it("shows the graded clip and the shifts on the one page", () => {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <StageContext value={{ stage: null } as never}>
          <DatePage
            data={{ ...data, hone: true, plus: true } as unknown as HubData}
            staff={false}
            visit={{ page: "date", game: archive }}
            busy={false}
            offline={false}
            both={false}
            clip={vi.fn()}
            write={vi.fn()}
            change={vi.fn()}
            go={vi.fn()}
            onBack={vi.fn()}
          />
        </StageContext>
      </QueryClientProvider>,
    );
    expect(html).toContain("Shift 1");
    expect(html).toContain("Outlet support, 1 of 1");
  });

  it("is one date of a player, counted by its shifts", () => {
    const linked = {
      ...data,
      scrimmages: {
        sessions: [{ ...session, links: [{ number: 8, personId: "one" }] }],
      },
    } as unknown as HoneData;
    const { rows, dates } = playerRows(linked);
    expect(dates.map((d) => d.id)).toEqual(["own"]);
    expect(rows[0]).toMatchObject({ games: 0, shifts: 2 });
  });

  it("is a skater's date by both addresses", () => {
    for (const game of ["own", archive])
      expect(viewPosition({ page: "date", game }, data)).toBe("skater");
    expect(viewPosition({ page: "date", game: "other" }, data)).toBeUndefined();
  });

  it("reports the graded jersey, and the archive's where none was graded", () => {
    const versions = { own: "graded", [archive]: "shown" };
    const report = (evidence: object) => {
      const read = {
        ...data,
        hone: true,
        plus: true,
        evidence: { ...data.evidence, ...evidence },
        reviewVersions: versions,
      } as unknown as HoneData;
      return reportOf(read, dateModel(read, personal, archive));
    };
    expect(report({})).toMatchObject({ id: "own", version: "graded" });
    expect(report({ personal: [] })).toMatchObject({
      id: archive,
      version: "shown",
    });
  });

  const recap = {
    gameId: archive,
    personId: "one",
    number: 8,
    role: "skater",
    title: "Scrimmage",
    startsAt: session.startsAt,
    shifts: 2,
  };
  const recapped = { ...data, reviews: [recap] } as unknown as HoneData;

  it("keeps a recap of the archive with its one date", () => {
    for (const game of [undefined, "own", archive])
      expect(playerRows(recapped, game).rows[0]).toMatchObject({
        games: 1,
        wore: "8",
      });
    expect(
      usePlayer(recapped as unknown as HubData, "one").dates.map((d) => d.id),
    ).toEqual(["own"]);
    const unseen = {
      ...recapped,
      evidence: { ...data.evidence, players: [] },
    } as unknown as HoneData;
    expect(playersOn(unseen, "own").map((p) => p.id)).toEqual(["one"]);
  });

  it("lists one recap where both halves counted the player", () => {
    const both = {
      ...recapped,
      reviews: [recap, { ...recap, gameId: "own" }],
    } as unknown as HubData;
    expect(usePlayer(both, "one").reviews.map((r) => r.gameId)).toEqual([
      "own",
    ]);
  });

  it("reads an old address of Players", () => {
    const old = playerRows(recapped, archive).rows;
    expect(old).toEqual(playerRows(recapped, "own").rows);
    expect(old[0]?.habit?.key).toBe("support");
  });

  // Another reviewed scrimmage of the day, alone or beside our game.
  const another = (id: string, at: number) => {
    const team = [{ ...findings[0], games: [{ ...games[0], id, at }] }];
    return [
      { ...data, evidence: { ...data.evidence, team } },
      { evidence: { team, players: [] }, scrimmages: data.scrimmages },
    ] as unknown as [HoneData, HoneData];
  };

  it("takes no drop-in for the game, nor for a second one", () => {
    const [beside, alone] = another("ice-drop-in", session.startsAt);
    expect(evenings(beside).id(archive)).toBe("own");
    expect(evenings(alone).id(archive)).toBe(archive);
  });

  it("does not pair a noon scrimmage with an evening session", () => {
    const [beside, alone] = another("noon", session.startsAt - 5 * 3600);
    expect(evenings(beside).id(archive)).toBe("own");
    expect(evenings(alone).id(archive)).toBe(archive);
  });
});
