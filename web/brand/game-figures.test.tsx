import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { GameFigures, goalieLine, skaterLine } from "./game-figures";

it("distinguishes missing stats from recorded zeroes", () => {
  expect(skaterLine(1, 0, 1)).toEqual([
    { label: "Goal", value: 1 },
    { label: "Assists", value: 0 },
    { label: "Point", value: 1 },
  ]);
  expect(skaterLine(2, 1, 3, 0).at(-1)).toEqual({
    label: "PIM",
    full: "Penalty minutes",
    value: 0,
  });
  expect(goalieLine(1)).toEqual([{ label: "Save", value: 1 }]);
  expect(goalieLine(0, ".000", 0)).toEqual([
    { label: "Saves", value: 0 },
    { label: "Sv%", full: "Save percentage", value: ".000" },
    { label: "GA", full: "Goals against", value: 0 },
  ]);
});

it("provides a definition for each goalie figure and omits empty values", () => {
  const html = renderToStaticMarkup(
    <GameFigures items={goalieLine(15, ".937")} />,
  );
  expect(html).toContain('title="Save percentage"');
  expect(html).toContain(">.937<");
  expect(html.match(/<dt>/g)).toHaveLength(2);
  expect(html.match(/<dd>/g)).toHaveLength(2);
  expect(renderToStaticMarkup(<GameFigures items={[]} />)).toBe("");
});
