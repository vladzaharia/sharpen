import { describe, expect, it } from "vitest";
import type { Scene } from "./scenes/scene";

// Each file of test/scenes/ that has scenes exports them as its default.
const scenes = Object.values(
  import.meta.glob<Scene[] | undefined>("./scenes/*.ts", {
    eager: true,
    query: "",
    import: "default",
  }),
).flatMap((module) => module ?? []);

describe("Discord scenes", () => {
  it("are Components V2 messages, one for each drawn scene", ({ task }) => {
    // scripts/scene-reporter.mjs takes them from here for the preview page.
    Object.assign(task.meta, { scenes });
    expect(scenes.length).toBeGreaterThan(0);
    for (const { message } of scenes)
      expect((message.flags ?? 0) & (1 << 15)).not.toBe(0);
    const names = scenes.map(({ page, title }) => `${page} ${title}`);
    expect(new Set(names).size).toBe(names.length);
  });
});
