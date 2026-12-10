import { describe, expect, it } from "vitest";
import { BOOKS } from "../src/team/rules/books/books";
import khl from "../src/team/rules/books/khl/2026-09-15-r1.json";
import usah from "../src/team/rules/books/usah/2025-29-r1.json";
import { validateBooks } from "../src/team/rules/books/validate";
import { KHL_2026_09_15 } from "../src/team/rules/seed/khl-2026-09-15";
import { VALUE_KEYS } from "../src/team/rules/values";

const files = [
  { path: "khl/2026-09-15-r1.json", data: khl },
  { path: "usah/2025-29-r1.json", data: usah },
];
// The registry's `ruleFormat` and `links` are entered by each book's drafting
// package; these stand in for them so the files can be validated now.
const books = BOOKS.map((book) => ({
  ...book,
  ruleFormat: ".{1,40}",
  links: { page: "https://example.test" },
}));
const claims = (data: unknown) =>
  (data as { claims: Record<string, Record<string, unknown>> }).claims;

describe("rulebook revision files", () => {
  it("pass the validator, floors across both books included", () => {
    expect(validateBooks(books, files)).toEqual([]);
  });

  it("claim all 25 keys in each file", () => {
    for (const data of [khl, usah])
      expect(Object.keys(claims(data)).sort()).toEqual([...VALUE_KEYS].sort());
  });

  it("hold the seed's values key by key", () => {
    expect(KHL_2026_09_15.values).toHaveLength(20);
    for (const { key, value } of KHL_2026_09_15.values) {
      const own = claims(khl)[key];
      const resolved = own?.inherit ? claims(usah)[key] : own;
      expect(resolved?.value, key).toEqual(value);
    }
  });

  it("leave every other key unset, the league's five with leagueDecides", () => {
    const seeded = new Set(KHL_2026_09_15.values.map((v) => v.key));
    for (const key of VALUE_KEYS.filter((k) => !seeded.has(k))) {
      expect(claims(khl)[key], key).toEqual({
        unset: true,
        leagueDecides: true,
      });
      expect(claims(usah)[key], key).toEqual({ unset: true });
    }
    const held = VALUE_KEYS.filter((k) => "value" in (claims(usah)[k] ?? {}));
    expect(held.sort()).toEqual(
      [
        "forfeit_below",
        "game_misconduct_games",
        "match_minimum",
        "start_minimum",
      ].sort(),
    );
  });

  it("are unchecked", () => {
    for (const data of [khl, usah])
      expect(JSON.stringify(data)).not.toMatch(/verif|signature|checked by/i);
  });
});
