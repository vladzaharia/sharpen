import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { send } from "./bridge";
import { feel } from "./feel";

const posted: { action: string; kind?: string; id: string }[] = [];
let features: string[] = [];
let broken = false;

function install() {
  const port = {
    onmessage: undefined as ((event: { data: string }) => void) | undefined,
    postMessage(message: string) {
      if (broken) throw new Error("gone");
      const request = JSON.parse(message);
      posted.push(request);
      if (request.action !== "feel")
        port.onmessage?.({
          data: JSON.stringify({ v: 1, id: request.id, ok: true, features }),
        });
    },
  };
  const host = { sharpenDevice: port, setTimeout, clearTimeout } as never;
  vi.stubGlobal("window", Object.assign(host, { self: host, top: host }));
}

const felt = () => posted.filter((m) => m.action === "feel").map((m) => m.kind);
const advertise = async (names: string[]) => {
  features = names;
  await send({ action: "icon" });
};

beforeEach(() => {
  vi.useFakeTimers();
  posted.length = 0;
  broken = false;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("feel", () => {
  it("does nothing outside the apps", () => {
    expect(() => feel("tick")).not.toThrow();
    vi.runAllTimers();
    expect(posted).toEqual([]);
  });

  it("never asks an app that did not offer it", async () => {
    install();
    await advertise(["calendar"]);
    feel("success");
    vi.runAllTimers();
    expect(felt()).toEqual([]);
  });

  it("sends the strongest of one moment, then the next", async () => {
    install();
    await advertise(["feel"]);
    feel("tick");
    feel("time");
    feel("failure");
    feel("success");
    vi.advanceTimersByTime(60);
    feel("light");
    feel("tick");
    vi.advanceTimersByTime(60);
    expect(felt()).toEqual(["failure", "light"]);
  });

  it("never throws", async () => {
    install();
    await advertise(["feel"]);
    broken = true;
    feel("tick");
    expect(() => vi.runAllTimers()).not.toThrow();
  });
});
