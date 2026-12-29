import { describe, expect, it, vi } from "vitest";
import type { HubData } from "../data";
import { moments } from "../replay/moments";
import { latestClips } from "./clips";

vi.mock("../replay/moments", () => ({ moments: vi.fn() }));
vi.mock("../replay/answer", () => ({
  Answer: () => null,
  answered: () => false,
}));

const game = { game: "g", startsAt: 0, opponent: "Wolves" };
const data = { replays: [game], now: 0 } as unknown as HubData;
const found = (...keys: string[]) =>
  vi.mocked(moments).mockReturnValue(
    keys.map((key) => ({
      moment: { id: key, key, goalie: true },
    })) as unknown as ReturnType<typeof moments>,
  );

describe("latestClips for a goalie", () => {
  it("leaves out a skater's play and keeps what a goalie answers", () => {
    found("support", "scout14", "goalieSet");
    expect(latestClips(data, false)?.list.map((m) => m.key)).toEqual([
      "scout14",
      "goalieSet",
    ]);
  });

  it("has none when every play is a skater's", () => {
    found("support");
    expect(latestClips(data, false)).toBeUndefined();
  });
});
