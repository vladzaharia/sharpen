import { describe, expect, it } from "vitest";
import type { GameSettings } from "../src/team/settings";
import { reversal } from "../web/team/messages";

describe("taking a message save back", () => {
  it("is made against the settings as the save left them", () => {
    const before = { open_days: 6 } as GameSettings;
    const undo = reversal(before, { open_days: 3 });
    expect(undo.base.open_days).toBe(3);
    expect(undo.patch).toEqual({ open_days: 6 });
  });
});
