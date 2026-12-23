import { describe, expect, it, vi } from "vitest";
import type { HubData } from "../data";
import { Playhead } from "../film";
import type { HomeProps } from "../hub";
import { moments } from "../replay/moments";
import { clipsBlock, latestClips } from "./clips";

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

  it("has no clips block when every play is a skater's", () => {
    found("support");
    expect(latestClips(data, false)).toBeUndefined();
  });

  it.each([
    ["keeps the film side black, as a skater's", false, true],
    ["lights a save made in time", true, false],
  ])("%s", (_, matched, quiet) => {
    found("goalieSet");
    const clips = latestClips(data, false);
    if (!clips?.list[0]) throw new Error("no clips");
    clips.list[0].matched = matched;
    const props = { data } as unknown as HomeProps;
    const film = new Playhead({ id: clips.game.id, start: 0, end: 10 });
    expect(
      clipsBlock(props, clips, film, { index: 0, side: "film" }, () => {})
        .quiet,
    ).toBe(quiet);
  });
});
