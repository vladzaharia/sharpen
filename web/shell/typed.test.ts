import { expect, it } from "vitest";
import { changed } from "./typed";

it("counts only words that differ, in fields still there", () => {
  const field = (value: string, isConnected = true) => ({ value, isConnected });
  expect(changed(new Map())).toBe(false);
  expect(changed(new Map([[field("Bo"), "Bo"]]))).toBe(false);
  expect(changed(new Map([[field("Bob"), "Bo"]]))).toBe(true);
  expect(changed(new Map([[field("Bob", false), "Bo"]]))).toBe(false);
});
