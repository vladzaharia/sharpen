import {
  LabelBuilder,
  ModalBuilder,
  TextInputBuilder,
} from "@discordjs/builders";
import { modalValue } from "../../discord-ui";
import { check, select, type Training } from "./discord-controls";

export function field(
  key: string,
  label: string,
  max: number,
  value = "",
  required = true,
) {
  const input = new TextInputBuilder()
    .setCustomId(key)
    .setStyle(1)
    .setRequired(required)
    .setMaxLength(max);
  if (value) input.setValue(value);
  return new LabelBuilder().setLabel(label).setTextInputComponent(input);
}
export function menu(
  key: string,
  label: string,
  items: readonly string[],
  chosen?: string,
) {
  return new LabelBuilder().setLabel(label).setStringSelectMenuComponent(
    select(
      key,
      label,
      items.map((value) => ({
        label: value,
        value,
        default: value === chosen,
      })),
    ),
  );
}
export function modal(
  c: Training,
  action: string,
  arg: string,
  title: string,
  ...inputs: LabelBuilder[]
) {
  return {
    type: 9,
    data: new ModalBuilder()
      .setTitle(title)
      .setCustomId(c.id(action, arg))
      .addLabelComponents(...inputs)
      .toJSON(),
  };
}
export function picked<T extends string>(
  c: Training,
  key: string,
  items: readonly T[],
) {
  const choice = modalValue(c.context.i, key)?.values?.[0];
  const value = items.find((item) => item === choice);
  check(value, "Choose an option.");
  return value;
}
export function entry(c: Training, key: string) {
  return modalValue(c.context.i, key)?.value?.trim() ?? "";
}
export function amount(c: Training, key: string) {
  const value = entry(c, key);
  check(/^\d+$/.test(value), "Enter a whole number.");
  return Number(value);
}
