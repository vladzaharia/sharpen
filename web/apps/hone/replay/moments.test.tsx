import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Evidence } from "../../../../src/team/coaching/evidence";
import {
  type Metric,
  teaching,
  topics,
} from "../../../../src/team/coaching/topics";
import { honeHistory } from "../data";
import { Advice, Decision, type Moment, moments } from "./moments";
import { questions, ReviewStops, reviewStops } from "./stops";

vi.hoisted(() =>
  vi.stubGlobal("location", new URL("https://sharpen.example/")),
);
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
  it("names the audience beside the video when the decision is below the fold", () => {
    const jumps = moments({ plus: true, evidence }, movie);
    for (const [i, title] of [
      [0, "My focus"],
      [2, "Team focus"],
    ] as const) {
      const moment = jumps[i]?.moment;
      if (!moment) throw Error("Missing moment");
      const compact = renderToStaticMarkup(<Advice moment={moment} inline />);
      expect(compact).toContain(`<h2>${title}</h2>`);
      expect(renderToStaticMarkup(<Advice moment={moment} />)).toContain(
        "<h2>Next time</h2>",
      );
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
        <Decision
          moment={moment}
          back={vi.fn()}
          watch={vi.fn()}
          practice={vi.fn()}
        />,
      );
    expect(render(bench)).toContain("How to counter");
    expect(render(goalie)).toContain("In net");
    const noCounter = render({ ...goalie, key: "scout4" });
    expect(noCounter).toContain("For our skaters");
    expect(noCounter).not.toMatch(/How to counter|In net|Catch in stride/);
    const otherLook = render({ ...goalie, matched: false });
    expect(otherLook).toContain(questions.scout2[1]);
    expect(otherLook).not.toMatch(/For our skaters|In net|How to counter/);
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
          <Decision
            moment={moment}
            back={noop}
            watch={noop}
            freeze={noop}
            practice={noop}
          />,
        );
        expect(markup).toContain("Freeze at 0:35");
        expect(markup).toContain("1 of 2 reviewed plays · 2 unclear, excluded");
        expect(markup).toContain(
          t.kind === "scout"
            ? matched
              ? "How to counter"
              : "What changed?"
            : "Next time",
        );
        if (matched) expect(markup).toContain(t.observed);
        else {
          expect(markup).not.toContain(t.observed);
          if (t.kind === "scout") {
            expect(markup).not.toContain("How to counter");
            expect(markup).not.toContain(t.action);
            expect(markup).toContain(questions[key][1]);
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
    for (const [i, current] of [
      35.75,
      35.78,
      35.95,
      35.8,
      undefined,
    ].entries()) {
      const html = renderToStaticMarkup(
        <ReviewStops stops={stops} current={current} freeze={() => {}} />,
      );
      expect(html.match(/aria-current="step"/g)?.length ?? 0).toBe(
        i < 3 ? 1 : 0,
      );
      expect(html).toContain("0:35.75");
      expect(html).toContain("0:35.78");
      expect(html).toContain("0:35.95");
      expect(html).toContain(questions.support[i < 3 ? i : 1]);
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
