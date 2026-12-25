import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
});

import { Plate } from "../packages/ui/src";

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("Number plate", () => {
  it("shows the number exactly as stored", () => {
    for (const number of ["0", "00", "07"]) {
      const html = renderToStaticMarkup(createElement(Plate, { number }));
      expect(html.replace(/<[^>]*>/g, "")).toContain(number);
    }
  });
});
