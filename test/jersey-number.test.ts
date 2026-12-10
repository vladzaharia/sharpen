import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

describe("JerseyNumber", () => {
  it("shows the number exactly as stored", async () => {
    vi.stubGlobal("location", new URL("https://sharpen.example/"));
    const { JerseyNumber } = await import("../web/player");
    for (const number of ["00", "07"]) {
      const html = renderToStaticMarkup(
        createElement(JerseyNumber, { number }),
      );
      expect(html).toContain(`<span aria-hidden="true">${number}</span>`);
      expect(html).toContain(`Jersey ${number}<`);
    }
  });
});
