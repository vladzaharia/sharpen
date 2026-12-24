import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { escapeMarkdown, escapeText } from "../src/markdown";
import { typing } from "./scenes/club";
import type { Scene } from "./scenes/scene";
import { fakeDrawing } from "./support/drawing";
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

afterEach(() => {
  typing.as = (words) => words;
  typing.text = (words) => words;
});

describe("typed words", () => {
  it("leaves no address in a name to open", () => {
    expect(escapeMarkdown("Ice https://x.example")).not.toContain("https://");
  });

  it("keeps a plain address in a text and its lines", () => {
    expect(
      escapeText(
        "Forms: https://x.example/a_b?c=1#d.\n(https://y.example/e_(f))",
      ),
    ).toBe(
      "Forms: <https://x.example/a_b?c=1#d>.\n\\(<https://y.example/e_(f)>\\)",
    );
  });

  it("escapes a disguised link, a mention and markup in a text", () => {
    expect(escapeText("[a](https://x.example) <@1> **x**")).toBe(
      "\\[a\\]\\(<https://x.example>\\) \\<@\u200b1\\> \\*\\*x\\*\\*",
    );
  });

  it("opens no address that was cut short", () => {
    expect(escapeText("https://x.example/long…")).not.toContain("https://");
  });
});

describe.skipIf(brokenMode)("typed names in messages", () => {
  beforeEach(() => {
    fakeDrawing();
  });

  it.for(stored)(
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
});

it("a very long run of dots stays words, in an address or out of one", () => {
  const dots = ".".repeat(100_000);
  expect(escapeText(dots)).toBe(dots);
  expect(escapeText(`https://a.example/${dots}a`)).toBe(
    `https:\u200b//a.example/${dots}a`,
  );
  expect(escapeText("https://a.example/b...")).toBe("<https://a.example/b>...");
});
