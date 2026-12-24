import { afterEach, expect, it, vi } from "vitest";
import { focusWhenShown } from "./title-focus";

afterEach(() => vi.unstubAllGlobals());

/** A task whose size report is held until the test lets it through. */
function task(focus: "outside" | "inside" | "tour") {
  let report = () => {};
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        report = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  const active = { closest: () => (focus === "tour" ? {} : null) };
  vi.stubGlobal("document", { activeElement: active });
  const title = {
    checkVisibility: () => true,
    closest: (what: string) =>
      what === "section" ? { contains: () => focus === "inside" } : null,
    focus: vi.fn(),
  };
  focusWhenShown(title as unknown as HTMLElement);
  report();
  return title.focus;
}

it("gives the title the focus once the task is shown", () => {
  expect(task("outside")).toHaveBeenCalledOnce();
});

it("leaves the focus in a field reached before the task reported its size", () => {
  expect(task("inside")).not.toHaveBeenCalled();
});

it("leaves the focus on a tour's card", () => {
  expect(task("tour")).not.toHaveBeenCalled();
});
