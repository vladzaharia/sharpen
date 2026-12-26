import { expect, it, vi } from "vitest";
import { useFilmNumbers } from "./film-numbers";
import type { Desk } from "./use-desk";

// No DOM here: the hooks keep their values from one call to the next, and their effects run when asked.
const hooks = vi.hoisted(() => ({
  values: [] as unknown[],
  at: 0,
  effects: [] as (() => unknown)[],
  read: undefined as unknown,
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useContext: () => ({ figures: hooks.read }),
  useEffect: (run: () => unknown) => {
    hooks.effects.push(run);
  },
  useRef: <T>(current: T) => {
    const at = hooks.at++;
    hooks.values[at] ??= { current };
    return hooks.values[at];
  },
  useState: <T>(first: T) => {
    const at = hooks.at++;
    if (!(at in hooks.values)) hooks.values[at] = first;
    return [
      hooks.values[at],
      (next: T) => {
        hooks.values[at] = next;
      },
    ];
  },
}));

const shift = {
  ...{ id: "shift", name: "Shift length", unit: "seconds" },
  ...{ value: 40, low: null, high: null, moments: [[1, 2]] },
};

it("closes the narrowed clips on a change of player, and does not open them again", async () => {
  hooks.read = async () => Response.json({ about: "player", figures: [shift] });
  const show = async (shirt: number) => {
    const draw = () => {
      hooks.at = 0;
      hooks.effects = [];
      return useFilmNumbers(
        { id: "game-a", shirt } as unknown as Desk,
        "film",
        false,
      );
    };
    draw();
    for (const run of hooks.effects) run();
    await vi.waitFor(() => expect(draw().shown).toBeDefined());
    return draw();
  };
  (await show(122)).select("shift");
  expect((await show(122)).narrowed?.id).toBe("shift");
  expect((await show(110)).narrowed).toBeUndefined();
  expect((await show(122)).narrowed).toBeUndefined();
});
