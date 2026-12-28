import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Drawings, type Drawn } from "./drawings";
import { useTold } from "./told";

type Of = Parameters<typeof useTold>[0];

const of = {
  game: "g",
  surface: {
    data: {
      cues: [
        {
          clip: "c",
          game: "g",
          habit: "h",
          words: "",
          from: "Dunlop",
          person: "p",
          drawing: {
            at: 20,
            shapes: [{ kind: "circle", at: [150, 40], r: 7 }],
          },
        },
      ],
      evidence: {
        personal: [
          {
            key: "h",
            games: [
              { id: "g", clips: [{ id: "c", replay: { start: 16, end: 24 } }] },
            ],
          },
        ],
      },
    },
  },
} as unknown as Drawn;

function Over({ shown, filmed, lines }: Record<string, unknown>) {
  const told = useTold({
    desk: { state: { seconds: 20, playing: false } },
    eye: {},
    pictures: { shown, lines, small: () => <i data-rink /> },
    filmed,
    off: false,
  } as unknown as Of);
  return told.over;
}
const over = (shown: string, filmed = true, lines: unknown = {}) => {
  const html = renderToStaticMarkup(
    <Drawings value={of}>
      <Over shown={shown} filmed={filmed} lines={lines} />
    </Drawings>,
  );
  expect(html).toContain("From Dunlop");
  return {
    rink: html.includes("data-rink"),
    ink: html.includes("hone-draw__ink"),
  };
};

describe("a drawing where the film stopped", () => {
  it("lies on a picture that knows the ice, and on its own rink only without one", () => {
    const own = { rink: true, ink: false };
    const on = { rink: false, ink: true };
    expect(over("space")).toEqual(own);
    expect(over("film")).toEqual(on);
    expect(over("above")).toEqual(on);
    // The record comes after the stop.
    expect(over("film", false, null)).toEqual(own);
    expect(over("film", true, null)).toEqual(own);
  });
});
