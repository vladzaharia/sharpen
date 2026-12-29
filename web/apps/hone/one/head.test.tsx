import { renderToStaticMarkup as draw } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Head, paintOfTone } from "./head";

vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./head.css?url", () => ({ default: "/head.css" }));

describe("the head of a page", () => {
  it("has its color from what the page is about", () => {
    expect(paintOfTone("happened")).toBe("steel");
    expect(paintOfTone("todo")).toBe("plus");
    expect(paintOfTone("training")).toBe("accent");
    expect(paintOfTone("opponent", "#0b7a4b")).toEqual({ team: "#0b7a4b" });
  });

  it("names the page once and carries the sign of Hone+", () => {
    const html = draw(
      <Head id="r" title="Reviews" tone="happened" end="All dates">
        <p>Body</p>
      </Head>,
    );
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain('<span aria-hidden="true">Reviews</span>');
    expect(html).toContain("Hone+");
    expect(html).toContain("All dates");
    expect(html).toContain("Body");
  });

  it("has the way back in place of the sign", () => {
    const html = draw(
      <Head
        id="p"
        title="Falcons"
        tone="opponent"
        color="#0b7a4b"
        back={{ label: "Next opponents", press: vi.fn() }}
        under="Thu Dec 17, 7:15 PM"
      />,
    );
    expect(html).toContain('aria-label="Next opponents"');
    expect(html).toContain("Thu Dec 17, 7:15 PM");
    expect(html).not.toContain("Hone+");
  });

  it("says that it is on its way", () => {
    expect(
      draw(<Head id="r" title="Reviews" tone="happened" waiting />),
    ).toContain('aria-busy="true"');
  });
});
