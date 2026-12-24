import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SIGN_IN_METHODS_HEADING } from "../src/copy";

const page = vi.hoisted(() => ({ embedded: false, framed: false }));
vi.mock("./client", async (original) => ({
  ...(await original<typeof import("./client")>()),
  get embedded() {
    return page.embedded;
  },
  get framed() {
    return page.framed;
  },
}));
vi.mock("./workspace", () => ({ scopedSearch: () => ({}) }));
vi.mock("./shell/area", () => ({ sidePart: () => () => null }));
vi.mock("./staff-profile.css?url", () => ({ default: "/staff.css" }));
vi.mock("./profile-form.css?url", () => ({ default: "/profile-form.css" }));
vi.mock("./apps/home/sign-in.css?url", () => ({ default: "/sign-in.css" }));
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQuery: () => ({
    isPending: false,
    isError: false,
    data: {
      csrf: "c",
      canChange: true,
      methods: [
        { id: "discord", label: "Discord", identity: "kim", action: null },
      ],
    },
  }),
}));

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

// Loaded once, outside a test's time: it reads `framed` at each render.
const { MySignInMethods } = await import("./apps/home/sign-in");

/** The sign-in methods as these pages draw them, read in a page of its own or in a frame. */
describe.each([
  ["Front Office", "/profile"],
  ["Stride", "/apps/player/profile"],
])("the sign-in methods on %s %s", (_app, path) => {
  function methods(framed: boolean) {
    Object.assign(page, { framed, embedded: false });
    vi.stubGlobal("location", new URL(path, "https://sharpen.example"));
    const out = renderToStaticMarkup(createElement(MySignInMethods));
    vi.unstubAllGlobals();
    return out;
  }

  it("are drawn in a page of their own", () => {
    expect(methods(false)).toContain(SIGN_IN_METHODS_HEADING);
  });

  it("are not drawn in a frame", () => {
    expect(methods(true)).toBe("");
  });
});
