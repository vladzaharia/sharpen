import { describe, expect, it } from "vitest";
import { drawPicture } from "../src/pictures/render";
import { drills, previewDrill } from "../src/training/practice";

const us = { name: "Ice Owls", short: "OWLS", primary: "#12617a" };
const PNG = [137, 80, 78, 71];

describe("training faces", () => {
  it("draws every drill of the catalogue", async () => {
    for (let i = 0; i < drills.length; i++) {
      const scene = previewDrill(i)?.pair.show;
      expect(scene, `drill ${i}`).toBeDefined();
      if (!scene) continue;
      const png = await drawPicture({
        face: "drill",
        alt: scene.title,
        data: {
          us,
          view: scene.view,
          tracks: scene.tracks,
          focus: scene.focus,
          cones: scene.cones,
          number: "8",
          stub: { day: "Drill", date: "6", rink: "minutes" },
        },
      });
      expect([...png.slice(0, 4)], `drill ${i}`).toEqual(PNG);
    }
  }, 60_000);

  it("draws a set", async () => {
    const png = await drawPicture({
      face: "set",
      alt: "Side plank, 30 seconds, set 1 of 3",
      data: {
        us,
        name: "Side plank",
        big: "30",
        word: "seconds",
        set: 1,
        sets: 3,
      },
    });
    expect([...png.slice(0, 4)]).toEqual(PNG);
  });
});
