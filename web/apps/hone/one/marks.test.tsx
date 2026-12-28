import { renderToStaticMarkup as draw } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Marks, Rail, Route } from "./marks";

vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./marks.css?url", () => ({ default: "/marks.css" }));

const steps = ["First", "Second", "Third"].map((name) => ({ id: name, name }));
const count = (html: string, part: string) => html.split(part).length - 1;

describe("marks", () => {
  it("fills one slat for each time it went well, and says it in words", () => {
    const html = draw(<Marks hits={3} seen={5} />);
    expect(count(html, "<i ")).toBe(5);
    expect(count(html, "data-on")).toBe(3);
    expect(html).toContain("3 of 5");
  });

  it("leaves a large count to the words", () => {
    const html = draw(<Marks hits={9} seen={15} />);
    expect(html).not.toContain("<i ");
    expect(html).toContain("9 of 15");
  });

  it("keeps the words for a reader where they are not seen", () => {
    expect(draw(<Marks hits={1} seen={2} bare />)).toContain(
      '<span class="sr-only">1 of 2</span>',
    );
  });
});

describe("a path", () => {
  it("counts from one and names the step", () => {
    const html = draw(<Rail steps={steps} at={1} />);
    expect(html).toContain("Second");
    expect(html).toContain("2 of 3");
    expect(html).not.toContain("<button");
    expect(draw(<Rail steps={steps} at={1} onOpen={vi.fn()} />)).toContain(
      "<button",
    );
  });

  it("says in words what is behind and where one is", () => {
    const html = draw(<Route label="Shifts" steps={steps} at={1} />);
    expect(count(html, "Done")).toBe(1);
    expect(html).toMatch(/data-stop="here" aria-current="step"><span>Second/);
  });
});
