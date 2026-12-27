import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpaceProps } from "./floor";
// Load React and the control icons with the fixture. The renderer and
// Three must still be absent until the stage mounts.
import { Space } from "./space";

// What was loaded and opened, and a small stand-in for React's hooks: there is
// no DOM here.
const seen = vi.hoisted(() => ({
  three: 0,
  opened: 0,
  closed: 0,
  updates: [] as unknown[],
  slots: [] as { value?: unknown; deps?: unknown[]; close?: () => void }[],
  at: 0,
  effects: [] as (() => void)[],
}));

vi.mock("react", async (original) => {
  const slot = () => {
    const i = seen.at++;
    seen.slots[i] ??= {};
    return seen.slots[i];
  };
  return {
    ...(await original<typeof import("react")>()),
    useState: (first: unknown) => {
      const s = slot();
      if (!("value" in s)) s.value = first;
      return [s.value, () => {}];
    },
    useRef: (first: unknown) => {
      const s = slot();
      s.value ??= { current: first };
      return s.value;
    },
    useMemo: (make: () => unknown) => make(),
    useEffect: (run: () => undefined | (() => void), deps?: unknown[]) => {
      const s = slot();
      if (deps && s.deps?.every((d, i) => Object.is(d, deps[i]))) return;
      s.deps = deps;
      seen.effects.push(() => {
        s.close?.();
        s.close = run() ?? undefined;
      });
    },
  };
});
vi.mock("three", async (original) => {
  seen.three++;
  return original();
});
vi.mock("./floor", async (original) => ({
  ...(await original<typeof import("./floor")>()),
  open3d: () => {
    seen.opened++;
    return {
      update: (props: unknown) => seen.updates.push(props),
      home() {},
      nudge() {},
      close: () => void seen.closed++,
      camera: {},
    };
  },
}));

afterEach(() => vi.unstubAllGlobals());

describe("3D view, mounted", () => {
  it("loads three.js when first opened and keeps one stage over records", async () => {
    vi.stubGlobal("document", {
      createElement: () => ({ setAttribute() {}, remove() {} }),
    });
    expect(seen.three).toBe(0);

    const head = { rink: {} };
    const render = (props: object) => {
      seen.at = 0;
      const tree = Space(props as unknown as SpaceProps) as unknown as {
        props: { children: unknown };
      };
      // The box the canvas is put into.
      const walk = (node: unknown): void => {
        if (Array.isArray(node)) {
          for (const each of node) walk(each);
          return;
        }
        const element = node as {
          type?: unknown;
          props?: { ref?: { current: unknown }; children?: unknown };
        } | null;
        if (!element?.props) return;
        if (element.props.ref)
          element.props.ref.current ??= { insertBefore() {} };
        walk(element.props.children);
      };
      walk(tree);
      for (const effect of seen.effects.splice(0)) effect();
    };
    const first = { head, record: { minute: 1 }, moved: [] };
    render(first);
    // Waits for the import itself, however long it takes.
    await vi.dynamicImportSettled();
    expect(seen.opened).toBe(1);
    expect(seen.three).toBeGreaterThan(0);

    const next = { ...first, record: { minute: 2 } };
    render(next);
    expect(seen.opened).toBe(1);
    expect(seen.closed).toBe(0);
    expect(seen.updates.at(-1)).toBe(next);

    for (const s of seen.slots) s.close?.();
    expect(seen.closed).toBe(1);
  });
});
