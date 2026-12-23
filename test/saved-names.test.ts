import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { cleanName, Profiles } from "../src/profiles";
import { workshop } from "./helpers";

describe("a name someone saves", () => {
  it.each([
    ["Ann\u202E", "Ann"],
    ["Ann\u2067", "Ann"],
    ["\u200BAnn\u2060\uFEFF", "Ann"],
    ["Ann\u0085\u009B\u2028Lee\n", "AnnLee"],
    ["Ann\u{E0041}\u{E0042}", "Ann"],
  ])("loses characters that cannot be seen (%j)", (input, kept) => {
    expect(cleanName(input)).toBe(kept);
  });

  it.each([
    "Zoë O'Brien",
    "می\u200Cروم",
    "क्\u200Dष",
    "王小明",
    "Ann \u{1F469}\u200D\u{1F692}",
    "Ann \u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}",
  ])("keeps scripts and emoji (%j)", (name) => {
    expect(cleanName(name)).toBe(name);
  });

  it.each(["\u200B\u200D\u2060", "\u3164", "\u2800 \u00A0", "\uFE0F"])(
    "is empty when nothing can be seen (%j)",
    (input) => {
      expect(cleanName(input)).toBe("");
    },
  );

  it("is required of a team", async () => {
    await runInDurableObject(workshop(), (_, state) => {
      expect(() =>
        new Profiles(state.storage.sql).saveTeam({ name: "\u200B\u3164" }),
      ).toThrow("Enter a team name.");
    });
  });
});
