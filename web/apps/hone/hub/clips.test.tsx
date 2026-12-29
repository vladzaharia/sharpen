import { describe, expect, it, vi } from "vitest";
import { keyOf } from "../../../../src/team/coaching/report-key";
import type { HubData } from "../data";
import { moments } from "../replay/moments";
import { latestClips, playVisit } from "./clips";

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

describe("the large clip of Overview", () => {
  const self = { id: "one", name: "Hollander", number: "24" };
  const held = (key: string, clip: string) => ({
    key,
    hits: 1,
    seen: 2,
    unclear: 0,
    games: [
      {
        id: "g",
        title: "Wolves",
        at: 0,
        hits: 1,
        seen: 2,
        clips: [{ id: clip, angle: "rink", at: 40, matched: false }],
      },
    ],
  });
  const read = {
    name: "Ice Owls",
    practice: { self, roster: [self] },
    reviews: [],
    evidence: {
      personal: [held("support", "mine")],
      team: [held("retrieval", "ours")],
      players: [{ id: "one", findings: [held("support", "mine")] }],
      scouts: [],
      matchups: [],
    },
  } as unknown as HubData;
  const film = { id: "game-1", game: "g", startsAt: 0, opponent: "Wolves" };
  const press = (key: string, clip: string, staff: boolean) =>
    playVisit(read, staff, film as never, {
      key: key as never,
      clip,
      start: 36,
    });
  const onDate = (subject: string, detail: string, watch: string) => ({
    page: "date",
    game: "g",
    detail,
    filters: { subject },
    watch,
  });

  it("opens the date of the subject that holds the clip", () => {
    expect(press("support", "mine", false)).toEqual(
      onDate("personal", "support", "mine"),
    );
    expect(press("retrieval", "ours", false)).toEqual(
      onDate("team", "retrieval", "ours"),
    );
    // A Captain's own clip stands under their name among Players.
    expect(press("support", "mine", true)).toEqual(
      onDate(`player-${keyOf("one")}`, "support", "mine"),
    );
  });

  it("opens the replay where no date holds the clip", () => {
    expect(press("scout4", "theirs", false)).toEqual({
      page: "replays",
      game: "game-1",
      at: 36,
    });
  });
});
