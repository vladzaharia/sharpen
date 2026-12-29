import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReadReplay } from "./context";
import { askGoals } from "./found-goals";
import { pauses } from "./route-load";

vi.mock("../../../offline/signal", () => ({ useSignal: () => ({ on: true }) }));

const goals = [{ at: 5, stamp: 30, forTeam: true }];
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
/** Every request gets the next of these answers, the last one from then on. */
function asked(...answers: (() => unknown)[]) {
  const load = vi.fn(async () =>
    (answers.length > 1 ? answers.shift() : answers[0])?.(),
  );
  const show = vi.fn();
  const page = new AbortController();
  askGoals("game", load as unknown as ReadReplay, 60, page.signal, show);
  return { load, show, page };
}
const all = pauses.reduce((sum, pause) => sum + pause, 0);

it("asks once for a game's goals and shows them", async () => {
  const { load, show, page } = asked(() => Response.json(goals));
  await vi.advanceTimersByTimeAsync(all);
  expect(load.mock.calls).toEqual([["game", { goals: 1 }, page.signal]]);
  expect(show.mock.calls).toEqual([[goals]]);
});

it("asks again after an answer that never came, and gives up in the end", async () => {
  const fails = () => {
    throw new TypeError("Failed to fetch");
  };
  const { load, show } = asked(fails, () => Response.json(goals));
  await vi.advanceTimersByTimeAsync(pauses[0] as number);
  expect(load).toHaveBeenCalledTimes(2);
  expect(show).toHaveBeenCalledOnce();
  const never = asked(fails);
  await vi.advanceTimersByTimeAsync(all * 2);
  expect(never.load).toHaveBeenCalledTimes(1 + pauses.length);
});

it("shows nothing after a refusal or of a list that is wrong, and asks no more", async () => {
  for (const answer of [
    () => {
      throw Object.assign(Error(), { status: 404 });
    },
    () => Response.json([{ ...goals[0], stamp: 60 }]),
  ]) {
    const { load, show } = asked(answer);
    await vi.advanceTimersByTimeAsync(all);
    expect(load).toHaveBeenCalledOnce();
    expect(show).not.toHaveBeenCalled();
  }
});

it("shows nothing on a page that was left", async () => {
  let answer = (_: Response) => {};
  const { load, show, page } = asked(
    () => new Promise<Response>((resolve) => (answer = resolve)),
  );
  page.abort();
  answer(Response.json(goals));
  await vi.advanceTimersByTimeAsync(all);
  expect(load).toHaveBeenCalledOnce();
  expect(show).not.toHaveBeenCalled();
});
