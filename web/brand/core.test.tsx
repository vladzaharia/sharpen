import { CalendarDays } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FactsRow, GameHero, JerseyDisc } from "./index";

describe("jersey disc", () => {
  it("keeps 'me' with a roll-call state", () => {
    const html = renderToStaticMarkup(
      <JerseyDisc number="7" variant="me" rollCall="late" />,
    );
    expect(html).toContain('aria-label="Jersey 7, you, late"');
    expect(html).toContain("jersey-disc--me");
    expect(html).toContain("jersey-disc--late");
    expect(html).toContain("jersey-disc__glyph");
  });
  it("names a roll-call state without 'me'", () => {
    expect(
      renderToStaticMarkup(<JerseyDisc number="7" rollCall="here" />),
    ).toContain('aria-label="Jersey 7, here"');
  });
  it("lets a gap win over a roll-call state", () => {
    const html = renderToStaticMarkup(
      <JerseyDisc number="" variant="gap" rollCall="here" />,
    );
    expect(html).toContain('aria-label="Open spot"');
    expect(html).toContain("jersey-disc--gap");
    expect(html).not.toContain("jersey-disc__glyph");
  });
});

describe("facts row", () => {
  it("renders duplicate facts", () => {
    const html = renderToStaticMarkup(
      <FactsRow
        items={[
          { icon: CalendarDays, text: "Same" },
          { icon: CalendarDays, text: "Same" },
        ]}
      />,
    );
    expect(html.match(/facts-row__item/g)).toHaveLength(2);
  });
});

describe("game hero", () => {
  it("marks the right-hand team", () => {
    const html = renderToStaticMarkup(
      <GameHero
        left={{ name: "A" }}
        right={{ name: "B" }}
        top={{ text: "Final" }}
      >
        5-3
      </GameHero>,
    );
    expect(html).toContain("game-hero__team game-hero__team--right");
    expect(html.match(/game-hero__team--right/g)).toHaveLength(1);
  });
});
