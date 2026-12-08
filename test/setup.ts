import { reset } from "cloudflare:test";
import { afterEach, beforeEach, vi } from "vitest";

export const outbound = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2030-01-01T12:00:00Z"));
  outbound
    .mockReset()
    .mockRejectedValue(new Error("Unexpected network request in test"));
  vi.stubGlobal("fetch", outbound);
});
afterEach(async () => {
  await reset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
