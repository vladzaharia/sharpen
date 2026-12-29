import { renderToStaticMarkup as draw } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HalfSwitch } from "./half";

vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./half.css?url", () => ({ default: "/half.css" }));

describe("the two halves of an answer", () => {
  it("light the one that is open", () => {
    const html = draw(<HalfSwitch value="todo" onChange={() => {}} />);
    const pressed = [
      ...html.matchAll(/aria-pressed="(\w+)"[^>]*>(?:<[^>]*>)*([^<]+)/g),
    ].map(([, on, words]) => [words, on]);
    expect(pressed).toEqual([
      ["What happened", "false"],
      ["What to do", "true"],
    ]);
  });

  it("are no switch of views", () => {
    const html = draw(<HalfSwitch value="happened" onChange={() => {}} />);
    expect(html).not.toContain("data-views");
  });
});
