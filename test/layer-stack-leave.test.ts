import { afterEach, describe, expect, it, vi } from "vitest";
import { leave } from "../packages/ui/src/layer-stack";

/** Only what `leave` asks of the page. */
class Fake {
  children: Fake[] = [];
  parentElement: Fake | null = null;
  isConnected = false;
  scrollTop = 0;
  scrollLeft = 0;
  inert = false;
  ariaHidden = "";
  dataset: Record<string, string> = {};
  constructor(readonly name: string) {}
  get parentNode() {
    return this.parentElement;
  }
  get firstChild(): Fake | null {
    return this.children[0] ?? null;
  }
  get nextSibling(): Fake | null {
    const all = this.parentElement?.children ?? [];
    return all[all.indexOf(this) + 1] ?? null;
  }
  closest() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  hasAttribute() {
    return "leaving" in this.dataset;
  }
  replaceChildren() {}
  remove() {
    const all = this.parentElement?.children;
    all?.splice(all.indexOf(this), 1);
    this.parentElement = null;
    this.isConnected = false;
  }
  insertBefore(child: Fake, before: Fake | null) {
    child.parentElement = this;
    child.isConnected = true;
    const at = before ? this.children.indexOf(before) : this.children.length;
    this.children.splice(at, 0, child);
  }
  add(name: string) {
    const child = new Fake(name);
    this.insertBefore(child, null);
    return child;
  }
}

/** Takes the layer off the page as its owner does, asking for its way out. */
function close(node: Fake, ghost: string) {
  leave(
    [node as unknown as Element],
    () => [],
    new Fake(ghost) as unknown as HTMLElement,
    1,
  );
  node.remove();
}

describe("what leaves the page", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const page = () => {
    // The hold is measured too: on a busy computer its one millisecond was over at once.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    // Nobody sees it move: only its place and its hold on touches remain.
    vi.stubGlobal("document", { visibilityState: "hidden", hidden: true });
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    return new Fake("body");
  };
  const names = (body: Fake) => body.children.map((child) => child.name);

  it("lies under what took its place", async () => {
    const body = page();
    body.add("app");
    close(body.add("waiting"), "ghost");
    body.add("loaded");
    await Promise.resolve();
    expect(names(body)).toEqual(["app", "ghost", "loaded"]);
  });

  it("keeps the order of two that leave together", async () => {
    const body = page();
    const under = body.add("sheet");
    const over = body.add("question");
    close(under, "under");
    close(over, "over");
    body.add("loaded");
    await Promise.resolve();
    expect(names(body)).toEqual(["under", "over", "loaded"]);
  });
});
