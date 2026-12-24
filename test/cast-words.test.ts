import { describe, expect, it } from "vitest";

/**
 * Example people are the cast of src/review/cast.ts. These names stood for them
 * before, and none of them comes back into the words listed below.
 */
const OLD_NAMES = [
  ..."Kim Sam Moe Bo Rae Tay Nik Ola Gus Lu Jo Jin Mel Ren Ali Pat Dee Sol".split(
    " ",
  ),
  ..."Remy Cole Dana Ravi Mika Pia Otto Priya Grace Robin Rowan Vic Dot".split(
    " ",
  ),
  ..."Jules Lou Alex Jordan Ortiz Diaz Chen Allen Shah Liu Boucher Mo Max".split(
    " ",
  ),
];
const OLD = new RegExp(`\\b(?:${OLD_NAMES.join("|")})\\b`, "g");

/**
 * Real words that look like an old name: the file, the text around it and why
 * it stays. The text is taken out before the walk.
 */
const KEPT: { file: RegExp; text: RegExp; why: string }[] = [];

/** Every place words about example people are written. Add a folder here. */
const WORDS = import.meta.glob<string>(
  [
    "../web/docs/pages/**/*.{html,md}",
    "../web/docs/development/**/*.{html,md,ts,tsx}",
    "../web/parts/**/*.{html,ts,tsx}",
    "../scripts/parts/**/*.mjs",
    "../assets/activity/*.md",
    // Tests that only need any name keep theirs.
    "!../**/*.test.{ts,tsx}",
  ],
  { eager: true, query: "?raw", import: "default" },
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
  it("are read from the guides, the examples and the samples", () => {
    const files = Object.keys(WORDS);
    for (const folder of [
      "docs/pages/",
      "docs/development/",
      "web/parts/",
      "scripts/parts/",
    ])
      expect(files.some((file) => file.includes(folder))).toBe(true);
  });

  it("are the cast, never an old name", () => {
    expect(
      Object.entries(WORDS).flatMap(([file, source]) => found(file, source)),
    ).toEqual([]);
  });
});
