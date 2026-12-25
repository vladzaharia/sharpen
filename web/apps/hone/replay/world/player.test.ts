import { Box3, BufferGeometry, Material, Mesh, Texture } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type PlayerLook, playerFigure } from "./player";

// A canvas that only takes down what was written on it.
const written: string[] = [];
const paper = () => {
  vi.stubGlobal("document", {
    createElement: () => ({
      getContext: () => ({
        fillRect() {},
        translate() {},
        scale() {},
        fillText: (text: string) => written.push(text),
      }),
    }),
  });
};
afterEach(() => {
  vi.unstubAllGlobals();
  written.length = 0;
});

const look: PlayerLook = {
  at: [40, 30],
  as: "seen",
  heading: 0,
  side: "a",
  color: 10,
  number: 18,
  kind: "skater",
  mark: "none",
};
const drawn = (of: Partial<PlayerLook> = {}) => {
  const figure = playerFigure();
  figure.set({ ...look, ...of });
  figure.root.updateMatrixWorld(true);
  const names: string[] = [];
  figure.root.traverse((o) => {
    if (o instanceof Mesh && o !== figure.hull) names.push(o.name);
  });
  return { figure, names };
};

describe("player", () => {
  it("stands where the look says", () => {
    const { figure } = drawn();
    expect(figure.root.position.toArray()).toEqual([40, 0, -30]);
  });

  it("draws without a heading, a number or a color", () => {
    paper();
    expect(drawn({ heading: null }).names).not.toContain("wedge");
    written.length = 0;
    expect(drawn({ number: null }).names).toContain("shirt");
    expect(written).toEqual([]);
    expect(drawn({ color: null }).names).toContain("shirt");
    expect(written).toEqual(["18"]);
  });

  it("shows each way of knowing differently", () => {
    paper();
    const color = (as: PlayerLook["as"]) => {
      const { figure, names } = drawn({ as });
      let shirt = "";
      figure.root.traverse((o) => {
        if (o instanceof Mesh && o.name === "shirt")
          shirt = (
            o.material as unknown as {
              uniforms: { cloth: { value: { getHexString(): string } } };
            }
          ).uniforms.cloth.value.getHexString();
      });
      return { shirt, names };
    };
    expect(color("worked").shirt).not.toBe(color("seen").shirt);
    const hollow = color("hollow").names;
    expect(hollow).toContain("hollow");
    for (const solid of ["shirt", "shadow", "wedge"])
      expect(hollow).not.toContain(solid);
    written.length = 0;
    drawn({ as: "hollow", mark: "moved" });
    expect(written).toEqual([]);
    drawn({ as: "hollow", number: null });
    expect(written).toEqual([]);
  });

  it("turns the way a made-up facing says, over the way of going", () => {
    const front = (of: Partial<PlayerLook>) =>
      drawn(of).figure.hull.getWorldDirection(
        drawn().figure.root.position.clone(),
      );
    const going = front({ heading: 0 });
    expect(going.x).toBeCloseTo(1);
    const facing = front({
      heading: 0,
      facing: { deg: 180, off: 5, as: "seen" },
    });
    expect(facing.x).toBeCloseTo(-1);
  });

  it("lies flat with the number up", () => {
    const { figure } = drawn();
    figure.lie(1);
    figure.root.updateMatrixWorld(true);
    const out = figure.hull.getWorldDirection(figure.root.position.clone());
    expect(out.y).toBeCloseTo(1);
  });

  it("keeps everything of the sweater inside the hull", () => {
    paper();
    for (const kind of ["skater", "goalie", "official"] as const) {
      const { figure } = drawn({ kind });
      const hull = new Box3()
        .setFromObject(figure.hull, true)
        .expandByScalar(0.01);
      figure.root.traverse((o) => {
        if (o instanceof Mesh && ["shirt", "print"].includes(o.name))
          expect(hull.containsBox(new Box3().setFromObject(o, true))).toBe(
            true,
          );
      });
    }
  });

  it("leaves nothing when disposed", () => {
    paper();
    const freed = new Set<unknown>();
    for (const type of [BufferGeometry, Material, Texture]) {
      const real = type.prototype.dispose;
      vi.spyOn(type.prototype, "dispose").mockImplementation(function (
        this: never,
      ) {
        freed.add(this);
        real.call(this);
      });
    }
    const { figure } = drawn({ mark: "chosen" });
    const held = new Set<unknown>();
    figure.root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      held.add(o.geometry).add(o.material);
      const map = (o.material as { map?: Texture }).map;
      if (map) held.add(map);
    });
    figure.dispose();
    for (const thing of held) expect(freed.has(thing)).toBe(true);
    expect(figure.root.children).toEqual([]);
    vi.restoreAllMocks();
  });
});
