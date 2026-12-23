import { expect, it, vi } from "vitest";
import { onNewPerson, rememberFor } from "./memory";

it("tells the stores of the pages when another person or server starts", () => {
  rememberFor("server:one");
  const forget = vi.fn();
  const stop = onNewPerson(forget);
  rememberFor("server:one");
  expect(forget).not.toHaveBeenCalled();
  rememberFor("server:two");
  expect(forget).toHaveBeenCalledTimes(1);
  stop();
  rememberFor("server:three");
  expect(forget).toHaveBeenCalledTimes(1);
});
