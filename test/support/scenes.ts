import { afterEach, beforeEach, expect, it } from "vitest";
import { typing } from "../scenes/club";
import type { Scene } from "../scenes/scene";
import { brokenMode, previewMode } from "../team-stub";
import { fakeDrawing } from "./drawing";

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

/** How many files share the same scenes for the names people type. */
export const NAME_PARTS = 3;

/** The scenes of one of the first files. scripts/scene-reporter.mjs takes them from the tasks for the preview page. */
export function buildScenes(part: number) {
  // Only the preview (scripts/discord-preview.mjs) looks at the pictures. Drawing takes a second each.
  beforeEach(() => {
    if (!previewMode) fakeDrawing();
  });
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

const hostile = (site: string) => `<@123> <@&1> **x** [a](${site})\nBROKEN \`y`;
// Names link nothing; a text keeps the plain address it was given.
// What Discord would act on, as it reads when nothing was escaped.
const live = [
  /(?<!\\)<@\u200b?(?<!\u200b)(123|&1)>/,
  /https:\/\/x\.example/,
  /(?<!\\)\*\*x/,
  /(?<!\\)\[a\]\(/,
  /(^|\n)[\s>#-]*BROKEN/,
  /(?<!\\)`y/,
];

/** Every text a message shows as markdown. */
const texts = (node: unknown): string[] => {
  if (Array.isArray(node)) return node.flatMap(texts);
  if (!node || typeof node !== "object") return [];
  const { type, content } = node as { type?: unknown; content?: unknown };
  return [
    ...(type === 10 && typeof content === "string" ? [content] : []),
    ...Object.values(node).flatMap(texts),
  ];
};

/** The scenes of one of the second files, with everything somebody typed turned against the message. */
export function typedNames(part: number) {
  beforeEach(() => {
    fakeDrawing();
  });
  afterEach(() => {
    typing.as = (words) => words;
    typing.text = (words) => words;
  });
  it
    .skipIf(brokenMode)
    .for(stored.filter((_, at) => at % NAME_PARTS === part - 1))(
    "$page $title mentions, links and breaks nothing",
    async ({ build }, { task }) => {
      Object.assign(task.meta, { typedNames: true });
      typing.as = (words) =>
        `${words.slice(0, 3)} ${hostile("https://x.example")}`;
      typing.text = (words) =>
        `${words.slice(0, 3)} ${hostile("https://y.example").replace("BROKEN", "# BROKEN")}`;
      const { messages } = await build();
      const bad = messages
        .flatMap(({ message }) => texts(message))
        .filter((text) => live.some((pattern) => pattern.test(text)));
      expect(bad).toEqual([]);
    },
  );
}
