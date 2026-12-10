import { describe, expect, it } from "vitest";
import { actionEmoji, linkEmoji } from "../src/discord-layout";
import { EMOJI_MEANING } from "../src/emojis";

const player = {
  "ask-all": "roster_sub",
  "ask-order": "roster_sub",
  "stop-asking": "cancel",
  "move-in": "answer_in",
  "to-waitlist": "waitlist",
  "game-stats": "stats",
  "sub-list": "roster_sub",
  "cant-do-it": "answer_out",
} as const;

describe("player actions in the action map", () => {
  it.each(Object.entries(player))(
    "%s carries the existing emoji for its meaning",
    (action, emoji) => {
      expect(actionEmoji(`tm:game:g1:${action}`)).toBe(emoji);
      expect(emoji in EMOJI_MEANING).toBe(true);
    },
  );

  it("leaves reordering without an emoji instead of borrowing one", () => {
    expect(actionEmoji("tm:game:g1:move-up")).toBeUndefined();
    expect(actionEmoji("tm:game:g1:move-down")).toBeUndefined();
  });

  it("gives the Player app its own link emoji", () => {
    expect(linkEmoji("https://sharpen.here/apps/player")).toBe("sharpen");
  });

  it("keeps one meaning per emoji", () => {
    const meanings = Object.values(EMOJI_MEANING).map((m) => m.toLowerCase());
    expect(new Set(meanings).size).toBe(meanings.length);
  });
});
