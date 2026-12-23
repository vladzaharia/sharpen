import { expect, it } from "vitest";
import { Echo } from "../packages/ui/src/line-change";

const press = (x: number, timeStamp: number) =>
  ({
    detail: 1,
    clientX: x,
    clientY: 800,
    timeStamp,
    target: null,
  }) as never;

it("lets through a press heard again from a nested layer just after a move", () => {
  const echo = new Echo();
  echo.hears(press(10, 100));
  echo.changed(150);
  const elsewhere = press(200, 200);
  expect(echo.hears(elsewhere)).toBe(false);
  expect(echo.hears(elsewhere)).toBe(false);
});

it("holds back the second press of a double tap that carries the time of the first", () => {
  const echo = new Echo();
  expect(echo.hears(press(10, 100))).toBe(false);
  echo.changed(101);
  expect(echo.hears(press(10, 100))).toBe(true);
});

// A press reaches the page first, then the layer if it landed in it.
const tap = (timeStamp: number) =>
  Object.defineProperties(new Event("click"), {
    detail: { value: 1 },
    clientX: { value: 10 },
    clientY: { value: 800 },
    timeStamp: { value: timeStamp },
  }) as never;

const layer = () => {
  const echo = new Echo();
  const page = new EventTarget();
  echo.watch(page);
  const land = (press: never) => page.dispatchEvent(press);
  return {
    echo,
    outside: land,
    inside: (press: never) => (land(press), echo.hears(press)),
  };
};

it("counts a press at once when another landed elsewhere since the layer's last", () => {
  const { echo, inside, outside } = layer();
  inside(tap(100));
  outside(tap(200));
  echo.changed(250);
  expect(inside(tap(300))).toBe(false);
});

it("holds back every further tap of a run of taps while it watches the page", () => {
  const { echo, inside } = layer();
  inside(tap(100));
  echo.changed(101);
  expect([inside(tap(200)), inside(tap(300))]).toEqual([true, true]);
});
