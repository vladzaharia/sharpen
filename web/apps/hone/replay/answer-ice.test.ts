import { expect, it } from "vitest";
import { motion } from "../../../../src/training/motion";
import { boardOf, playOf } from "./answer-ice";

it("never sets the puck on a collar, where it looks like a head", () => {
  const heads: string[] = [];
  let seen = 0;
  for (const [id, { show }] of Object.entries(motion)) {
    if (!show.tracks.p) continue;
    const play = playOf(show);
    const board = boardOf(play, { width: 640, height: 480, tan: 0.1 });
    for (let time = 0; time <= 100; time += 5) {
      const { men, puck } = board.at(time);
      if (!puck) continue;
      seen++;
      for (const [i, role] of play.roles.entries()) {
        const [x, y] = men[i] ?? [0, 0];
        const man = board.size * role.scale;
        const up = y - puck[1];
        if (
          Math.abs(puck[0] - x) < man * 0.2 &&
          up > man * 0.3 &&
          up < man * 0.72
        )
          heads.push(`${id} ${role.id} ${time}: ${(up / man).toFixed(2)}`);
      }
    }
  }
  expect(seen).toBeGreaterThan(100);
  expect(heads).toEqual([]);
});
