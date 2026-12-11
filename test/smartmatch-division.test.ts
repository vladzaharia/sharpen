import { describe, expect, it } from "vitest";
import golden from "./fixtures/smartmatch-empty-golden.json";
import { snapshot } from "./smartmatch-golden";

describe("empty division tables", () => {
  it("give byte-identical model rows, versions and lineups", async () => {
    const now = JSON.parse(JSON.stringify(await snapshot()));
    expect(now).toEqual(golden);
  });
});
