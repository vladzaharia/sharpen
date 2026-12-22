import { afterEach, expect, it, vi } from "vitest";
import { removeShelves } from "./database";

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["lists them", async () => [{ name: "sharpen-saved-b" }, { name: "other" }]],
  ["has no list", undefined],
  [
    "cannot list them",
    () => Promise.reject(new DOMException("No.", "UnknownError")),
  ],
])("deletes the known database where a browser %s", async (how, databases) => {
  const deleted: string[] = [];
  vi.stubGlobal("indexedDB", {
    databases,
    deleteDatabase(name: string) {
      deleted.push(name);
      const request = { onsuccess: () => {} };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  });
  await removeShelves(() => undefined, "a");
  expect(deleted).toEqual([
    "sharpen-saved-a",
    ...(how === "lists them" ? ["sharpen-saved-b"] : []),
  ]);
});
