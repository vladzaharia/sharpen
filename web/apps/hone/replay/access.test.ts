import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../client";
import { patiently } from "./access";

afterEach(() => vi.useRealTimers());

describe("An answer that says to wait", () => {
  const told = (wait: number) => new ApiError("Later", 429, wait);

  it("is asked for again after that long, without a word", async () => {
    vi.useFakeTimers();
    const ask = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(told(2_000))
      .mockResolvedValue("film");
    const answer = patiently(ask);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(ask).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await answer).toBe("film");
  });

  it("is given up after three tries, at once for a long wait, and when nobody waits", async () => {
    vi.useFakeTimers();
    const short = vi.fn(() => Promise.reject(told(1_000)));
    const gone = expect(patiently(short)).rejects.toThrow("Later");
    await vi.advanceTimersByTimeAsync(3_000);
    await gone;
    expect(short).toHaveBeenCalledTimes(4);
    const long = vi.fn(() => Promise.reject(told(600_000)));
    await expect(patiently(long)).rejects.toThrow("Later");
    expect(long).toHaveBeenCalledTimes(1);
    const stop = new AbortController();
    const left = vi.fn(() => Promise.reject(told(1_000)));
    const after = expect(patiently(left, stop.signal)).rejects.toThrow(
      /abort/i,
    );
    stop.abort();
    await vi.advanceTimersByTimeAsync(1_000);
    await after;
    expect(left).toHaveBeenCalledTimes(1);
  });
});
