import { describe, expect, it } from "vitest";
import { actionEmoji } from "../src/discord-layout";
import { messageViolations, titleCase } from "./message-rules";

const message = (text: string, label = "Open") => ({
  flags: 32768,
  components: [
    {
      type: 17,
      components: [
        { type: 10, content: text },
        { type: 1, components: [{ type: 2, style: 2, label, custom_id: "x" }] },
      ],
    },
  ],
});

describe("message rules", () => {
  it("rejects an emoji beside two timestamps and nothing else", () => {
    const line = "<:sharpen_game:1> <t:1894161600:F> · <t:1894161600:R>";
    expect(messageViolations(message(line)).join()).toContain("bare value");
    expect(
      messageViolations(
        message(
          `${line.replace("<:sharpen_game:1> ", "<:sharpen_game:1> Game ")}`,
        ),
      ).join(),
    ).not.toContain("bare value");
  });
  it("rejects Title Case in labels and keeps defined terms", () => {
    expect(titleCase("Add as Spare")).toBe(true);
    expect(titleCase("Confirm 10 Passes")).toBe(true);
    expect(titleCase("Add as spare")).toBe(false);
    expect(titleCase("Line 1 Center")).toBe(false);
    expect(messageViolations(message("Hi", "Move Pat In")).join()).toContain(
      "title case button",
    );
  });
  it("gives the lineup emojis one meaning each", () => {
    for (const id of [
      "tm:game:g:lineup",
      "tm:game:g:publish",
      "tm:game:g:update",
    ])
      expect(actionEmoji(id)).toBeUndefined();
  });
});
