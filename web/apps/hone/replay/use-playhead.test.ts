import { describe, expect, it, vi } from "vitest";
import type { Desk } from "./use-desk";
import { usePlayhead } from "./use-playhead";

// No DOM here: the hook's effects run as it is called.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useMemo: <T>(make: () => T) => make(),
  useRef: <T>(current: T) => ({ current }),
  useEffect: () => {},
  useLayoutEffect: (run: () => void) => {
    run();
  },
}));

const desk = (part: Partial<Desk>) =>
  ({
    id: "game-a",
    state: { seconds: 5, playing: false, loading: false, ended: false },
    freeze: vi.fn(),
    go: vi.fn(),
    drawn: false,
    deck: { current: null },
    ...part,
  }) as unknown as Desk;

describe("usePlayhead", () => {
  it("says that a frame stands, and what keeps it away", () => {
    const window = { start: 0, end: 10 };
    expect(usePlayhead(desk({}), window).state.shown).toBe(false);
    expect(usePlayhead(desk({ drawn: true }), window).state.shown).toBe(true);
    const lost = usePlayhead(desk({ drawn: true, trouble: "signal" }), window);
    expect(lost.state.trouble).toBe("signal");
    expect(lost.state.shown).toBe(false);
  });
  it("follows a finger without moving the page, and lets go without a seek", () => {
    const page = desk({ drawn: true });
    const film = usePlayhead(page, { start: 0, end: 10 });
    film.scrub(6);
    expect(page.go).toHaveBeenCalledWith(6, true);
    film.cancel();
    film.drop();
    expect(page.go).toHaveBeenCalledTimes(1);
    expect(page.freeze).not.toHaveBeenCalled();
  });
});
