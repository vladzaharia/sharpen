import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  vi.stubGlobal("location", { origin: "https://sharpen.example" });
});

type Frame = (time: number) => void;
const added: string[] = [];
// Base UI replaces a matching id in place, while its limit only hides older
// entries. Expose those entries to check what remains after a receipt ends.
const active = new Map<string, string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
function close(id?: string) {
  if (id === undefined) {
    for (const key of active.keys()) close(key);
    return;
  }
  clearTimeout(timers.get(id));
  timers.delete(id);
  active.delete(id);
}

vi.mock("@base-ui/react/toast", async (original) => {
  const real = await original<typeof import("@base-ui/react/toast")>();
  return {
    ...real,
    Toast: {
      ...real.Toast,
      createToastManager: () => ({
        add: (options: { id?: string; title: string; timeout: number }) => {
          const id = options.id ?? String(added.length);
          close(id);
          added.push(options.title);
          active.set(id, options.title);
          if (options.timeout)
            timers.set(
              id,
              setTimeout(() => close(id), options.timeout),
            );
          return id;
        },
        close,
      }),
    },
  };
});

vi.mock("../web/client", async (original) => ({
  ...(await original<typeof import("../web/client")>()),
  post: vi.fn(),
}));
const { post } = await import("../web/client");
const { useMutationPost } = await import("../web/use-write");
const { toast, clearToasts } = await import("../web/ui");

let send: ReturnType<typeof useMutationPost>;
function Write() {
  send = useMutationPost("/api/player/action", "guild", "csrf");
  return null;
}

describe("toast order", () => {
  let frames: Frame[];
  beforeEach(() => {
    added.length = 0;
    frames = [];
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (callback: Frame) => {
      frames.push(callback);
      return frames.length;
    });
  });
  afterEach(() => {
    clearToasts();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const runFrame = () => {
    for (const callback of frames.splice(0)) callback(0);
    vi.advanceTimersByTime(0);
  };

  it("a success right after a refusal is what shows", () => {
    toast("Could not save", "error");
    toast("Saved", "success");
    runFrame();
    expect(added.at(-1)).toBe("Saved");
    expect(added).not.toContain("Could not save");
  });

  it("a refusal on its own still shows after the frame", () => {
    toast("Could not save", "error");
    expect(added).toEqual([]);
    runFrame();
    expect(added).toEqual(["Could not save"]);
  });

  it("a refusal already shown stays gone after the new answer expires", () => {
    toast("Could not save", "error");
    runFrame();
    toast("Saved");
    expect([...active.values()]).toEqual(["Saved"]);
    vi.runAllTimers();
    expect(active.size).toBe(0);
  });

  it("keeps unrelated refusals even when both requests failed with the same message", () => {
    toast("Could not save", "error", "answer:1");
    toast("Could not save", "error", "delay:1");
    runFrame();
    expect(active.size).toBe(2);
    toast("In", "success", "answer:1");
    vi.runAllTimers();
    expect([...active.values()]).toEqual(["Could not save"]);
    clearToasts("delay:1");
    expect(active.size).toBe(0);
  });

  it("replaces a waitlist position and resets its expiry", () => {
    toast("Second on the waitlist", "neutral", "answer:1");
    vi.advanceTimersByTime(4000);
    toast("Moved in", "success", "answer:1");
    vi.advanceTimersByTime(1000);
    expect([...active.values()]).toEqual(["Moved in"]);
    vi.runAllTimers();
    expect(active.size).toBe(0);
  });

  it("a resolved write clears its refusal without needing a success toast", async () => {
    renderToStaticMarkup(<Write />);
    const submit = () => send({ action: "event-answer" }, "event", "event:1");
    vi.mocked(post)
      .mockRejectedValueOnce(new Error("Unavailable"))
      .mockResolvedValueOnce({ saved: true });
    toast("Another failure", "error", "event:2");
    await expect(submit()).rejects.toThrow("Unavailable");
    toast("Unavailable", "error", "event:1");
    runFrame();
    expect(active.size).toBe(2);
    await submit();
    expect([...active.values()]).toEqual(["Another failure"]);
  });

  it("a silent save or leaving the page cancels delayed failures", () => {
    toast("Could not save", "error", "event:1");
    toast("Could not reserve", "error", "reserve:1");
    clearToasts("event:1");
    runFrame();
    expect(added).toEqual(["Could not reserve"]);
    toast("Could not save", "error", "event:2");
    clearToasts();
    runFrame();
    expect(added).toEqual(["Could not reserve"]);
    expect(active.size).toBe(0);
  });
});
