import { renderToStaticMarkup as draw } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Start } from "./start";

vi.mock("../film/plus.css?url", () => ({ default: "/plus.css" }));
vi.mock("./start.css?url", () => ({ default: "/start.css" }));

describe("the start button", () => {
  it("says what starts and how long it takes", () => {
    const html = draw(<Start drill={{ minutes: 8 }} onStart={vi.fn()} />);
    expect(html).toContain("Start drill");
    expect(html).toContain("8 min");
    expect(html).not.toContain("Done");
  });

  it("keeps its words while it cannot be pressed", () => {
    const html = draw(
      <Start
        drill={{ minutes: 12 }}
        label="Practice from film"
        disabled
        onStart={vi.fn()}
      />,
    );
    expect(html).toContain("disabled");
    expect(html).toContain("Practice from film");
  });

  it("has Done beside it, pressed once it is", () => {
    const html = draw(
      <Start
        drill={{ minutes: 8 }}
        onStart={vi.fn()}
        done={{ on: true, press: vi.fn() }}
      />,
    );
    expect(html).toMatch(/aria-pressed="true".*Done/);
  });
});
