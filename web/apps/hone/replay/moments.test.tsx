import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Evidence } from "../../../../src/team/coaching/evidence";
import { unitOf } from "../../../../src/team/coaching/reads";
import {
  type Metric,
  teaching,
  topics,
} from "../../../../src/team/coaching/topics";
import { honeHistory } from "../data";
import { answerWords } from "./answer-words";
import { advice, type Moment, moments, Next, Seen } from "./moments";
import { questions, ReviewStops, reviewStops } from "./stops";
import type { Desk } from "./use-desk";

vi.hoisted(() =>
  vi.stubGlobal("location", new URL("https://sharpen.example/")),
);
vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("../film/moments.css?url", () => ({ default: "/moments.css" }));
const movie = {
  game: "g",
  id: "game-a",
  seconds: 180,
  opponent: "North",
  startsAt: 10,
};
const clip = {
  reel: "game-a",
  id: "c",
  angle: "rink" as const,
  at: 35.7,
  matched: true,
  replay: { start: 31, end: 41 },
  score: 90,
};
const row = {
  id: "g",
  at: 10,
  title: "Game",
  hits: 1,
  seen: 2,
  unclear: 2,
  clips: [clip],
};
const finding = (key: Metric) => ({
  key,
  hits: 6,
  seen: 13,
  unclear: 4,
  games: [row],
});
const evidence: Evidence = {
  personal: [finding("onTime")],
  team: [finding("onTime"), finding("support")],
  players: [{ id: "player", findings: [finding("touch")] }],
  matchups: [
    { id: "opponent", name: "North", findings: [finding("press2")], units: [] },
  ],
  scouts: [
    {
      id: "opponent",
      name: "North",
      played: 2,
      last: 100,
      findings: [finding("scout2")],
    },
  ],
};

describe("Game review", () => {
  it("keeps distinct reads on one clip and shows the observed second and this game's sample", () => {
    const jumps = moments({ plus: true, evidence }, movie);
    expect(jumps.map((j) => j.moment?.key)).toEqual([
      "onTime",
      "press2",
      "support",
      "scout2",
    ]);
    expect(jumps[0]).toMatchObject({
      at: 31,
      stamp: 35.7,
      end: 41,
      moment: { id: "c/onTime", scope: "You", hits: 1, seen: 2 },
    });
    expect(jumps[1]?.moment?.scope).toBe("Against North");
    expect(jumps[3]?.detail).toContain("Watch for");
  });
  it("says whose moment it is with its answer", () => {
    const jumps = moments({ plus: true, evidence }, movie);
    for (const [i, whose] of [
      [0, "You · "],
      [2, "Team · "],
    ] as const) {
      const moment = jumps[i]?.moment;
      if (!moment) throw Error("Missing moment");
      const answer = renderToStaticMarkup(<Seen moment={moment} />);
      expect(answer).toContain(`<h3>${whose}`);
    }
  });
  it("withholds unrelated people, missing grants, other films and out-of-bounds events", () => {
    expect(moments({ plus: false, evidence }, movie)).toEqual([]);
    expect(
      moments({ plus: true, evidence }, { ...movie, game: "other" }),
    ).toEqual([]);
    expect(
      moments({ plus: true, evidence }, { ...movie, id: "game-b" }),
    ).toEqual([]);
    expect(
      moments({ plus: true, evidence }, { ...movie, seconds: 39 }),
    ).toEqual([]);
    const invalid = [
      { ...clip, at: 41 },
      { ...clip, at: 30 },
      { ...clip, reel: undefined },
      { ...clip, replay: undefined },
      { ...clip, angle: "goalie" as const },
    ];
    expect(
      moments(
        {
          plus: true,
          evidence: {
            ...evidence,
            scouts: [],
            team: [],
            matchups: [],
            personal: [
              { ...finding("support"), games: [{ ...row, clips: invalid }] },
            ],
          },
        },
        movie,
      ),
    ).toEqual([]);
  });
  it("keeps bench advice separate from one player's game-specific goalie cues", () => {
    const recap = {
      gameId: movie.game,
      role: "goalie" as const,
      personId: "in-net",
    };
    const replay = {
      plus: true,
      evidence: { ...evidence, personal: [] },
      reviews: [recap],
    };
    const getScout = (data: Parameters<typeof moments>[0], staff: boolean) =>
      moments(data, movie, staff).find((j) => j.moment?.key === "scout2")
        ?.moment;
    const goalie = getScout(replay, false);
    const bench = getScout(replay, true);
    if (!goalie || !bench) throw Error();
    expect(bench.goalie).toBe(false);
    expect(goalie.goalie).toBe(true);
    expect(getScout({ ...replay, evidence }, false)?.goalie).toBe(false);
    expect(
      getScout({ ...replay, reviews: [{ ...recap, gameId: "other" }] }, false)
        ?.goalie,
    ).toBe(false);
    expect(
      getScout(
        { ...replay, reviews: [recap, { ...recap, personId: "someone-else" }] },
        false,
      )?.goalie,
    ).toBe(false);
    const render = (moment: Moment) =>
      renderToStaticMarkup(
        <>
          <Next moment={moment} watch={vi.fn()} practice={vi.fn()} />
          <Seen moment={moment} />
        </>,
      );
    expect(advice(bench).action).toBe(topics.scout2.action);
    expect(advice(goalie).action).not.toBe(topics.scout2.action);
    const noCounter = render({ ...goalie, key: "scout4" });
    expect(noCounter).toContain("For our skaters");
    expect(noCounter).not.toMatch(/Catch in stride/);
    const otherLook = render({ ...goalie, matched: false });
    expect(otherLook).not.toMatch(/For our skaters/);
  });
  it("re-resolves the correct game and camera instant when returning from a drill", () => {
    const mark = { game: "game-a", at: 35.7, read: "c/onTime" };
    const stack = honeHistory([{ page: "replays" }], {
      page: 0,
      detail: "2s",
      fromReplay: mark,
    });
    expect(stack[1]).toEqual({ page: 0, detail: "2s" });
    expect(honeHistory(stack, "back")).toEqual([
      { page: "replays", game: "game-a", at: 35.7, bookmark: mark },
    ]);
    const place = { game: "2026-10-25", start: 24, at: 25, step: 0 };
    const trail = honeHistory(
      [{ page: "scrimmages", game: place.game, detail: "0", at: 24 }],
      { page: 2, detail: "3s", fromReplay: place },
    );
    expect(honeHistory(trail, "back")[0]).toMatchObject({
      detail: "0",
      at: 25,
      bookmark: place,
    });
    expect(honeHistory(trail, "hub")).toEqual([]);
  });
  it("separates visible outcomes, cautions and actions across every metric", () => {
    for (const key of Object.keys(topics) as Metric[])
      for (const matched of [true, false]) {
        const t = topics[key];
        const moment: Moment = {
          id: "clip",
          start: 31,
          end: 41,
          decision: 35.7,
          scope: "Team",
          key,
          matched,
          goalie: false,
          hits: 1,
          seen: 2,
          unclear: 2,
        };
        const noop = () => {};
        const markup = renderToStaticMarkup(
          <>
            <Next moment={moment} watch={noop} freeze={noop} practice={noop} />
            <Seen moment={moment} />
          </>,
        );
        expect(markup).toContain("Freeze at 0:35");
        expect(markup).toContain("<b>1 of 2</b>");
        expect(markup).toContain(unitOf(key, 2));
        expect(markup).not.toContain("unclear");
        // What to do is drawn beside the film, and never without a sighting.
        expect(!!answerWords(moment, false).play).toBe(
          (t.kind !== "scout" || matched) &&
            teaching(key, matched) !== "Repeat",
        );
        const { asks } = answerWords(moment, false);
        if (matched) expect(markup + asks).toContain(t.observed);
        else {
          expect(markup).not.toContain(t.observed);
          if (t.kind === "scout") {
            expect(markup).not.toContain("min</em>");
            expect(markup).not.toContain(t.action);
          }
        }
        expect(markup).not.toMatch(
          /https?:\/\/(?!www.w3.org)|undefined|<p><\/p>/,
        );
      }
  });
});

describe("Cited views", () => {
  const reel = {
    key: "support" as const,
    start: 33,
    end: 40,
    decision: 35.78,
    sequence: { before: 35.75, after: 35.95 },
  };
  const spans = [{ start: 33, end: 40 }];
  it("shows three actual times without making the closest view an observation", () => {
    const stops = reviewStops(reel, spans);
    expect(stops?.times).toEqual([35.75, 35.78, 35.95]);
    if (!stops) throw new Error();
    for (const [i, seconds] of [35.75, 35.78, 35.95, 35.8].entries()) {
      const desk = { id: "game-a", state: { seconds } } as Desk;
      const html = renderToStaticMarkup(
        <ReviewStops stops={stops} desk={desk} />,
      );
      expect(html).toContain("0:35.75");
      expect(html).toContain("0:35.78");
      expect(html).toContain("0:35.95");
      expect(html.match(/<p>([^<]+)<\/p>/g)).toEqual([
        `<p>${questions.support[i < 3 ? i : 1]}</p>`,
      ]);
    }
  });
  it("hides partial and gapped footage even in the extended player", () => {
    expect(
      reviewStops({ ...reel, sequence: undefined }, spans),
    ).toBeUndefined();
    expect(
      reviewStops(reel, [
        { start: 33, end: 35.8 },
        { start: 35.9, end: 40 },
      ]),
    ).toBeUndefined();
    for (const [before, after] of [
      [32, 37],
      [35, NaN],
      [35, 35.78],
      [35.78, 37],
      [36, 37],
      [35, 40],
      [35, Infinity],
    ] as const) {
      expect(
        reviewStops({ ...reel, sequence: { before, after } }, [
          { start: 0, end: 99 },
        ]),
      ).toBeUndefined();
    }
  });
  it("only carries times from the visible marker on the selected replay", () => {
    const c = { ...clip, sequence: { before: 33, after: 39 } };
    const report = {
      ...evidence,
      personal: [{ ...finding("touch"), games: [{ ...row, clips: [c] }] }],
    };
    const visible = moments({ plus: true, evidence: report }, movie);
    expect(visible[0]?.moment?.sequence).toEqual(c.sequence);
    for (const jump of visible.slice(1))
      expect(jump.moment?.sequence).toBeUndefined();
    expect(
      moments({ plus: true, evidence: report }, { ...movie, id: "other" }),
    ).toEqual([]);
  });
  it("distinguishes a measured outcome from tactical advice", () => {
    for (const key of [
      "hold",
      "retrieval",
      "finish",
      "press1",
      "press2",
      "offside",
      "ownClear",
    ] as const) {
      expect([teaching(key, true), teaching(key, false)]).toEqual([
        "Review",
        "Review",
      ]);
    }
    for (const key of Object.keys(topics) as Metric[]) {
      expect(new Set(questions[key]).size).toEqual(3);
      expect(questions[key].every((q) => q.endsWith("?"))).toBe(true);
    }
  });
});
