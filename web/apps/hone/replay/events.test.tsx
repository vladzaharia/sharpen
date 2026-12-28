import { isValidElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { type EventsDesk, EventsPanel } from "./events";

// No DOM here: the panel is called as a function and its button pressed.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useMemo: <T,>(make: () => T) => make(),
  useRef: <T,>(current: T) => ({ current }),
  useState: <T,>(first: T | (() => T)) => [
    typeof first === "function" ? (first as () => T)() : first,
    () => {},
  ],
  useEffect: () => {},
  useLayoutEffect: () => {},
  useSyncExternalStore: (
    _: unknown,
    read: () => unknown,
    server?: () => unknown,
  ) => (server ?? read)(),
}));
vi.mock("./use-wide", () => ({ useWide: () => false }));
vi.mock("../../../../packages/ui/src/motion-preference", () => ({
  useReducedMotion: () => true,
}));
vi.mock("react-dom", async (original) => ({
  ...(await original<typeof import("react-dom")>()),
  flushSync: (run: () => void) => run(),
}));
vi.mock("../../../../packages/ui/src/motion", async (original) => ({
  ...(await original<object>()),
  flip: (_: unknown, run: () => void) => run(),
}));

type Props = { children?: ReactNode; onClick?(): void; "aria-label"?: string };
function find(node: ReactNode, label: string): Props | undefined {
  if (Array.isArray(node))
    return node.map((one) => find(one, label)).find(Boolean);
  if (!isValidElement<Props>(node)) return;
  return node.props["aria-label"]?.startsWith(label)
    ? node.props
    : find(node.props.children, label);
}

describe("choosing a kind", () => {
  it("keeps a saved view that is not on offer right now", () => {
    const set = vi.fn();
    const desk = {
      log: { entries: [{ at: 1, goal: true }], shifts: [], controls: [] },
      eventFilter: "mine",
      setEventFilter: set,
      state: { seconds: 0, playing: false },
    } as unknown as EventsDesk;
    find(EventsPanel({ desk }), "Goals")?.onClick?.();
    expect(set).toHaveBeenCalledWith("mine+goals");
  });
});
