import { Temporal } from "@js-temporal/polyfill";
import { describe, expect, it } from "vitest";
import { soon } from "../src/core/holidays";
import { themeLink, themeSheet } from "../src/shell/theme-sheet";
import { complete } from "../web/offline/files";

const day = (date: string) => Temporal.PlainDate.from(date);

describe("the files of a special theme", () => {
  it("names only the worn one", () => {
    expect(themeLink("pride")).toBe(
      `<link rel="stylesheet" href="${themeSheet("pride")}" data-theme-sheet="">`,
    );
    expect(themeSheet("pride")).toMatch(
      /^\/assets\/theme-pride-[\da-f]{8}\.css$/,
    );
    for (const plain of [undefined, "lime", "toString"])
      expect(themeLink(plain)).toBe("");
  });

  it("is fetched from three days before the first day", () => {
    expect(soon(day("2027-05-28"))).toBeUndefined();
    expect(soon(day("2027-05-29"))).toBe("pride");
    expect(soon(day("2027-05-31"))).toBe("pride");
    expect(soon(day("2027-06-01"))).toBeUndefined();
    expect(soon(day("2026-12-24"))).toBe("new-year");
  });

  it("may stand in a page that is kept, and no other file may", () => {
    const config = {
      app: "player" as const,
      files: ["/assets/a.js"],
      mark: "/assets/a.js",
      themes: { pride: ["/assets/theme-pride-01234567.css"] },
    };
    const page = (more: string) =>
      `<script src="/assets/a.js"></script><link href="${more}">`;
    expect(complete(page("/assets/theme-pride-01234567.css"), config)).toBe(
      true,
    );
    expect(complete(page("/assets/theme-pride-76543210.css"), config)).toBe(
      false,
    );
  });
});
