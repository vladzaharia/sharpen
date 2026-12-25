import { expect, it } from "vitest";
import type { Scene } from "../scenes/scene";
import { brokenMode } from "../team-stub";

// Each file of test/scenes/ that has scenes exports them as its default.
export const scenes = Object.values(
  import.meta.glob<Scene[] | undefined>("../scenes/*.ts", {
    eager: true,
    query: "",
    import: "default",
  }),
).flatMap((module) => module ?? []);

const stored = scenes.flatMap((scene) => ("build" in scene ? [scene] : []));
export const isV2 = (message: { flags?: number }) =>
  ((message.flags ?? 0) & (1 << 15)) !== 0;

/** How many files share the scenes that come out of a seeded club: each takes a second or more. */
export const PARTS = 6;

/** The scenes of one of those files. scripts/scene-reporter.mjs takes them from the tasks for the preview page. */
export function buildScenes(part: number) {
  // The fault-isolation run has no modules to press.
  it.skipIf(brokenMode).for(stored.filter((_, at) => at % PARTS === part - 1))(
    "$page $title comes out of the seeded club",
    async ({ page, title, build }, { task }) => {
      const shown = await build();
      Object.assign(task.meta, {
        scenes: [{ page, title, shown }],
      });
      expect(shown.messages.every(({ message }) => isV2(message))).toBe(true);
    },
  );
}
