import { describe, expect, it } from "vitest";
import usah from "../../../src/team/rules/books/usah/2025-29-r2.json";
import {
  momentOf,
  playOf,
  RULE_SIGNALS,
  SIGNAL_COUNT,
  SIGNAL_GROUPS,
  SIGNALS,
  type SignalName,
  signalRule,
} from "./signals";

describe("the referee's signals", () => {
  it("stand at rules that are in the book", () => {
    const keys = new Set(usah.entries.map((rule) => rule.key));
    for (const rule of Object.keys(RULE_SIGNALS))
      expect(keys, rule).toContain(rule);
  });

  it("are all listed once, each leading to a rule that shows it", () => {
    const listed = SIGNAL_GROUPS.flatMap(([, all]) => all);
    expect(SIGNAL_COUNT).toBe(29);
    expect(new Set(listed)).toEqual(new Set(Object.keys(SIGNALS)));
    for (const name of listed)
      expect(RULE_SIGNALS[signalRule(name)], name).toContain(name);
  });

  it("draw a still and every moment of their movement without a broken number", () => {
    for (const name of Object.keys(SIGNALS) as SignalName[]) {
      expect(momentOf(name, "s"), name).not.toMatch(/NaN|undefined/);
      const play = playOf(name, "s");
      for (let at = 0; at < 4000; at += 90)
        expect(play(at) ?? "", name).not.toMatch(/NaN|undefined/);
      expect(play(60_000)).toBeNull();
    }
  });
});
