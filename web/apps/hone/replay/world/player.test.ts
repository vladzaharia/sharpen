import { Box3, BufferGeometry, Material, Mesh, Texture } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type PlayerLook, playerFigure } from "./player";

// A canvas that only takes down what was written on it.
const written: string[] = [];
const inks: { ink: string; alpha: number }[] = [];
const bars: number[] = [];
const paper = () => {
  vi.stubGlobal("document", {
    createElement: () => ({
      getContext: () => ({
        fillStyle: "",
        globalAlpha: 1,
        fillRect: (x: number) => bars.push(x),
        translate() {},
        scale() {},
        fillText(text: string) {
          written.push(text);
          inks.push({ ink: this.fillStyle, alpha: this.globalAlpha });
        },
      }),
    }),
  });
};
afterEach(() => {
  vi.unstubAllGlobals();
  written.length = 0;
  inks.length = 0;
  bars.length = 0;
});

const look: PlayerLook = {
  at: [40, 30],
  as: "seen",
  heading: 0,
  side: "a",
  color: 10,
  number: 18,
  kind: "skater",
  chosen: false,
  moved: false,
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
  it("writes a number in full black or white, sure or not", () => {
    paper();
    for (const faint of [false, true]) {
      drawn({ faint }).figure.dispose();
      // Yellow takes black, and a dark sweater white.
      drawn({ faint, color: 3 }).figure.dispose();
    }
    expect(inks.every((one) => one.alpha === 1)).toBe(true);
    expect(new Set(inks.map((one) => one.ink))).toEqual(
      new Set(["#0b1013", "#ffffff"]),
    );
    // Only the unsure ones have the broken line.
    expect(bars).toHaveLength(6);
  });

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
    const left = drawn({
      as: "hollow",
      moved: true,
      ghost: true,
      chosen: true,
    });
    expect(written).toEqual([]);
    expect(left.names).not.toContain("ring");
    // Moved and not seen: the number and the ring go with him.
    expect(drawn({ as: "hollow", moved: true, chosen: true }).names).toContain(
      "ring",
    );
    expect(written).not.toEqual([]);
    written.length = 0;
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

  it("wears the shirt's color on somebody who does not play", () => {
    paper();
    const cloth = (of: Partial<PlayerLook>) => {
      let value = "";
      drawn(of).figure.root.traverse((o) => {
        if (o instanceof Mesh && o.name === "shirt")
          value = (
            o.material as unknown as {
              uniforms: { cloth: { value: { getHexString(): string } } };
            }
          ).uniforms.cloth.value.getHexString();
      });
      return value;
    };
    expect(cloth({ kind: "other" })).toBe(cloth({ kind: "skater" }));
    expect(cloth({ kind: "unknown", color: null })).toBe(
      cloth({ color: null }),
    );
  });

  it("wears the film's true color, and an official never does", () => {
    paper();
    const worn = (
      of: Partial<PlayerLook>,
      part: "cloth" | "trim" = "cloth",
    ) => {
      let value = "";
      drawn(of).figure.root.traverse((o) => {
        if (o instanceof Mesh && o.name === "shirt")
          value = (
            o.material as unknown as {
              uniforms: Record<string, { value: { getHexString(): string } }>;
            }
          ).uniforms[part]?.value.getHexString() as string;
      });
      return value;
    };
    expect(worn({ kit: "#4d8bba" })).toBe("4d8bba");
    expect(worn({ kind: "official", kit: "#4d8bba" })).toBe("ffffff");
    // The trim too goes by the film's color, so it is never lost on a pale one.
    expect(worn({ color: 9, kit: "#a9d4f0" }, "trim")).toBe("0b1013");
    // A pale blue takes a dark number, though its code's cloth takes white.
    inks.length = 0;
    drawn({ color: 9, kit: "#a9d4f0" });
    expect(inks.map((one) => one.ink)).toEqual(["#0b1013"]);
  });

  it("keeps the chosen ring on a moved player", () => {
    const { names } = drawn({ chosen: true, moved: true });
    expect(names).toContain("ring");
    expect(names).toContain("moved");
  });

  it("never turns more than 55 degrees from whoever looks", () => {
    // The eye is south of the player; `deg` off the line to it, each way round.
    const off = (heading: number, as: PlayerLook["as"] = "seen") => {
      const { figure } = drawn({ heading, as, at: [0, 0] });
      figure.face({ x: 0, y: 20, z: 60 });
      figure.root.updateMatrixWorld(true);
      const front = figure.hull.getWorldDirection(figure.root.position.clone());
      const angle = (Math.atan2(front.x, front.z) * 180) / Math.PI;
      // Front and back both carry the number.
      return Math.min(Math.abs(angle), 180 - Math.abs(angle));
    };
    let last = off(-180);
    for (let heading = -180; heading <= 180; heading += 2) {
      const now = off(heading);
      expect(now).toBeLessThanOrEqual(55.01);
      expect(Math.abs(now - last)).toBeLessThan(8);
      last = now;
    }
    expect(off(0, "hollow")).toBeCloseTo(0);
    expect(off(137, "hollow")).toBeCloseTo(0);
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
    const { figure } = drawn({ chosen: true });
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
