import { describe, expect, test } from "vitest";
import { unreadZone } from "./zone";

describe("the zone of a log whose first read failed", () => {
  test("is the server's, as last known", () => {
    expect(unreadZone("America/New_York", "Europe/London")).toBe(
      "America/New_York",
    );
  });

  test("is the device's when no server was ever read", () => {
    expect(unreadZone(undefined, "Europe/London")).toBe("Europe/London");
  });
});
