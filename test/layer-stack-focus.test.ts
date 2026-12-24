import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberPlace } from "../packages/ui/src/layer-stack";

/** Only what `rememberPlace` asks of an element. */
class Fake {
  isConnected = true;
  tabIndex = -1;
  parentElement = null;
  constructor(readonly tag: string) {}
  closest() {
    return null;
  }
  matches() {
    return false;
  }
  checkVisibility() {
    return true;
  }
}

describe("focus with nothing left to go back to", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("goes to the page's heading, not to the whole page", () => {
    const main = new Fake("main");
    const heading = new Fake("h1");
    const gone = new Fake("button");
    vi.stubGlobal("HTMLElement", Fake);
    vi.stubGlobal("document", {
      body: new Fake("body"),
      // In page order, as a browser answers a list: `main` stands before its heading.
      querySelector: (wanted: string) => {
        const names = wanted.split(", ");
        if (names.includes("main")) return main;
        return names.some((name) => name.endsWith("h1")) ? heading : null;
      },
    });
    const place = rememberPlace(gone as unknown as Element);
    gone.isConnected = false;
    expect(place(true)).toBe(heading);
  });
});
