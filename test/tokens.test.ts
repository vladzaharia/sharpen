import { describe, expect, it } from "vitest";
import { palette } from "../packages/ui/src/palette";
import {
  breakpoints,
  durations,
  media,
  SLOPE,
  type SpringName,
  springs,
  volumes,
} from "../packages/ui/src/tokens";
import styles from "../packages/ui/src/tokens.css?raw";
import source from "../packages/ui/src/tokens.ts?raw";
import { climb, sampleSpring } from "../scripts/token-styles";
import { APP_NAMES, type AppId } from "../src/core/app-names";
import { playerPaths } from "../src/core/player-paths";
import { volumeOf } from "../src/shell/volume";

const names = Object.keys(springs) as SpringName[];

describe("tokens", () => {
  it("writes every edge from one slope", () => {
    expect(climb(SLOPE)).toBe("0.0875");
    expect(source).not.toContain("0.0875");
    const angles = [...styles.matchAll(/--(cut|slope): (\S+);/g)];
    expect(new Set(angles.map((match) => match[2]))).toEqual(
      new Set([`-${SLOPE}deg`, "0deg"]),
    );
    for (const { cut, line } of Object.values(volumes)) {
      expect([0, SLOPE]).toContain(cut);
      expect([0, cut]).toContain(line);
    }
  });

  it("asks for a width in em and for the same one everywhere", () => {
    expect(media).toEqual({
      side: `(min-width: ${breakpoints.side / 16}em)`,
      three: `(min-width: ${breakpoints.three / 16}em)`,
    });
    for (const [query] of styles.matchAll(/\(min-width: [^)]+\)/g))
      expect(Object.values(media)).toContain(query);
  });
});

describe("springs", () => {
  it.each(names)(
    "%s starts, passes its end a little and rests there",
    (name) => {
      const { mass, stiffness, damping } = springs[name];
      expect(damping ** 2).toBeLessThan(4 * mass * stiffness);
      const { stops } = sampleSpring(name);
      expect(stops[0]).toBe(0);
      expect(stops.at(-1)).toBe(1);
      expect(Math.max(...stops)).toBeGreaterThan(1);
      expect(Math.max(...stops)).toBeLessThan(1.1);
      expect(Math.abs((stops.at(-2) ?? 0) - 1)).toBeLessThan(0.01);
    },
  );

  it("rests when the movement it was made for ends", () => {
    for (const [name, time] of [
      ["settle", durations.reorder],
      ["hop", durations.enter],
      ["digit", durations.digits],
      ["pop", durations.enter],
    ] as const)
      expect(Math.abs(sampleSpring(name).milliseconds - time)).toBeLessThan(5);
  });

  it("goes 9 px past a line change that comes 92 px", () => {
    expect(Math.max(...sampleSpring("hop").stops) * 92 - 92).toBeCloseTo(9, 0);
  });
});

describe("the volume of a page", () => {
  it("is loud for players, working at the bench and calm in the office", () => {
    expect(volumeOf("player", playerPaths.home)).toBe("loud");
    expect(volumeOf("player", playerPaths.settings)).toBe("loud");
    expect(volumeOf("gameday", "/apps/gameday")).toBe("loud");
    expect(volumeOf("launcher", "/apps")).toBe("loud");
    expect(volumeOf("auth", "/signin")).toBe("loud");
    expect(volumeOf("sharpening", "/apps/sharpening/hollows")).toBe("working");
    expect(volumeOf("dashboard", "/teams")).toBe("calm");
  });

  it("is loud for the credits, which stand at an address of settings", () => {
    for (const path of [playerPaths.settings, "/apps/gameday/team/settings"])
      expect(volumeOf("player", `${path}?team=t1&tab=extra-usage`)).toBe(
        "loud",
      );
    // Rally's settings stand over its first page, which stays loud whatever the tab.
    expect(volumeOf("gameday", "/apps/gameday/team/settings")).toBe("loud");
    expect(
      volumeOf("sharpening", "/apps/sharpening/settings?tab=extra-usage-old"),
    ).toBe("calm");
    expect(volumeOf("dashboard", "/settings?tab=extra-usage")).toBe("calm");
  });

  it("is calm for setup, platform and settings in every app", () => {
    for (const app of Object.keys(APP_NAMES) as AppId[])
      for (const path of ["/settings/hone", "/setup", "/platform/clubs"])
        expect(volumeOf(app, path)).toBe("calm");
    expect(volumeOf("gameday", "/apps/gameday/settings-old")).toBe("loud");
  });
});

it("keeps the light a palette gives an edge", () => {
  expect(palette("#15366b")["--primary-edge"]).toBe("#5496ff");
});

it("remakes what is made of the page's tones where the page stays black", () => {
  const night = styles.match(/\n {2}\[data-night\] \{[^}]*\}/)?.[0];
  expect(night).toContain("--block: var(--ground);");
});
