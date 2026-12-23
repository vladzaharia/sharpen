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
