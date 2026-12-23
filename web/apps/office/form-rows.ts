import {
  DEFENSE_PAIRS,
  FORWARD_LINES,
  MESSAGE_CHOICE,
} from "../../../src/copy";
import type {
  SectionDescriptor,
  SectionField,
} from "../../../src/core/sections";
import { mayEdit, sectionOff } from "../../../src/core/sections";
import type { GameSettings } from "../../../src/team/settings";
import { envOf, ownOf, type PageData } from "../../settings/data";
import {
  draftOf,
  fieldLabel,
  fieldSummary,
  isChanged,
  rendererOf,
  storedValue,
} from "../../settings/fields";
import { describe, patchOf, toValues, type Values } from "../../team/messages";
import type { Conflict, RowView } from "./form-fields";
import type { Diff, Edit, Edits } from "./form-kept";

/** A field a section's store labels itself (`SectionStore.describe`), by the line that carries the label. */
const LABEL_LINES: Record<string, string> = { postHour: "postTimeLabel" };
/** A `choices` field whose store lists its choices in words, by the line that carries them. */
const CHOICE_LINES: Record<string, string> = {
  groups: "groupChoices",
  follow: "followChoices",
};
/** A field whose choices belong to another field's value: it is hidden while that field is changed and not saved. */
const DEPENDS_ON: Record<string, string> = { groups: "area", follow: "area" };

export type GroupView = {
  title?: string;
  part?: "area" | "rinks" | "schedule" | "destinations" | "restricted";
  fields: readonly SectionField[];
};
export type FormRow = RowView & { stored: unknown; diffs: Diff[] };

export const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? "") === JSON.stringify(b ?? "");

const optionsOf = (own: Record<string, unknown> | undefined, id: string) => {
  const said = own?.[CHOICE_LINES[id] ?? ""];
  return Array.isArray(said)
    ? (said as { value: string; label: string; parent?: string }[])
    : undefined;
};

const MESSAGE_LABELS: Record<keyof typeof describe, string> = {
  open_days: MESSAGE_CHOICE.openDays,
  ping_role: MESSAGE_CHOICE.pingRole,
  nudge: MESSAGE_CHOICE.nudge,
  gameday: MESSAGE_CHOICE.gameday,
  roster_publish_minutes: MESSAGE_CHOICE.lineup,
  max_lines: FORWARD_LINES,
  max_pairs: DEFENSE_PAIRS,
  min_dressed: MESSAGE_CHOICE.minimum,
};
const messageKey = (key: keyof GameSettings) =>
  (key === "nudge_minutes" ? "nudge" : key) as keyof typeof describe;

/** Keep just the message controls this person touched. A refresh may have
 * changed a different setting, including a different part of the lineup. */
function messages(edit: Edit, current: GameSettings) {
  const base = edit.base as GameSettings;
  const before = toValues(base);
  const draft = { ...toValues(current) };
  for (const key of Object.keys(before) as (keyof Values)[]) {
    const value = (edit.draft as Values)[key];
    if (value !== before[key]) draft[key] = value;
  }
  const patch = patchOf(current, draft);
  const mine = { ...current, ...patch };
  const touched = Object.keys(patch) as (keyof GameSettings)[];
  const diffs = [...new Set(touched.map(messageKey))].map((key) => ({
    id: `messages/${key}`,
    field: "messages",
    label: MESSAGE_LABELS[key],
    was: describe[key](current),
    now: describe[key](mine),
  }));
  const changed = touched.find((key) => base[key] !== current[key]);
  if (!changed) return { draft, diffs };
  const key = messageKey(changed);
  return {
    draft,
    diffs,
    conflict: {
      label: MESSAGE_LABELS[key],
      saved: describe[key](current),
      mine: describe[key](mine),
    },
  };
}

/** The rows of a section as they stand: what is saved, what is typed over it,
 * who may change it, and whether somebody else changed it since. */
export function rowsOf({
  data,
  section,
  groups,
  edits,
  busy,
  change,
}: {
  data: PageData;
  section: SectionDescriptor;
  groups: readonly GroupView[];
  edits: Edits;
  busy: boolean;
  change: (id: string, edit?: Edit) => void;
}) {
  const env = envOf(data);
  const own = ownOf(data);
  const source = own[section.id];
  const row = (field: SectionField): FormRow[] => {
    const renderer = rendererOf(field);
    const said = source?.[LABEL_LINES[field.id] ?? ""];
    const label =
      field.id === "timeZone" && section.id === "time"
        ? "Club time"
        : field.id === "fetchScope"
          ? "League updates"
          : typeof said === "string"
            ? said
            : fieldLabel(field);
    if (!renderer || !label || (field.kind === "messages" && !env.messages))
      return [];
    const options = optionsOf(source, field.id);
    if (CHOICE_LINES[field.id] && !options?.length) return [];
    const parent = DEPENDS_ON[field.id];
    if (parent && edits[parent] && !same(edits[parent].draft, source?.[parent]))
      return [];
    const stored =
      field.kind === "messages"
        ? env.messages
        : storedValue(
            field,
            { settings: data.settings, own },
            section.id,
            renderer,
          );
    const saved = draftOf(stored, renderer, env);
    const editable =
      mayEdit(field.editor, data.access) &&
      !sectionOff(section.owner, data) &&
      !sectionOff(field.module, data);
    const edit = editable ? edits[field.id] : undefined;
    const composite =
      field.kind === "messages" && edit && env.messages
        ? messages(edit, env.messages)
        : undefined;
    const draft = composite?.draft ?? (edit ? edit.draft : saved);
    const altered = !!edit && isChanged(field, draft, stored, renderer, env);
    const props = {
      field,
      label,
      draft,
      env,
      options,
      disabled: !editable || busy,
      // A new choice explicitly supersedes an older draft of this same field.
      onChange: (next: unknown) =>
        change(
          field.id,
          isChanged(field, next, stored, renderer, env)
            ? { draft: next, base: stored }
            : undefined,
        ),
    };
    const was = fieldSummary({ ...props, draft: saved });
    const now = fieldSummary(props);
    const conflict: Conflict | undefined = composite
      ? composite.conflict
      : altered && !same(edit?.base, stored)
        ? { label, saved: was, mine: now }
        : undefined;
    const diffs = !altered
      ? []
      : (composite?.diffs ?? [
          { id: field.id, field: field.id, label, was, now },
        ]);
    return [
      {
        field,
        renderer,
        stored,
        saved,
        altered,
        props,
        editable,
        conflict,
        diffs,
      },
    ];
  };
  return groups
    .map((group) => ({ ...group, rows: group.fields.flatMap(row) }))
    .filter((group) => group.rows.length);
}
