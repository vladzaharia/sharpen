import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Roll, WasNow } from "../packages/ui/src";

const words = (markup: string) => markup.replaceAll(/<[^>]*>/g, "");

describe("motion parts", () => {
  it("reads a rolling value once and hides its cells", () => {
    const markup = renderToStaticMarkup(<Roll value="8:45" />);
    const [read, hidden] = markup.split('aria-hidden="true"');
    expect(words(`${read}>`)).toBe("8:45");
    expect(hidden).toContain("8");
  });

  it("strikes out only a value that was replaced", () => {
    expect(renderToStaticMarkup(<WasNow now="9:20" />)).not.toContain("<del");
    const markup = renderToStaticMarkup(<WasNow was="9:00" now="9:20" />);
    expect(markup).toMatch(/<del[^>]*>9:00/);
    expect(markup).toMatch(/<ins[^>]*>9:20/);
    expect(words(markup)).toBe("9:00 9:20");
  });
});
