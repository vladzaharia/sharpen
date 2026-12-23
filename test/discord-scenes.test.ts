import { describe, expect, it } from "vitest";
import type { Scene } from "./scenes/scene";
import { brokenMode } from "./team-stub";

// Each file of test/scenes/ that has scenes exports them as its default.
const scenes = Object.values(
  import.meta.glob<Scene[] | undefined>("./scenes/*.ts", {
    eager: true,
    query: "",
    import: "default",
  }),
).flatMap((module) => module ?? []);

const given = scenes.flatMap((scene) => ("message" in scene ? [scene] : []));
const stored = scenes.flatMap((scene) => ("build" in scene ? [scene] : []));
const isV2 = (message: { flags?: number }) =>
  ((message.flags ?? 0) & (1 << 15)) !== 0;

// scripts/scene-reporter.mjs takes the scenes from the tasks for the preview page.
describe("Discord scenes", () => {
  it("are Components V2 messages, one for each drawn scene", ({ task }) => {
    Object.assign(task.meta, { scenes: given });
    expect(scenes.length).toBeGreaterThan(0);
    expect(given.every(({ message }) => isV2(message))).toBe(true);
    const names = scenes.map(({ page, title }) => `${page} ${title}`);
    expect(new Set(names).size).toBe(names.length);
  });

  // The fault-isolation run has no modules to press.
  it.skipIf(brokenMode).for(stored)(
    "$page $title comes out of the seeded club",
    async ({ page, title, build }, { task }) => {
      const shown = await build();
      Object.assign(task.meta, {
        scenes: [{ page, title, shown }],
      });
      expect(shown.messages.every(({ message }) => isV2(message))).toBe(true);
    },
  );
});
