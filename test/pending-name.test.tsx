import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

import type { Level } from "../src/shell/level";
import { FrameContext } from "../web/shell/frame";
import { Pending } from "../web/ui";

const banner = (level?: Level, path = "/apps/player/hone") => {
  const href = `https://sharpen.example${path}?guild=1`;
  vi.stubGlobal("location", { href, hostname: "sharpen.example" });
  return /pending__name[^>]*>([^<]*)/.exec(
    renderToStaticMarkup(
      <FrameContext value={{ level } as never}>
        <Pending page />
      </FrameContext>,
    ),
  )?.[1];
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it("calls a wait that begins inside the app what the menu calls the place", () => {
  expect(banner("plus")).toBe("Hone+");
  expect(banner("basic")).toBe("Training");
  expect(banner("plus", "/apps/player/rules")).toBe("Rulebook");
});

it("goes without a name until the team is known, unless it is what was here last", () => {
  expect(banner()).toBeUndefined();
  vi.stubGlobal("document", {
    documentElement: { dataset: { training: "plus" } },
  });
  expect(banner()).toBe("Hone+");
  expect(banner("basic")).toBe("Training");
});
