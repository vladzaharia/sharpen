import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

const wait = vi.hoisted(() => ({ says: undefined as string | undefined }));
vi.mock("../packages/ui/src/wait", async (load) => ({
  ...(await load<object>()),
  waitSays: () => wait.says,
}));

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
  wait.says = undefined;
  vi.unstubAllGlobals();
});

it("calls a wait that begins inside the app what the menu calls the place", () => {
  expect(banner("plus")).toBe("Hone+");
  expect(banner("basic")).toBe("Training");
  expect(banner("plus", "/apps/player/rules")).toBe("Rulebook");
});

it("never tells the team's plan before it is known, nor changes the name of a wait", () => {
  expect(banner()).toBe("Training");
  wait.says = "Loading Training";
  expect(banner("plus")).toBe("Training");
});
