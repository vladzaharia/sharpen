import { describe, expect, it } from "vitest";
import registered from "../src/discord-emoji-ids.json" with { type: "json" };
import { jerseyEmoji, scoreEmoji } from "../src/emojis";
import { jersey } from "../src/team/players-card";

const emoji = (name: string) => {
  const entry = (
    registered.emojis as Record<string, { id: string; name: string }>
  )[name];
  return `<:${entry?.name}:${entry?.id}>`;
};

describe("jersey emoji", () => {
  it("is always the two-digit emoji", () => {
    expect(jerseyEmoji("7")).toBe(emoji("number_07"));
    expect(jerseyEmoji("07")).toBe(emoji("number_07"));
    expect(jerseyEmoji("87")).toBe(emoji("number_87"));
    expect(jerseyEmoji("00")).toBe(emoji("number_00"));
  });

  it("keeps 0 apart from 00 and never uses a score digit", () => {
    expect(jerseyEmoji("0")).toBe("#0");
    expect(jerseyEmoji("0")).not.toBe(emoji("number_0"));
  });

  it("falls back to plain text for a number it has no emoji for", () => {
    expect(jerseyEmoji("100")).toBe("#100");
    expect(jerseyEmoji("A7")).toBe("#A7");
    expect(jerseyEmoji(" 7 ")).toBe(emoji("number_07"));
    expect(jerseyEmoji("")).toBe("");
  });

  it("is what the roster lines show", () => {
    expect(jersey("7", "Jane")).toBe(`${emoji("number_07")} Jane`);
    expect(jersey("", "Jane")).toBe("Jane");
  });
});

describe("score emoji", () => {
  it("is one digit emoji per digit", () => {
    expect(scoreEmoji(7)).toBe(emoji("number_7"));
    expect(`${scoreEmoji(7)}–${scoreEmoji(2)}`).toBe(
      `${emoji("number_7")}–${emoji("number_2")}`,
    );
    expect(scoreEmoji(10)).toBe(`${emoji("number_1")}${emoji("number_0")}`);
    expect(scoreEmoji(0)).toBe(emoji("number_0"));
  });
});

const sources = {
  ...import.meta.glob<string>("../src/**/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
  ...import.meta.glob<string>("../web/**/*.{ts,tsx}", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
};

describe("number emoji keys", () => {
  it("are built only in emojis.ts", () => {
    const building = /number_(?:\$|`|["'])|["'`]number_["'`]/;
    const offenders = Object.entries(sources)
      .filter(([file]) => !file.endsWith("/src/emojis.ts"))
      .filter(([, text]) => building.test(text))
      .map(([file]) => file);
    expect(offenders).toEqual([]);
  });
});
