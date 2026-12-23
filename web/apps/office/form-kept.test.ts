import type { ParsedLocation } from "@tanstack/react-router";
import { expect, it } from "vitest";
import { rememberFor } from "../../shell/memory";
import { keep, keptOn } from "./form-kept";

it("drops words not saved when another person signs in, not when the same one does", () => {
  const visit = {} as ParsedLocation;
  const words = { key: "messages", edits: {}, diffs: [] };
  rememberFor("server:one");
  keep(visit, words);
  rememberFor("server:one");
  expect(keptOn(visit)).toEqual(words);
  rememberFor("server:two");
  expect(keptOn(visit)).toBeUndefined();
});
