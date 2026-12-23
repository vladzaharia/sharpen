import { describe, expect, it } from "vitest";
import { goalieCounters } from "../src/team/coaching/reads";
import { counterScene, sceneNumbers } from "../src/team/coaching/scenes";
import { type Metric, topics } from "../src/team/coaching/topics";
import { motion, type Pair, type Scene } from "../src/training/motion";
import { fromNet, isOurs } from "../src/training/scene";

// Every player of every scene, ours then theirs. A new player has to be
// placed on a side here.
const rosters: Record<string, [string, string]> = {
  scout0: ["F1 F2 F3", "D W"],
  scout1: ["D1 D2 G", "C W"],
  scout2: ["D1 D2 G W", "C D F"],
  scout3: ["D1 D2 G", "F W"],
  scout4: ["C D W", "F1 F2"],
  scout5: ["C W", "D1 D2"],
  scout6: ["D1 D2 G", "F S W"],
  scout7: ["C D1 D2 G", "D F"],
  scout8: ["C D W", "F1 F2"],
  scout9: ["F1 F2 F3", "C D G"],
  scout10: ["C D", "C W"],
  scout11: ["D1 D2 G", "F W"],
  scout12: ["D G W", "D F"],
  scout13: ["C D1 D2 G", "F1 F2"],
  scout14: ["C D1 D2 F", "D W"],
  scout15: ["D1 D2", "F W"],
  scout16: ["F1 F2", "G W"],
  scout17: ["A B", "D G"],
  onTime: ["C W", "D"],
  offside: ["C W", "D"],
  retrieval: ["A B", "F"],
  touch: ["D W", "F"],
  returning: ["D W", "C W"],
  change: ["C D W", "D"],
  postSeal: ["G", "A"],
  steer: ["G", "A"],
  goaliePass: ["A B G", ""],
  goalieSet: ["G", "A B"],
  hold: ["G", "A"],
  reset: ["G", "A B"],
  press1: ["C D W", "F"],
  press2: ["C D W", "1 2"],
  support: ["C D W", "1 2"],
  ownClear: ["D W", "D F"],
  finish: ["A B", ""],
};
const counters: Record<string, [string, string]> = {
  scout1: ["G", ""],
  scout2: ["G", "A B"],
  scout3: ["G", "A B"],
  scout6: ["G", "A"],
  scout7: ["B G", "A"],
  scout10: ["G", "A"],
  scout11: ["G", "A B"],
  scout12: ["G", "A B"],
  scout13: ["A B G", ""],
  scout14: ["G", "A"],
  scout16: ["A B G", ""],
  scout17: ["G", "A"],
};

function players(scene: Scene) {
  const ids = Object.keys(scene.tracks).filter((id) => id !== "p");
  const side = (ours: boolean) =>
    ids
      .filter((id) => isOurs(id) === ours)
      .map((id) => id.replace(/^-/, ""))
      .sort()
      .join(" ");
  return [side(true), side(false)];
}

const topicScenes = Object.entries(topics).map(
  ([key, topic]) => [key, motion[topic.scheme] as Pair] as const,
);
const counterScenes = Object.keys(goalieCounters).map(
  (key) => [key, counterScene(key as Metric) as Pair] as const,
);

describe("sides of a scene", () => {
  it.each(topicScenes)("%s places every player", (key, pair) => {
    for (const scene of [pair.show, pair.avoid])
      expect(players(scene)).toEqual(rosters[key]);
  });
  it.each(counterScenes)("%s in net places every player", (key, pair) => {
    for (const scene of [pair.show, pair.avoid])
      expect(players(scene)).toEqual(counters[key]);
  });
  it("leaves the practice drill's feeder a teammate", () => {
    expect(motion.d62?.show.tracks).toHaveProperty("A");
    expect(motion.d67?.show.tracks).toHaveProperty("A");
  });
});

describe("from the net", () => {
  const all = [...topicScenes, ...counterScenes].flatMap(([, pair]) => [
    pair.show,
    pair.avoid,
  ]);
  it("turns every scene with our goalie so his crease is at the bottom", () => {
    for (const scene of all) {
      const turned = fromNet(scene);
      expect(!!turned).toBe(!!scene.tracks.G);
      if (!turned) continue;
      expect(scene.bench).toBeUndefined();
      expect(Object.keys(turned.tracks)).toEqual(Object.keys(scene.tracks));
      const track = turned.tracks.G ?? [];
      const [x, y] =
        typeof track[0] === "number" ? track : (track[0] as number[]).slice(1);
      expect(x).toBeGreaterThan(20);
      expect(y).toBeGreaterThan(160);
    }
  });
  const scene: Scene = {
    ...(motion.d62?.show as Scene),
    view: [2, 20, 50, 30],
    tracks: { G: [13, 40], A: [[0, 30, 50]] },
    facing: [[0, 0]],
    cones: [[20, 45]],
  };
  it("keeps his right on the right", () => {
    const turned = fromNet(scene);
    // Facing up the ice from the left end, a greater y is on his right.
    expect(turned?.tracks).toEqual({ G: [40, 187], A: [[0, 50, 170]] });
    expect(turned?.view).toEqual([20, 148, 30, 50]);
    expect(turned?.cones).toEqual([[45, 180]]);
    expect(turned?.facing).toEqual([[0, -90]]);
    expect(turned?.turned).toBe(-90);
    expect(scene.tracks.G).toEqual([13, 40]);
  });
  it("turns the other way for the far net", () => {
    const turned = fromNet({
      ...scene,
      view: [148, 35, 50, 30],
      tracks: { G: [187, 45] },
    });
    expect(turned?.tracks.G).toEqual([40, 187]);
    expect(turned?.view).toEqual([20, 148, 30, 50]);
    expect(turned?.turned).toBe(90);
  });
});

describe("our numbers", () => {
  const show = (key: Metric) => motion[topics[key].scheme]?.show as Scene;
  it("names only the role the reviewed player played", () => {
    expect(sceneNumbers("onTime", show("onTime"), { number: 12 })).toEqual({
      W: "12",
    });
    expect(sceneNumbers("postSeal", show("postSeal"), { number: 0 })).toEqual({
      G: "0",
    });
  });
  it("names nobody without a known number or about their team", () => {
    expect(sceneNumbers("onTime", show("onTime"))).toEqual({});
    expect(sceneNumbers("onTime", show("onTime"), { number: 100 })).toEqual({});
    expect(sceneNumbers("scout0", show("scout0"), { number: 12 })).toEqual({});
  });
});
