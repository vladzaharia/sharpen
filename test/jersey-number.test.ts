import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("location", new URL("https://sharpen.example/"));
});

import { WorkPlayer } from "../web/sharpening";

afterAll(() => {
  vi.unstubAllGlobals();
});

describe("Work receipt jersey", () => {
  it("shows the number exactly as stored", () => {
    for (const number of ["0", "00", "07"]) {
      const html = renderToStaticMarkup(
        createElement(WorkPlayer, { number, name: "Kim Lee" }),
      );
      expect(html.replace(/<[^>]*>/g, "")).toContain(`${number}Kim Lee`);
      expect(html).toContain(`aria-label="Jersey ${number}"`);
    }
  });
});
