import { expect } from "vitest";
import { actionEmoji, COMPONENTS_V2 } from "../src/discord-layout";
import { componentEmoji } from "../src/emojis";
import type { Message } from "../src/protocol";

export function expectRich(message: Message) {
  expect((message.flags ?? 0) & COMPONENTS_V2).toBe(COMPONENTS_V2);
  expect(message.content).toBeUndefined();
  expect(message.embeds).toBeUndefined();
  expect(message.components?.[0]?.type).toBe(17);
  expect(message.allowed_mentions.parse).toEqual([]);
  expect(
    JSON.stringify(message).match(/"custom_id":"profile:activity"/g)?.length ??
      0,
  ).toBeLessThanOrEqual(1);
  let controls = 0;
  for (const container of message.components ?? []) {
    if (container.type !== 17) continue;
    let external = false;
    for (const row of container.components) {
      if (row.type === 9 && row.accessory.type === 2) {
        // A heading's accessory is checked like a button in a row.
        const button = row.accessory;
        controls++;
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
      controls += row.components.length;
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
  expect(controls, "Every message has a contextual control").toBeGreaterThan(0);
}
