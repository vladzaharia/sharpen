import { expect, it } from "vitest";
import { rememberFor } from "../../shell/memory";
import { kept } from "./rule-words";

it("starts with nothing for another person", () => {
  rememberFor("server:one");
  kept.set("set:rule", { words: {}, version: 1 } as never);
  rememberFor("server:two");
  expect(kept.size).toBe(0);
});
