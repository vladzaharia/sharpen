import { describe, expect, it } from "vitest";
import { isV2, NAME_PARTS, PARTS, scenes } from "./support/scenes";

const given = scenes.flatMap((scene) => ("message" in scene ? [scene] : []));

// Those that come out of a seeded club are in discord-scenes-1 to -6.
describe("Discord scenes", () => {
  it("are Components V2 messages, one for each drawn scene", ({ task }) => {
    Object.assign(task.meta, { scenes: given });
    expect(scenes.length).toBeGreaterThan(0);
    expect(given.every(({ message }) => isV2(message))).toBe(true);
    const names = scenes.map(({ page, title }) => `${page} ${title}`);
    expect(new Set(names).size).toBe(names.length);
  });

  it("have a file for every part", () => {
    const files = Object.keys(
      import.meta.glob("./discord-{scenes,names}-*.test.ts", {
        eager: true,
        query: "?raw",
        import: "default",
      }),
    );
    expect(files.length).toBe(PARTS + NAME_PARTS);
  });
});
