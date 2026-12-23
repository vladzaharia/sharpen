/**
 * A form that was refused stays with its writer for a day: "Open it again" opens it with everything in it.
 * The form is remembered when it opens, filled in when it is refused, and gone once it was accepted.
 */
import type { Interaction, ModalComponent } from "../protocol";

const DAY = 24 * 60 * 60 * 1000;
const UUID = "([0-9a-f-]{36})";
const REOPEN = new RegExp(
  `^(?:tm:v:-:form:${UUID}|tm:dm:\\d{17,20}:${UUID}:open-form)$`,
);
type Given = Record<string, string | string[]>;
type Modal = { custom_id: string; title: string; components: unknown[] };

/** The form a press asks to open again. */
export const heldForm = (i: Interaction) =>
  i.type === 3
    ? REOPEN.exec(i.data?.custom_id ?? "")
        ?.slice(1)
        .find(Boolean)
    : undefined;

/** The button of a held form. In a direct message it names its server, as every button there does. */
const openForm = (id: string, customId: string) => {
  const guild = /^tm:dm:(\d{17,20}):/.exec(customId)?.[1];
  return guild ? `tm:dm:${guild}:${id}:open-form` : `tm:v:-:form:${id}`;
};

/** Whether an answer offers a held form again. */
export const offersForm = (answer: object) =>
  /"tm:v:-:form:|:open-form"/.test(JSON.stringify(answer));

export function remember(
  sql: SqlStorage,
  user: string,
  modal: Modal,
  now: number,
) {
  forget(sql, user, modal.custom_id);
  sql.exec(
    'INSERT INTO held_forms (id,user_id,form,"values",until) VALUES (?,?,?,?,?)',
    crypto.randomUUID(),
    user,
    JSON.stringify(modal),
    "{}",
    now + DAY,
  );
}
const FORM_ID = "json_extract(form,'$.custom_id')";
export const forget = (sql: SqlStorage, user: string, customId: string) =>
  sql.exec(
    `DELETE FROM held_forms WHERE user_id=? AND ${FORM_ID}=?`,
    user,
    customId,
  );

/** Keeps what was typed and returns the button's custom id; undefined when the form was opened too long ago. */
export function hold(
  sql: SqlStorage,
  user: string,
  i: Interaction,
  now: number,
) {
  const row = sql
    .exec<{ id: string }>(
      `UPDATE held_forms SET "values"=?, until=? WHERE user_id=? AND ${FORM_ID}=? AND until>? RETURNING id`,
      JSON.stringify(given(i.data?.components ?? [])),
      now + DAY,
      user,
      i.data?.custom_id ?? "",
      now,
    )
    .toArray()[0];
  return row && openForm(row.id, i.data?.custom_id ?? "");
}
function given(parts: ModalComponent[], found: Given = {}): Given {
  for (const part of parts) {
    if (part.custom_id && part.values) found[part.custom_id] = part.values;
    else if (part.custom_id && part.value !== undefined)
      found[part.custom_id] = part.value;
    if (part.component) given([part.component], found);
    if (part.components) given(part.components, found);
  }
  return found;
}

/** The button that opens a held form again, and what was typed in it. */
export function heldAs(
  sql: SqlStorage,
  user: string,
  customId: string,
  now: number,
) {
  const row = sql
    .exec<{ id: string; values: string }>(
      `SELECT id,"values" FROM held_forms WHERE user_id=? AND ${FORM_ID}=? AND until>?`,
      user,
      customId,
      now,
    )
    .toArray()[0];
  return (
    row && {
      reopen: openForm(row.id, customId),
      values: JSON.parse(row.values) as Given,
    }
  );
}

/** The form with everything in it, for its writer alone. */
export function reopen(sql: SqlStorage, user: string, id: string, now: number) {
  const row = sql
    .exec<{ form: string; values: string }>(
      'SELECT form,"values" FROM held_forms WHERE id=? AND user_id=? AND until>?',
      id,
      user,
      now,
    )
    .toArray()[0];
  if (!row) return;
  const values = JSON.parse(row.values) as Given;
  return { type: 9, data: filled(JSON.parse(row.form), values) };
}
const PICKS: Record<number, string> = { 5: "user", 6: "role", 8: "channel" };
function filled(part: unknown, values: Given): unknown {
  if (Array.isArray(part)) return part.map((one) => filled(one, values));
  if (!part || typeof part !== "object") return part;
  const field = part as Record<string, unknown> & { type?: number };
  const value = values[String(field.custom_id)];
  if (value === undefined || field.type === undefined)
    return Object.fromEntries(
      Object.entries(field).map(([key, inner]) => [key, filled(inner, values)]),
    );
  if (field.type === 4) return { ...field, value };
  const picked = [value].flat();
  if (PICKS[field.type])
    return {
      ...field,
      default_values: picked.map((id) => ({
        id,
        type: PICKS[field.type ?? 0],
      })),
    };
  if (!Array.isArray(field.options)) return field;
  return {
    ...field,
    options: field.options.map(({ default: _, ...option }) =>
      picked.includes(option.value) ? { ...option, default: true } : option,
    ),
  };
}
