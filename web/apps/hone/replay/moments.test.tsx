import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Evidence } from "../../../../src/team/coaching/evidence";
import { type Metric, topics } from "../../../../src/team/coaching/topics";
import { honeHistory } from "../data";
import { Decision, type Moment, moments } from "./moments";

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
          t.kind === "scout" ? "How to counter" : "Next time",
        );
        if (matched) expect(markup).toContain(t.observed);
        else if (t.kind !== "scout") expect(markup).not.toContain(t.observed);
        expect(markup).not.toMatch(
          /https?:\/\/(?!www.w3.org)|undefined|<p><\/p>/,
        );
      }
  });
});
