import { describe, expect, it } from "vitest";
import { EMOJI_FAMILY_MEANING, EMOJI_MEANING } from "../src/emojis";

const duties = [
  "beer",
  "pucks",
  "water",
  "snacks",
  "laundry",
  "scorekeeper",
] as const;

describe("duty emoji", () => {
  it("gives each duty its own meaning in the table", () => {
    for (const duty of duties)
      expect(EMOJI_MEANING).toHaveProperty(`duty_${duty}`);
    expect(Object.keys(EMOJI_FAMILY_MEANING)).not.toContain("duty_");
  });
});
