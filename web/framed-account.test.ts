import { beforeEach, describe, expect, it, vi } from "vitest";

const page = vi.hoisted(() => ({ embedded: false, framed: false }));
vi.mock("./client", () => ({
  get embedded() {
    return page.embedded;
  },
  get framed() {
    return page.framed;
  },
}));
vi.mock("./workspace", () => ({ scopedSearch: () => ({}) }));
vi.mock("./shell/area", () => ({ sidePart: () => () => null }));

/** Both apps' sides, as a page read this way has them. */
async function sides(framed: boolean, embedded = false) {
  vi.resetModules();
  Object.assign(page, { framed, embedded });
  const home = await import("./apps/home/sides");
  const stride = await import("./apps/player/sides");
  return {
    home: Object.keys(home.homeSides),
    bare: Object.keys(home.noSides),
    stride: Object.keys(stride.strideSides(true)),
  };
}

describe("the account beside Home and Stride", () => {
  beforeEach(
    () => void Object.assign(page, { framed: false, embedded: false }),
  );

  it("opens in a page of its own", async () => {
    for (const names of Object.values(await sides(false)))
      expect(names).toContain("account");
  });

  it("does not open in a framed page", async () => {
    for (const names of Object.values(await sides(true)))
      expect(names).not.toContain("account");
  });

  it("stays as it was in Discord's window", async () => {
    const { home, bare, stride } = await sides(true, true);
    expect(home).not.toContain("account");
    expect(bare).not.toContain("account");
    expect(stride).toContain("account");
  });
});
