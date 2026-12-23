import { expect, it } from "vitest";
import { Echo } from "../packages/ui/src/line-change";

it("lets through a press heard again from a nested layer just after a move", () => {
  const echo = new Echo();
  const press = (x: number, timeStamp: number) =>
    ({
      detail: 1,
      clientX: x,
      clientY: 800,
      timeStamp,
      target: null,
    }) as never;
  echo.hears(press(10, 100));
  echo.changed(150);
  const elsewhere = press(200, 200);
  expect(echo.hears(elsewhere)).toBe(false);
  expect(echo.hears(elsewhere)).toBe(false);
});
