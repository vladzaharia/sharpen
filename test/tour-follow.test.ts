import { describe, expect, it } from "vitest";
import {
  BURST_FRAMES,
  type FollowEnv,
  follow,
} from "../packages/ui/src/tour-follow";

function setup() {
  const frames: (() => void)[] = [];
  const fired: Record<string, () => void> = {};
  const off: string[] = [];
  const env: FollowEnv = {
    raf: (callback) => frames.push(callback),
    caf: () => {},
    resize: () => ({
      observe: () => {},
      unobserve: () => {},
      disconnect: () => off.push("resize"),
    }),
    mutations: (callback) => {
      fired.dom = callback;
      return { disconnect: () => off.push("dom") };
    },
    triggers: [
      {
        long: false,
        listen: (callback) => {
          fired.scroll = callback;
          return () => off.push("scroll");
        },
      },
    ],
  };
  let measured = 0;
  const run = () => {
    const batch = frames.splice(0);
    for (const frame of batch) frame();
  };
  return {
    env,
    fired,
    off,
    frames,
    run,
    measure: () => {
      measured++;
    },
    count: () => measured,
  };
}

describe("tour follow", () => {
  it("asks for no frame while idle, one after a scroll, and stops after a burst", () => {
    const t = setup();
    const watching = follow(t.measure, t.env);
    expect(t.frames).toHaveLength(0);
    t.fired.scroll?.();
    t.fired.scroll?.();
    expect(t.frames).toHaveLength(1);
    t.run();
    expect(t.count()).toBe(1);
    expect(t.frames).toHaveLength(0);
    t.fired.dom?.();
    let rounds = 0;
    while (t.frames.length && rounds < 100) {
      t.run();
      rounds++;
    }
    expect(rounds).toBe(BURST_FRAMES + 1);
    expect(t.count()).toBe(BURST_FRAMES + 2);
    watching.stop();
  });

  it("disconnects its observers and listeners, and measures no more", () => {
    const t = setup();
    const watching = follow(t.measure, t.env);
    t.fired.scroll?.();
    watching.stop();
    expect(t.off.sort()).toEqual(["dom", "resize", "scroll"]);
    t.run();
    t.fired.dom?.();
    expect(t.frames).toHaveLength(0);
    expect(t.count()).toBe(0);
  });
});
