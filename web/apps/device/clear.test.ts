import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../client";
import { remarkKey } from "../hone/remark-keep";
import { keepHistory, keptHistory } from "../sharpening/history-keep";
import { clearDevice, clearForOther, repeatClear, siteClear } from "./bridge";
import { clearFor } from "./clear-for";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example", search: "" });
});

type Message = { id: string; action: string; [option: string]: unknown };
const posted: Message[] = [];
const notes = new Map<string, string>();
/** How the app answers: after some time, or never. */
let app: { after: number; ok: boolean } | undefined;

function install() {
  const port = {
    onmessage: undefined as ((event: { data: string }) => void) | undefined,
    postMessage(message: string) {
      const request = JSON.parse(message) as Message;
      posted.push(request);
      if (!app) return;
      const { after, ok } = app;
      setTimeout(
        () =>
          port.onmessage?.({
            data: JSON.stringify({ v: 1, id: request.id, ok }),
          }),
        after,
      );
    },
  };
  const host = { sharpenDevice: port, setTimeout, clearTimeout } as never;
  vi.stubGlobal("window", Object.assign(host, { self: host, top: host }));
}
const sent = () => posted.map(({ v, id, ...rest }) => rest);
/** Whether the promise has settled after `ms`. */
async function doneAfter(work: Promise<unknown>, ms: number) {
  let done = false;
  void work.then(() => {
    done = true;
  });
  await vi.advanceTimersByTimeAsync(ms);
  return done;
}

beforeEach(() => {
  vi.useFakeTimers();
  posted.length = 0;
  notes.clear();
  app = { after: 0, ok: true };
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => notes.get(name) ?? null,
    setItem: (name: string, value: string) => void notes.set(name, value),
    removeItem: (name: string) => void notes.delete(name),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a clear of the site's data", () => {
  it.each([{ signedOut: true }, { otherPerson: true }])(
    "gives the app ten seconds (%o)",
    async (options) => {
      install();
      app = undefined;
      const work = clearDevice(options);
      expect(siteClear.get()).toBe(true);
      expect(await doneAfter(work, 9_999)).toBe(false);
      expect(await doneAfter(work, 1)).toBe(true);
      expect(siteClear.get()).toBe(false);
    },
  );

  it("ends with the app's answer", async () => {
    install();
    app = { after: 8_000, ok: true };
    const work = clearDevice({ otherPerson: true });
    expect(await doneAfter(work, 7_999)).toBe(false);
    expect(await doneAfter(work, 1)).toBe(true);
    expect(notes.size).toBe(0);
  });

  it("is one of the plan alone after a second and a half", async () => {
    install();
    app = undefined;
    const work = clearDevice({ revoked: true, scope: "a-scope" });
    expect(siteClear.get()).toBe(false);
    expect(await doneAfter(work, 1_500)).toBe(true);
    // The next read of the plan says it again.
    expect([...notes.keys()]).toEqual([]);
  });

  // `signedOut` forgets the choices of every account and opens the sign-in page, so it is said once.
  it.each([
    [{ signedOut: true }, undefined],
    [{ signedOut: true }, { after: 0, ok: false }],
    [{ otherPerson: true }, undefined],
  ])(
    "stays owed as one of the site's data until the app says it is done (%o, %o)",
    async (options, answer) => {
      install();
      app = answer;
      const first = clearDevice({ ...options, scope: "whose-it-was" });
      await doneAfter(first, 10_000);
      expect(notes.size).toBe(1);
      expect([...notes.values()].join()).not.toContain("whose-it-was");
      posted.length = 0;

      await doneAfter(repeatClear(false), 10_000);
      expect(sent()).toEqual([{ action: "clear", otherPerson: true }]);
      expect(notes.size).toBe(1);

      app = { after: 0, ok: true };
      await doneAfter(repeatClear(false), 0);
      expect(notes.size).toBe(0);
      posted.length = 0;
      await doneAfter(repeatClear(false), 0);
      expect(sent()).toEqual([]);
    },
  );

  it.each([false, true])(
    "leaves the next session alone when the page went before the answer (kept: %s)",
    async (kept) => {
      install();
      app = undefined;
      void clearDevice({ signedOut: true });
      expect(sent()).toEqual([{ action: "clear", signedOut: true }]);

      // The app replaced its page; the next one starts twice, signed in.
      posted.length = 0;
      app = { after: 0, ok: true };
      vi.resetModules();
      const next = await import("./bridge");
      await doneAfter(next.repeatClear(kept), 0);
      expect(notes.size).toBe(0);
      await doneAfter(next.repeatClear(true), 0);
      expect(sent()).toEqual([
        { action: "clear", ...(!kept && { otherPerson: true }) },
      ]);
      expect(next.siteClear.get()).toBe(false);
      await vi.advanceTimersByTimeAsync(10_000);
    },
  );

  it("leaves what somebody has kept since when it is sent again", async () => {
    install();
    app = undefined;
    await doneAfter(clearDevice({ otherPerson: true }), 10_000);
    posted.length = 0;
    app = { after: 0, ok: true };
    const again = repeatClear(true);
    expect(siteClear.get()).toBe(false);
    await doneAfter(again, 0);
    expect(sent()).toEqual([{ action: "clear" }]);
    expect(notes.size).toBe(0);
  });

  it("is of the plans alone, and as owed, where the next person has changes of their own", async () => {
    install();
    app = undefined;
    await doneAfter(clearForOther(true), 10_000);
    expect(sent()).toEqual([{ action: "clear" }]);
    expect(notes.size).toBe(1);
    app = { after: 0, ok: true };
    await doneAfter(clearForOther(true), 0);
    expect(notes.size).toBe(0);
  });

  it("is nothing in a browser", async () => {
    await clearDevice({ signedOut: true });
    await repeatClear(false);
    expect(notes.size).toBe(0);
    expect(siteClear.get()).toBe(false);
  });
});

describe("notes about a session that were not saved", () => {
  it("leave the tab with a sign-out, in a browser too, and nothing else does", async () => {
    const tab = new Map([
      ["hone-remark:p1:s1", "{}"],
      ["sharpen-calendar", "{}"],
      ["hone-remark:p2:s9", "{}"],
    ]);
    vi.stubGlobal("sessionStorage", {
      get length() {
        return tab.size;
      },
      key: (at: number) => [...tab.keys()][at] ?? null,
      removeItem: (name: string) => void tab.delete(name),
    });
    await clearDevice({ revoked: true, scope: "s" });
    expect(tab.size).toBe(3);
    await clearDevice({ signedOut: true });
    expect([...tab.keys()]).toEqual(["sharpen-calendar"]);
  });
  it("are not kept for nobody", () => {
    expect(remarkKey(undefined, "s1")).toBeUndefined();
    expect(remarkKey("p1", "")).toBeUndefined();
    expect(remarkKey("p1", "s1")).toBe("hone-remark:p1:s1");
  });
});

describe("the open history of a pair", () => {
  it("leaves the tab with a sign-out, and nothing else does", async () => {
    const tab = new Map([["sharpen-calendar", "{}"]]);
    vi.stubGlobal("sessionStorage", {
      get length() {
        return tab.size;
      },
      key: (at: number) => [...tab.keys()][at] ?? null,
      getItem: (name: string) => tab.get(name) ?? null,
      setItem: (name: string, value: string) => void tab.set(name, value),
      removeItem: (name: string) => void tab.delete(name),
    });
    keepHistory("p1");
    expect(keptHistory()).toBe("p1");
    await clearDevice({ revoked: true, scope: "s" });
    expect(keptHistory()).toBe("p1");
    await clearDevice({ signedOut: true });
    expect(keptHistory()).toBeUndefined();
    expect([...tab.keys()]).toEqual(["sharpen-calendar"]);
    keepHistory("p1");
    keepHistory();
    expect(tab.size).toBe(1);
  });
  it("is not kept by a browser that refuses, and breaks nothing", async () => {
    const refuse = () => {
      throw new Error("Refused.");
    };
    for (const storage of [
      { getItem: refuse, setItem: refuse, removeItem: refuse, key: refuse },
      undefined,
    ]) {
      vi.stubGlobal("sessionStorage", storage);
      keepHistory("p1");
      expect(keptHistory()).toBeUndefined();
      keepHistory();
      await clearDevice({ signedOut: true });
    }
  });
});

describe("what a refused plan takes from the phone", () => {
  const refused = (status: number, code?: string, foreign?: boolean) =>
    new ApiError("No.", status, undefined, undefined, code, undefined, foreign);
  it.each(["not-member", "not-yours", "rally-seat"])(
    "is the plan and its choices for %s",
    (code) => {
      expect(clearFor(refused(403, code), "s")).toEqual({
        revoked: true,
        scope: "s",
      });
    },
  );
  it("is the plan alone when the session ended", () => {
    expect(clearFor(refused(401), "s")).toEqual({ revoked: false, scope: "s" });
  });
  it.each([
    ["Teams switched off", refused(403, "teams-off")],
    ["a time-out in Discord", refused(403, "timed-out")],
    ["a refusal without a code", refused(403)],
    ["a page of the network", refused(403, undefined, true)],
    ["no signal", new TypeError("Failed to fetch")],
    ["no error", null],
  ])("is nothing for %s", (_, error) => {
    expect(clearFor(error, "s")).toBeUndefined();
  });
});

describe("what was on, when the app is cleared", () => {
  const key = "sharpen-was-on:a-scope";
  beforeEach(() => {
    install();
    notes.set(key, '{"alerts":true}');
    vi.stubGlobal("localStorage", {
      get length() {
        return notes.size;
      },
      key: (i: number) => [...notes.keys()][i] ?? null,
      getItem: (name: string) => notes.get(name) ?? null,
      setItem: (name: string, value: string) => void notes.set(name, value),
      removeItem: (name: string) => void notes.delete(name),
    });
  });

  it.each([{ signedOut: true }, { otherPerson: true }, {}])(
    "is kept to offer again (%o)",
    async (options) => {
      const work = clearDevice(options);
      await vi.runAllTimersAsync();
      await work;
      expect(notes.get(key)).toBe('{"alerts":true,"off":true}');
    },
  );

  it("goes with the access of the account that made it", async () => {
    const work = clearDevice({ revoked: true, scope: "a-scope" });
    await vi.runAllTimersAsync();
    await work;
    expect(notes.has(key)).toBe(false);
  });
});
