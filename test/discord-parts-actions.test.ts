import { describe, expect, it } from "vitest";
import { type Action, press } from "../src/discord/parts";

const emojiOf = (action: Action, to: string) =>
  press(action, to).emoji?.name?.replace(/^sharpen_|_[0-9a-f]{6}$/g, "");

describe("the emoji of a button", () => {
  it("leaves In, Maybe, Out and Change to their words", () => {
    for (const action of ["in", "maybe", "out"] as const)
      expect(emojiOf(action, `tm:game:g1:${action}`)).toBeUndefined();
    expect(emojiOf("card", "profile:edit")).toBeUndefined();
  });

  it("follows what the button does, wherever it leads", () => {
    expect(emojiOf("next", "tm:dm:1:-:my-games")).toBe("next");
    expect(emojiOf("calendar", "tm:me:-:my-games")).toBe("calendar");
    expect(emojiOf("leavelist", "tm:game:g1:out")).toBe("waitlist");
    expect(emojiOf("here", "tm:game:g1:here")).toBe("roll_here");
    expect(emojiOf("session", "sharpen:view:1")).toBe("blade");
    expect(emojiOf("session", "https://discord.com/channels/1/2/3")).toBe(
      "blade",
    );
  });
});
