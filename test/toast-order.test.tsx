import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example" });
});

type Frame = (time: number) => void;
const added: string[] = [];

vi.mock("@base-ui/react/toast", async (original) => {
  const real = await original<typeof import("@base-ui/react/toast")>();
  return {
    ...real,
    Toast: {
      ...real.Toast,
      createToastManager: () => ({
        add: (options: { title: string }) => {
          added.push(options.title);
          return "id";
        },
        close: () => {},
      }),
    },
  };
});

const { toast } = await import("../web/ui");

describe("toast order", () => {
  let frames: Frame[];
  beforeEach(() => {
    added.length = 0;
    frames = [];
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (callback: Frame) => {
      frames.push(callback);
      return frames.length;
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const runFrame = () => {
    for (const callback of frames.splice(0)) callback(0);
    vi.runAllTimers();
  };

  it("a success right after a refusal is what shows", () => {
    toast("Could not save", "error");
    toast("Saved", "success");
    runFrame();
    expect(added.at(-1)).toBe("Saved");
    expect(added).not.toContain("Could not save");
  });

  it("a refusal on its own still shows after the frame", () => {
    toast("Could not save", "error");
    expect(added).toEqual([]);
    runFrame();
    expect(added).toEqual(["Could not save"]);
  });
});
