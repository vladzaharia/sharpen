import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sharePage } from "./bridge";

const posted: Record<string, unknown>[] = [];
let answer: Record<string, unknown> | undefined;

function install(ios = false) {
  const port = {
    onmessage: undefined as ((event: { data: string }) => void) | undefined,
    postMessage(message: string) {
      const request = JSON.parse(message);
      posted.push(request);
      if (answer)
        port.onmessage?.({
          data: JSON.stringify({ v: 1, id: request.id, ...answer }),
        });
    },
  };
  const host = {
    ...(ios
      ? { webkit: { messageHandlers: { sharpenDevice: port } } }
      : { sharpenDevice: port }),
    setTimeout,
    clearTimeout,
  } as never;
  vi.stubGlobal("window", Object.assign(host, { self: host, top: host }));
}

const page = "https://stride.sharpen.here/apps/player/rules";

beforeEach(() => {
  vi.useFakeTimers();
  posted.length = 0;
  answer = { ok: true };
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("sharePage", () => {
  it("leaves a browser and the iPhone's app to their own sheet", async () => {
    expect(await sharePage(page)).toBe(false);
    install(true);
    expect(await sharePage(page)).toBe(false);
    expect(posted).toEqual([]);
  });

  it("sends the address alone, without a typed search", async () => {
    install();
    expect(await sharePage(`${page}?guild=1&q=my+words`)).toBe(true);
    expect(posted).toEqual([
      {
        v: 1,
        id: expect.any(String),
        action: "share",
        url: `${page}?guild=1`,
      },
    ]);
  });

  it("lets the page copy when the app cannot share", async () => {
    install();
    answer = { ok: false, error: "failed" };
    expect(await sharePage(page)).toBe(false);
    answer = undefined;
    const silent = sharePage(page);
    await vi.advanceTimersByTimeAsync(1500);
    expect(await silent).toBe(false);
  });
});
