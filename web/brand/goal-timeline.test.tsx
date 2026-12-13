import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { GoalTimeline } from "./goal-timeline";

it("shows overtime only when the sheet says so, in the order the goals arrived", () => {
  const game = renderToStaticMarkup(
    <GoalTimeline
      team="Blue"
      goals={[
        { scorer: "Jo", numeral: "00", period: null, time: null, assists: [] },
        {
          scorer: "Lee",
          numeral: "0",
          period: 3,
          time: "04:05",
          assists: ["Jo"],
          mine: true,
        },
        {
          scorer: "Jo",
          numeral: "00",
          period: null,
          overtime: true,
          time: "1:01",
          assists: [],
        },
      ]}
    />,
  );
  expect(game).toContain("Blue goals");
  expect(game).toContain('aria-label="Jersey 0, you"');
  expect(game).toContain('aria-label="Jersey 00"');
  expect(game).toContain("4:05");
  expect(game.match(/>OT</g)).toHaveLength(1);
  expect(game.indexOf(">Jo<")).toBeLessThan(game.indexOf(">Lee<"));
  expect(game.indexOf(">Lee<")).toBeLessThan(game.indexOf(">OT<"));
});

it("supports a saved list of goal descriptions and omits an empty timeline", () => {
  const game = renderToStaticMarkup(
    <GoalTimeline team="Blue" plain={["1st Jo", "1st Jo"]} />,
  );
  expect(game.match(/1st Jo/g)).toHaveLength(2);
  expect(renderToStaticMarkup(<GoalTimeline team="Blue" />)).toBe("");
});
