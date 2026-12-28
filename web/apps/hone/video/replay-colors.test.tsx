import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { StudyKits } from "../../../../src/team/coaching/learning-types";
import { colorReview, ReplayColors } from "./replay-colors";

const game: StudyKits = {
  id: "game-first",
  title: "Kites",
  startsAt: Date.parse("2030-01-06T18:15:00-08:00") / 1000,
  choices: [1, 4, 14],
  ourSide: "away",
  version: "recording-one",
};
const pair = { home: 4, away: 14 };
const mapped = { ...game, ...pair };
const confirmed = { ...pair, confirmed: true };
const clear = { clear: true, confirmed: true };

function render(
  studyKits?: StudyKits[],
  busy = false,
  hone = true,
  plus = true,
) {
  return renderToStaticMarkup(
    <ReplayColors
      data={{ studyKits, hone, plus }}
      busy={busy}
      save={vi.fn()}
    />,
  );
}

describe("Replay colors in Manage film", () => {
  it("requires a grant and distinct observed colors or a saved pair to clear", () => {
    expect(render()).toBe("");
    expect(render([])).toBe("");
    expect(render([game], false, false)).toBe("");
    expect(render([game], false, true, false)).toBe("");
    expect(
      render([
        { ...game, version: "" },
        { ...game, id: "" },
        { ...game, choices: [14, 14, 0, 17, 2.5] },
      ]),
    ).toBe("");
    expect(render([{ ...mapped, choices: [] }])).toContain(
      "Clear colors for Kites",
    );
  });

  it("shows the scheduled side, date and only explicitly saved colors", () => {
    const html = render([game]);
    expect(html).toContain("Set colors for Kites · Sun Jan 6");
    expect(html).toContain("We’re away");
    expect(html).not.toMatch(
      /Light blue|Red|recording-one|game-first|disabled/,
    );
    expect(render([game], true)).toMatch(/disabled.*>Set colors/);
    const changed = render([{ ...mapped, ourSide: "home" }]);
    expect(changed).toContain("We’re home");
    expect(changed).toContain("Home · Red / Away · Light blue");
    expect(changed).toContain("Edit colors for Kites");
  });

  it("requires both sides to be chosen and confirmed in this recording", () => {
    for (const invalid of [
      { confirmed: true },
      { home: 4, confirmed: true },
      { away: 14, confirmed: true },
      { ...confirmed, home: 14 },
      { ...confirmed, away: 9 },
      { ...confirmed, confirmed: false },
      clear,
    ])
      expect(colorReview(game, game, invalid).body).toBeUndefined();
    expect(colorReview(game, game, confirmed).body).toEqual({
      action: "study-colors",
      id: game.id,
      version: game.version,
      home: 4,
      away: 14,
    });
    expect(colorReview(mapped, mapped, confirmed).body).toBeUndefined();
    expect(
      colorReview(mapped, mapped, { home: 14, away: 4, confirmed: true }).body,
    ).toEqual({
      action: "study-colors",
      id: game.id,
      version: game.version,
      home: 14,
      away: 4,
    });
  });

  it("clears both sides together after confirmation even when observations disappear", () => {
    const reduced = { ...mapped, choices: [1] };
    expect(
      colorReview(reduced, reduced, { ...clear, confirmed: false }).body,
    ).toBeUndefined();
    expect(colorReview(reduced, reduced, clear).body).toEqual({
      action: "study-colors",
      id: game.id,
      version: game.version,
      home: null,
      away: null,
    });
  });

  it("takes Both are ours for a scrimmage alone, and asks no consent for it", () => {
    const scrimmage = { ...game, mayBeBoth: true as const };
    const both = { both: true, confirmed: false };
    expect(colorReview(game, game, both).body).toBeUndefined();
    expect(colorReview(scrimmage, scrimmage, both).body).toEqual({
      action: "study-colors",
      id: game.id,
      version: game.version,
      home: 0,
      away: 0,
    });
    const said = render([{ ...scrimmage, choices: [], both: true }]);
    expect(said).toContain("Both are ours");
    expect(said).not.toContain("We’re");
  });

  it("binds edits and removals to the original recording and version", () => {
    for (const change of [
      { version: "revised" },
      { id: "game-second" },
      { ourSide: "home" as const },
      { choices: [4, 14] },
      { home: 1 },
      { startsAt: game.startsAt + 60 },
      { title: "Falcons" },
    ]) {
      for (const [opened, choice] of [
        [game, confirmed],
        [mapped, clear],
      ] as const) {
        expect(
          colorReview(opened, { ...opened, ...change }, choice),
        ).toMatchObject({
          stale: true,
          valid: false,
          body: undefined,
        });
        expect(
          colorReview(opened, structuredClone(opened), choice).body?.version,
        ).toBe(opened.version);
      }
    }
  });
});
