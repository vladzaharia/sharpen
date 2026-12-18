import { describe, expect, it } from "vitest";
import { APP_MARK_ACCENTS } from "../src/core/app-names";
import {
  activeTeamColor,
  contrast,
  isTheme,
  palette,
  readTheme,
  themeColor,
  themeCookie,
} from "../src/core/theme";

describe("product colors", () => {
  it("uses vivid product accents while preserving the Rally pennant and original logo teal", () => {
    for (const [app, color] of [
      ["launcher", "#c9fa3d"],
      ["auth", "#ff941a"],
      ["player", "#14d6ff"],
      ["gameday", "#ff5064"],
      ["sharpening", "#24fa94"],
      ["dashboard", "#c9fa3d"],
    ] as const) {
      expect(themeColor(app, "app")).toBe(color);
      expect(themeColor(app, "team")).toBe(color);
      expect(themeColor(app, "lime")).toBe("#c9fa3d");
      expect(themeColor(app, "pride")).toBe("#ff87ad");
      expect(themeColor(app, "team", "#FFBC64")).toBe("#ffbc64");
    }
    expect(APP_MARK_ACCENTS.gameday).toEqual({
      ink: "#e5233f",
      snow: "#ff3b51",
    });
    expect(palette(themeColor("gameday", "app"))["--accent"]).toBe("#ff929e");
    expect(palette("#169b88")["--accent"]).toBe("#7fd3c2");
  });
  it("accepts only named preferences and complete opaque hex colors", () => {
    for (const value of ["app", "team", "lime", "pride"])
      expect(isTheme(value)).toBe(true);
    for (const value of [
      "constructor",
      "__proto__",
      "Team",
      "",
      "#123664",
      null,
      ["team"],
    ])
      expect(isTheme(value)).toBe(false);
    for (const color of [
      "",
      "red",
      "#fff",
      "#abcdef11",
      "#ffffff;",
      " #abcdef",
      "#abcdex",
    ]) {
      expect(() => palette(color)).toThrow(TypeError);
      expect(activeTeamColor([{ id: "a", color }])).toBeUndefined();
      expect(themeColor("player", "team", color)).toBe("#14d6ff");
    }
  });
  it("forgets a prior team on a club switch, ambiguous view, or access change", () => {
    const navy = { id: "a", color: "#123664" };
    const peach = { id: "b", color: "#FFBC64" };
    expect(activeTeamColor([navy])).toBe(navy.color);
    expect(activeTeamColor([navy, peach])).toBeUndefined();
    expect(activeTeamColor([navy, peach], "a")).toBe(navy.color);
    expect(activeTeamColor([navy, peach], "b")).toBe(peach.color);
    expect(activeTeamColor([navy], null)).toBeUndefined();
    expect(activeTeamColor([navy, navy], "a")).toBeUndefined();
    expect(activeTeamColor([peach], "a")).toBeUndefined();
    expect(activeTeamColor([{ id: "a", color: null }], "a")).toBeUndefined();
    expect(activeTeamColor(undefined, "a")).toBeUndefined();
  });
  it("keeps actual fills with legible labels, hover, focus, edges and selected surfaces", () => {
    const gray = Array.from(
      { length: 256 },
      (_, i) => `#${i.toString(16).padStart(2, "0").repeat(3)}`,
    );
    for (const fill of [
      ...gray,
      "#123664",
      "#000004",
      "#00ffff",
      "#0000ff",
      "#ff0000",
      "#ff3b51",
      "#ff5064",
      "#ff87ad",
      "#24fa94",
      "#ffd335",
      "#c9fa3d",
      "#14d6ff",
      "#ffbc64",
      "#facade",
    ]) {
      const tokens = palette(fill);
      const ink = tokens["--primary-ink"] === "#fff" ? "#ffffff" : "#000000";
      expect(tokens["--primary"]).toBe(fill);
      expect(tokens["--primary-hover"]).not.toBe(fill);
      for (const label of [fill, tokens["--primary-hover"]])
        expect(contrast(label, ink), label).toBeGreaterThanOrEqual(4.5);
      for (const surface of [
        "#101214",
        "#181b1e",
        "#222629",
        "#303539",
        "#393f43",
        tokens["--selected"],
        tokens["--selected-hover"],
      ]) {
        expect(
          contrast(tokens["--accent"], surface),
          fill,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrast(tokens["--primary-edge"], surface),
          fill,
        ).toBeGreaterThanOrEqual(3);
        expect(contrast("#f3f7f8", surface), fill).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe("device theme preference", () => {
  it("shares one validated choice among app hosts", () => {
    const url = new URL("https://stride.sharpen.here/?guild=23&team=42");
    const encoded = themeCookie("team", url);
    expect(encoded).toBe(
      "sharpen_theme=team; Domain=sharpen.here; Path=/; Max-Age=31536000; Secure; SameSite=Lax",
    );
    expect(readTheme("viewer=other; sharpen_theme=team; user=21")).toBe("team");
    expect(
      readTheme(themeCookie("pride", new URL("http://127.0.0.1:8886"))),
    ).toBe("pride");
    expect(
      themeCookie("pride", new URL("http://127.0.0.1:8886")),
    ).not.toContain("Domain=");
    expect(
      themeCookie("lime", new URL("http://rally.sharpen.localhost:8886")),
    ).toContain("Domain=sharpen.localhost;");
  });

  it("falls back safely on unknown, empty and ambiguous values", () => {
    for (const value of [
      null,
      "",
      "sharpen_theme=",
      "xsharpen_theme=team",
      "sharpen_theme=TEAL",
      "sharpen_theme=%23abcd00",
      "sharpen_theme=team; sharpen_theme=pride",
      "sharpen_theme=constructor",
    ]) {
      expect(readTheme(value)).toBe("app");
    }
  });
});
