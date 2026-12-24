import { afterEach, describe, expect, it, vi } from "vitest";
import { showUpdatePage } from "../web/update-page";

afterEach(() => vi.unstubAllGlobals());

describe("giving way to the Update page", () => {
  const page = (build: number) => {
    const order: string[] = [];
    const kept = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    });
    vi.stubGlobal("location", {
      href: "https://stride.sharpen.here/apps/player",
      reload: () => order.push("reload"),
    });
    const at = (next: number) =>
      vi.stubGlobal("navigator", {
        userAgent: `Mozilla/5.0 SharpenBuild/${next} SharpenNative/1 iOS Stride`,
        serviceWorker: {
          getRegistration: async () => ({
            unregister: async () => order.push("unregister"),
          }),
        },
      });
    at(build);
    return { order, at };
  };

  it("removes the worker before it reloads, once for this address and build", async () => {
    const { order, at } = page(1000);
    await showUpdatePage();
    await showUpdatePage();
    expect(order).toEqual(["unregister", "reload"]);
    at(1001);
    await showUpdatePage();
    expect(order).toEqual(["unregister", "reload", "unregister", "reload"]);
  });

  it("reloads again after a minute, never at once", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { order } = page(1000);
    await showUpdatePage();
    vi.setSystemTime(Date.now() + 59_000);
    await showUpdatePage();
    expect(order).toHaveLength(2);
    vi.setSystemTime(Date.now() + 1_000);
    await showUpdatePage();
    await showUpdatePage();
    expect(order).toHaveLength(4);
    vi.useRealTimers();
  });
});
