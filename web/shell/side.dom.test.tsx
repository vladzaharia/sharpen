import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { Task } from "./side";

let pane: HTMLElement | null = null;
vi.mock("./frame", () => ({ useFrame: () => ({ pane, quiet: null }) }));
// No stylesheet loads here, and React would wait for one.
vi.mock("./styles", () => ({ Styles: () => null }));

beforeAll(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  Object.assign(window, {
    matchMedia: () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }),
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  });
  Object.assign(Element.prototype, {
    checkVisibility: () => true,
    getAnimations: () => [],
    animate: () => ({
      finished: Promise.resolve(),
      finish() {},
      cancel() {},
    }),
  });
  Object.assign(document, { getAnimations: () => [] });
});

const settle = () =>
  act(async () => {
    for (let at = 0; at < 5; at++)
      await new Promise((done) => setTimeout(done, 0));
  });

/** A link that opens both at once: the list, and the task over it. */
const Both = () => (
  <Task
    title="Sub list"
    onClose={() => {}}
    over={
      <Task
        title="Nils"
        onClose={() => {}}
        footer={<button type="button">Add sub</button>}
      >
        {/* What a screen reader is told of keeps the layer under this one open to the marking. */}
        <span />
      </Task>
    }
  >
    <p aria-live="polite" />
  </Task>
);

/** The sheet with this title, and whether a screen reader is kept from it. */
function hidden(title: string) {
  const heading = [...document.querySelectorAll(".layer-heading h2")].find(
    (node) => node.textContent === title,
  );
  if (!heading) throw new Error(`No sheet "${title}"`);
  return heading.closest('[aria-hidden="true"]') !== null;
}

let root: ReturnType<typeof createRoot>;
function draw() {
  root ??= createRoot(document.body.appendChild(document.createElement("div")));
  return act(async () => root.render(<Both />));
}
afterEach(async () => {
  await act(async () => root.unmount());
  root = undefined as never;
  pane = null;
  document.body.replaceChildren();
});

it("leaves the upper sheet to a screen reader when both open at once", async () => {
  await draw();
  await settle();
  expect(hidden("Nils")).toBe(false);
  expect(hidden("Sub list")).toBe(true);
});

it("does so too when a narrowed window turns both into sheets", async () => {
  pane = document.body.appendChild(document.createElement("div"));
  await draw();
  await settle();
  expect(document.querySelectorAll("[role=dialog]")).toHaveLength(0);
  pane = null;
  await draw();
  await settle();
  expect(hidden("Nils")).toBe(false);
  expect(hidden("Sub list")).toBe(true);
});
