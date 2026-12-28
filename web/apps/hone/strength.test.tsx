import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { StrengthBlock } from "../../../src/team/strength/shown";
import { Strength } from "./strength";

vi.mock("./strength.css?url", () => ({ default: "strength.css" }));

const block: StrengthBlock = {
  lead: { word: "Stronger so far", detail: "+1.4 goals a game, ours +0.2" },
  rows: [
    {
      key: "goalsAgainst",
      name: "They give up goals",
      value: "5.1 a game",
      usual: "usual 3.9",
      side: "high",
    },
  ],
};

describe("strength", () => {
  it("shows the finished lines, with a button only where there is work", () => {
    const shown = renderToStaticMarkup(<Strength block={block} />);
    for (const text of ["Stronger so far", "5.1 a game", "usual 3.9"])
      expect(shown).toContain(text);
    expect(shown).not.toContain("<button");
    expect(
      renderToStaticMarkup(<Strength block={block} work={() => () => {}} />),
    ).toContain("<button");
    expect(
      renderToStaticMarkup(<Strength block={{ rows: block.rows }} />),
    ).not.toContain("hone-strength__lead");
  });
});
