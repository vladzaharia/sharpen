import { afterEach, describe, expect, it, vi } from "vitest";
import { EMOJI_FAMILY_MEANING, EMOJI_MEANING } from "../src/emojis";

const duties = [
  "beer",
  "pucks",
  "water",
  "snacks",
  "laundry",
  "scorekeeper",
] as const;

afterEach(() => {
  vi.doUnmock("../src/discord-emoji-ids.json");
  vi.resetModules();
});

async function withIds(emojis: Record<string, unknown>) {
  vi.resetModules();
  vi.doMock("../src/discord-emoji-ids.json", () => ({
    default: { applicationId: "1", emojis },
  }));
  return import("../src/team/duties-discord");
}
const who = (...duty: string[]) =>
  ({
    duties: duty.map((d, at) => ({
      duty: d,
      personId: `p${at}`,
      name: ["Kim", "Bo"][at] ?? "Al",
    })),
  }) as never;

describe("duty emoji", () => {
  it("gives each duty its own meaning in the table", () => {
    for (const duty of duties)
      expect(EMOJI_MEANING).toHaveProperty(`duty_${duty}`);
    expect(Object.keys(EMOJI_FAMILY_MEANING)).not.toContain("duty_");
  });

  it("puts each duty's emoji beside its word on the duty line", async () => {
    const { dutyLine } = await withIds({
      duty_pucks: { id: "11111111111111111", name: "duty_pucks" },
      duty_water: { id: "22222222222222222", name: "duty_water" },
    });
    expect(dutyLine(who("pucks", "water"))).toBe(
      "<:duty_pucks:11111111111111111> Pucks Kim · <:duty_water:22222222222222222> Water Bo",
    );
  });

  it("reads as words alone while an emoji has no registered id", async () => {
    const { dutyLine } = await withIds({});
    const line = dutyLine(who("pucks", "water"));
    expect(line).toBe("Pucks Kim · Water Bo");
    expect(line).not.toContain("undefined");
  });
});
