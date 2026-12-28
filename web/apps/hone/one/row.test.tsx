import { renderToStaticMarkup as draw } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Row, Rows, Verdict } from "./row";

vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./row.css?url", () => ({ default: "/row.css" }));

describe("a row", () => {
  it("opens by its name and says where one is", () => {
    const html = draw(
      <Rows label="Clips">
        <Row
          tab="1:32"
          still={<i />}
          name="Early"
          fact="On-time entries"
          end="8 min"
          note="Not reviewed"
          here
          onOpen={vi.fn()}
        />
      </Rows>,
    );
    for (const words of ["Early", "On-time entries", "8 min", "Not reviewed"])
      expect(html).toContain(words);
    expect(html).toContain("1:32");
    expect(html).toMatch(/aria-current/);
    expect(html).toContain('aria-label="Clips"');
  });

  it("carries the address one comes back to on its button", () => {
    const html = draw(
      <Rows label="Drills">
        <Row name="Weave" back="drill-3" onOpen={vi.fn()} />
      </Rows>,
    );
    expect(html).toContain('data-return="drill-3"');
  });

  it("says the outcome of a clip in a word with its sign", () => {
    const of = (matched: boolean) =>
      draw(<Verdict habit="onTime" clip={{ matched }} />);
    expect(of(true)).toMatch(/data-tone="good".*Repeat/);
    expect(of(false)).toMatch(/data-tone="bad".*Improve/);
  });
});
