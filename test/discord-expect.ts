import { expect } from "vitest";
import { actionEmoji } from "../src/discord-layout";
import { componentEmoji } from "../src/emojis";
import type { Message } from "../src/protocol";
import { messageViolations } from "./message-rules";

export function expectRich(message: Message) {
  expect(messageViolations(message), "Discord message rules").toEqual([]);
  const parts = message.components ?? [];
  // A view of the private place may carry its picture above its heading.
  const [first, ...rest] = parts[0]?.type === 12 ? parts.slice(1) : parts;
  if (first?.type === 10 && first.content.startsWith("### ")) {
    // A view of the private place is headed and ends in its row of ways on.
    expect(rest.at(-1)?.type).toBe(1);
  } else if (first?.type === 10 && rest[0]?.type === 14) {
    // The result of a press stands above the page it belongs to.
    const page = rest[1];
    expect(page?.type === 10 && page.content.startsWith("### ")).toBe(true);
    expect(rest.at(-1)?.type).toBe(1);
  } else if (first?.type === 10) {
    // A refusal is one line under the denied mark, then only its ways on.
    expect(first.content).toMatch(/^<:sharpen_denied_\w+:\d+> \*\*/);
    expect(rest.filter((part) => part.type !== 1)).toEqual([]);
  } else expect(first?.type).toBe(17);
  expect(message.allowed_mentions.parse).toEqual([]);
  expect(
    JSON.stringify(message).match(/"custom_id":"profile:activity"/g)?.length ??
      0,
  ).toBeLessThanOrEqual(1);
  for (const container of message.components ?? []) {
    if (container.type !== 17) continue;
    let external = false;
    for (const row of container.components) {
      if (row.type === 9 && row.accessory.type === 2) {
        // A heading's accessory is checked like a button in a row.
        const button = row.accessory;
        if ("custom_id" in button)
          expect(button.emoji, button.custom_id).toEqual(
            actionEmoji(button.custom_id)
              ? componentEmoji(actionEmoji(button.custom_id) as never)
              : undefined,
          );
        else expect(button.style).toBe(5);
        continue;
      }
      if (row.type !== 1) continue;
      expect(row.components.length).toBeLessThanOrEqual(5);
      for (const button of row.components) {
        if (button.type !== 2 || !("label" in button)) continue;
        // A control's emoji comes only from its action, never from its label.
        if ("custom_id" in button) {
          const icon = /^(?:Previous|Next)$/.test(button.label ?? "")
            ? undefined
            : actionEmoji(button.custom_id);
          expect(button.emoji, button.custom_id).toEqual(
            icon ? componentEmoji(icon) : undefined,
          );
        }
        const isExternal =
          button.style === 5 ||
          ("custom_id" in button && button.custom_id === "profile:activity");
        if (isExternal) external = true;
        else
          expect(
            external,
            "External links must occupy the final separate row",
          ).toBe(false);
      }
    }
  }
}
