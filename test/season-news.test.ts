import { describe, expect, it } from "vitest";
import { morning, spring } from "./scenes/03-season";
import { stored } from "./scenes/bench";
import { club } from "./scenes/club";

describe("a new season", () => {
  it("is said once a season and team, also after a restart", async () => {
    await stored(club("2026-12-21T08:00", spring), async (bench) => {
      const told = () =>
        bench.out.filter((out) =>
          JSON.stringify(out.message).includes("Winter 2027 is up"),
        );
      await morning(bench);
      const sent = told().length;
      expect(sent).toBeGreaterThan(0);
      expect(new Set(told().map((out) => out.reader)).size).toBe(sent);
      // What was said is kept in storage: a later start of the server reads it.
      await bench.inServer((_, sql) => sql.exec("DELETE FROM notices"));
      bench.at("2026-12-22T09:00");
      await bench.alarm(3);
      expect(told()).toHaveLength(sent);
    }).build();
  });
});
