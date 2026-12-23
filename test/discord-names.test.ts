import { afterEach, describe, expect, it } from "vitest";
import { typing } from "./scenes/club";
import type { Scene } from "./scenes/scene";
import { brokenMode } from "./team-stub";

const stored = Object.values(
  import.meta.glob<Scene[] | undefined>("./scenes/*.ts", {
    eager: true,
    query: "",
    import: "default",
  }),
)
  .flatMap((module) => module ?? [])
  .flatMap((scene) => ("build" in scene ? [scene] : []));

const hostile = "<@123> <@&1> **x** [a](https://x.example)\nBROKEN `y";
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

afterEach(() => {
  typing.as = (words) => words;
});

describe.skipIf(brokenMode)("typed names in messages", () => {
  it.for(stored)(
    "$page $title mentions, links and breaks nothing",
    async ({ build }, { task }) => {
      Object.assign(task.meta, { typedNames: true });
      typing.as = (words) => `${words.slice(0, 3)} ${hostile}`;
      const { messages } = await build();
      const bad = messages
        .flatMap(({ message }) => texts(message))
        .filter((text) => live.some((pattern) => pattern.test(text)));
      expect(bad).toEqual([]);
    },
  );
});
