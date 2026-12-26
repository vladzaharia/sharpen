import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import {
  PHONE_CHANGE,
  PHONE_DELETE,
  PHONE_MODAL_TITLE,
  PHONE_RETRY,
  PHONE_WHO,
} from "../copy";
import { chosenEmoji } from "../discord-layout";
import { componentEmoji } from "../emojis";
import type { MessageRows } from "../protocol";

/** The custom ids of the phone controls in a direct message of this server. */
export const phoneIds = (guildId: string) => ({
  clear: `tm:dm:${guildId}:-:phone-clear`,
  change: `tm:dm:${guildId}:-:phone-change`,
  submit: `tm:dm:${guildId}:-:phone-submit`,
});

/** One row with the Clear button, which clears the number of whoever presses it. */
export const phoneClearRow = (guildId: string): MessageRows[number] => ({
  type: 1,
  components: [
    {
      type: 2,
      style: 2,
      label: PHONE_DELETE,
      custom_id: phoneIds(guildId).clear,
    },
  ],
});

/** One row with a button that opens the phone modal; `label` is "Add my number" unless a retry says otherwise. */
export const phoneChangeRow = (
  guildId: string,
  label = PHONE_CHANGE,
): MessageRows[number] => {
  const button = {
    type: 2 as const,
    style: 2 as const,
    label,
    custom_id: phoneIds(guildId).change,
  };
  const emoji = label === PHONE_RETRY && componentEmoji("sync");
  return {
    type: 1,
    components: [emoji ? chosenEmoji({ ...button, emoji }, "sync") : button],
  };
};

/** The native modal: one phone field, with who sees the number beneath its label. */
export function phoneModal(guildId: string) {
  const modal = new ModalBuilder()
    .setCustomId(phoneIds(guildId).submit)
    .setTitle(PHONE_MODAL_TITLE)
    .addLabelComponents(
      new LabelBuilder()
        .setLabel(PHONE_MODAL_TITLE)
        .setDescription(PHONE_WHO)
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId("phone")
            .setStyle(1)
            .setRequired(true)
            .setPlaceholder("555 0142")
            .setMaxLength(32),
        ),
    );
  return { type: 9, data: modal.toJSON() };
}
