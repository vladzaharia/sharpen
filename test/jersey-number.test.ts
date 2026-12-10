import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
});

import { JerseyNumber } from "../web/player";

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("JerseyNumber", () => {
  it("shows the number exactly as stored", () => {
    for (const number of ["00", "07"]) {
      const html = renderToStaticMarkup(
        createElement(JerseyNumber, { number }),
      );
      expect(html).toContain(`<span aria-hidden="true">${number}</span>`);
      expect(html).toContain(`Jersey ${number}<`);
    }
  });
});
