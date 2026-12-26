/** The buttons of a ticket and of the evening's own message: they share one line of a phone. */
import type { Button, Buttons } from "../../discord/parts";
import { withoutEmoji } from "../../discord-layout";

/** With words alone three buttons stand on one line; a sign beside each takes them three. */
export const wordsAlone = (buttons: readonly Button[]) =>
  buttons.map((button) => {
    const { emoji: _, ...plain } = button as Button & { emoji?: object };
    return withoutEmoji(plain as Button);
  }) as unknown as Buttons;
