import { describe, expect, it } from "vitest";
import type { HoneData } from "../../../../src/team/coaching/view";
import { sendable, unsent } from "./sendable";

const clip = (id: string, start: number, end: number) => ({
  id,
  at: start + 1,
  replay: { start, end },
  reel: "game-a",
});
const player = (id: string, clips: object[], game = "wolves") => ({
  id,
  findings: [{ key: "touch", games: [{ id: game, clips }] }],
});
const data = (players: object[], sent?: string[]) =>
  ({
    practice: {
      self: { id: "me" },
      roster: ["me", "moreau", "jonesy"].map((id) => ({
        id,
        name: id,
        number: "18",
      })),
    },
    evidence: { players },
    sent,
  }) as unknown as HoneData;
const moment = { game: "wolves", at: 34 };

describe("who can be sent a moment", () => {
  it("offers nobody without a clip of their own at that second", () => {
    expect(sendable(data([]), moment)).toEqual([]);
    expect(
      sendable(
        data([
          player("moreau", [clip("late", 40, 48)]),
          player("jonesy", [clip("other", 30, 38)], "sharks"),
          player("moreau", [{ id: "no-film", at: 34 }]),
          player("stranger", [clip("c", 30, 38)]),
        ]),
        moment,
      ),
    ).toEqual([]);
  });

  it("leaves the sender out", () => {
    const found = sendable(
      data([
        player("me", [clip("mine", 30, 38)]),
        player("moreau", [clip("theirs", 30, 38)]),
      ]),
      moment,
    );
    expect(found).toEqual([
      {
        player: "moreau",
        name: "moreau",
        number: "18",
        habit: "touch",
        game: "wolves",
        clip: "theirs",
        sent: false,
      },
    ]);
  });

  it("takes the clip whose middle is nearest, of two", () => {
    const [found] = sendable(
      data([player("moreau", [clip("early", 27, 35), clip("near", 30, 39)])]),
      moment,
    );
    expect(found?.clip).toBe("near");
  });

  it("says who already has that clip, and keeps to the film on screen", () => {
    const players = [player("jonesy", [clip("c", 30, 38)])];
    const two = [...players, player("moreau", [clip("d", 30, 38)])];
    expect(unsent(sendable(data(players, ["jonesy.c"]), moment))).toBe(false);
    expect(unsent(sendable(data(two, ["jonesy.c"]), moment))).toBe(true);
    expect(sendable(data(players, ["jonesy.c"]), moment)[0]?.sent).toBe(true);
    expect(sendable(data(players), { ...moment, reel: "game-b" })).toEqual([]);
  });
});
