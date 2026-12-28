import { renderToStaticMarkup as draw } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Choice, EVERY_DATE } from "./choice";

vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./row.css?url", () => ({ default: "/row.css" }));
vi.mock("./choice.css?url", () => ({ default: "/choice.css" }));

const rows = [
  { id: "a", name: "Falcons", head: "Wed Dec 9, Falcons" },
  { id: "b", name: "Northshore" },
];
const at = (value: string | null, of = rows) =>
  draw(
    <Choice
      label="Dates"
      value={value}
      rows={of}
      all={EVERY_DATE}
      onChange={vi.fn()}
    />,
  );

describe("a choice", () => {
  it("says what stands on the page", () => {
    expect(at("a")).toContain("Wed Dec 9, Falcons");
    expect(at("b")).toContain("Northshore");
    expect(at(null)).toContain("All dates");
    expect(at("a")).toMatch(/<button[^>]*aria-haspopup="dialog"/);
  });

  it("has nothing to press with one date only", () => {
    const html = at("a", rows.slice(0, 1));
    expect(html).toContain("Wed Dec 9, Falcons");
    expect(html).not.toContain("<button");
    expect(at(null, [])).toBe("");
  });
});
