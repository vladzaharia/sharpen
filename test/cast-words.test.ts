import { describe, expect, it } from "vitest";

/**
 * Example people are the cast of src/review/cast.ts. These names stood for them
 * before, and none of them comes back into the words listed below.
 */
const OLD_NAMES = `
  Kim Sam Moe Bo Rae Tay Nik Ola Gus Lu Jo Jin Mel Ren Ali Pat Dee Sol Remy Cole
  Dana Ravi Mika Pia Otto Priya Grace Robin Rowan Vic Dot Jules Lou Alex Jordan
  Ortiz Diaz Chen Allen Shah Liu Boucher Mo Max
`
  .trim()
  .split(/\s+/);
const OLD = new RegExp(`\\b(?:${OLD_NAMES.join("|")})\\b`, "g");

/**
 * Real words that look like an old name: the file, the text around it and why
 * it stays. The text is taken out before the walk.
 */
const KEPT: { file: RegExp; text: RegExp; why: string }[] = [];

/** Every place words about example people are written. Add a folder here. */
const WORDS = Object.fromEntries(
  Object.entries<string>({
    ...import.meta.glob<string>("../web/docs/pages/**/*.{html,md}", {
      eager: true,
      query: "?raw",
      import: "default",
    }),
    ...import.meta.glob<string>(
      "../web/docs/development/**/*.{html,md,ts,tsx}",
      { eager: true, query: "?raw", import: "default" },
    ),
    ...import.meta.glob<string>("../web/parts/**/*.{html,ts,tsx}", {
      eager: true,
      query: "?raw",
      import: "default",
    }),
    ...import.meta.glob<string>("../scripts/parts/**/*.mjs", {
      eager: true,
      query: "?raw",
      import: "default",
    }),
    ...import.meta.glob<string>("../assets/activity/*.md", {
      eager: true,
      query: "?raw",
      import: "default",
    }),
    ...import.meta.glob<string>("./scenes/**/*.ts", {
      eager: true,
      query: "?raw",
      import: "default",
    }),
    ...import.meta.glob<string>("./helpers/guide-*.ts", {
      eager: true,
      query: "?raw",
      import: "default",
    }),
    ...import.meta.glob<string>("../web/docs/discord-examples.json", {
      eager: true,
      query: "?raw",
      import: "default",
    }),
    ...import.meta.glob<string>("../assets/activity/*.svg", {
      eager: true,
      query: "?raw",
      import: "default",
    }),
    ...import.meta.glob<string>("../scripts/activity-reel/*.{js,mjs}", {
      eager: true,
      query: "?raw",
      import: "default",
    }),
    // Tests that only need any name keep theirs.
  }).filter(([file]) => !/\.test\.tsx?$/.test(file)),
);

const found = (file: string, source: string) => {
  const text = KEPT.filter((kept) => kept.file.test(file)).reduce(
    (rest, kept) => rest.replace(kept.text, ""),
    source,
  );
  return text
    .split("\n")
    .flatMap((line, index) =>
      [...line.matchAll(OLD)].map(([name]) => `${file}:${index + 1} ${name}`),
    );
};

describe("example people", () => {
  it("are read from the guides, the scenes, the examples and the pictures", () => {
    const files = Object.keys(WORDS);
    for (const folder of [
      "docs/pages/",
      "docs/development/",
      "web/parts/",
      "scripts/parts/",
      "scenes/",
      "helpers/guide-",
      "docs/discord-examples.json",
      "activity/gallery-",
      "scripts/activity-reel/",
    ])
      expect(files.some((file) => file.includes(folder))).toBe(true);
  });

  it("are the cast, never an old name", () => {
    expect(
      Object.entries(WORDS).flatMap(([file, source]) => found(file, source)),
    ).toEqual([]);
  });
});
