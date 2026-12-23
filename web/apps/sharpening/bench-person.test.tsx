import { expect, it } from "vitest";
import { rememberFor } from "../../shell/memory";
import { keptFor } from "./bench-view";

it("starts with nothing for another person", () => {
  rememberFor("server:one");
  keptFor("session").drafts.set("pair", { note: "typed" } as never);
  keptFor("session").attempts.set("pair", { failed: true } as never);
  rememberFor("server:two");
  expect(keptFor("session").drafts.size).toBe(0);
  expect(keptFor("session").attempts.size).toBe(0);
});
