import { afterEach, expect, it, vi } from "vitest";
import { rememberFor } from "../../../shell/memory";
import { keepPayer, lastPayer } from "./payer";

afterEach(() => vi.unstubAllGlobals());

it("keeps each person's payer apart on one device", () => {
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  const team = { guild: "g", team: "t", staff: true };
  rememberFor("g:first");
  keepPayer(team, "player");
  rememberFor("g:second");
  expect(lastPayer(team)).toBe("team");
  rememberFor("g:first");
  expect(lastPayer(team)).toBe("player");
});
