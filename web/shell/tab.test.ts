import { beforeEach, expect, it, vi } from "vitest";
import { nameTab, nameTabOver } from "./tab";

const tab = { title: "" };
beforeEach(() => {
  vi.stubGlobal("document", tab);
});

it("keeps the open thing's name when the page names itself after it", () => {
  const close = nameTabOver("Fog Hawks vs Ice Owls");
  nameTab("Games");
  expect(tab.title).toBe("Fog Hawks vs Ice Owls");
  close();
  expect(tab.title).toBe("Games");
});

it("goes from one open thing to the next and back to the page", () => {
  nameTab("Games");
  const first = nameTabOver("First");
  const second = nameTabOver("Second");
  first();
  expect(tab.title).toBe("Second");
  second();
  expect(tab.title).toBe("Games");
});
