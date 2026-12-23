import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { useAsked } from "./asked";
import type { Desk } from "./use-desk";

vi.mock("./answer-words", () => ({ answerWords: () => ({ play: {} }) }));

function Side({ trouble }: { trouble?: "signal" }) {
  const asked = useAsked({ moment: { id: "m" }, trouble } as unknown as Desk);
  if (asked.said === undefined) asked.say("");
  return <p>{asked.side}</p>;
}

describe("useAsked", () => {
  it("opens an answer on what to do when the film cannot play", () => {
    expect(renderToStaticMarkup(<Side />)).toBe("<p>film</p>");
    expect(renderToStaticMarkup(<Side trouble="signal" />)).toBe("<p>do</p>");
  });
});
