import type {
  SectionDescriptor,
  SectionField,
} from "../../../src/core/sections";
import { mayEdit, sectionOff } from "../../../src/core/sections";
import { envOf, ownOf, type PageData } from "../../settings/data";
import {
  draftOf,
  fieldLabel,
  fieldSummary,
  isChanged,
  rendererOf,
  storedValue,
} from "../../settings/fields";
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
  part?: "area" | "rinks" | "schedule" | "restricted";
  /** Where the fields are kept, when that is not the section of the page they stand on. */
  section?: SectionDescriptor;
  fields: readonly SectionField[];
};
export type FormRow = RowView & {
  section: SectionDescriptor["id"];
  stored: unknown;
  diffs: Diff[];
};

export const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? "") === JSON.stringify(b ?? "");

const optionsOf = (own: Record<string, unknown> | undefined, id: string) => {
  const said = own?.[CHOICE_LINES[id] ?? ""];
  return Array.isArray(said)
    ? (said as { value: string; label: string; parent?: string }[])
    : undefined;
};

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
  const row = (field: SectionField, of: SectionDescriptor): FormRow[] => {
    const source = own[of.id];
    const renderer = rendererOf(field);
    const said = source?.[LABEL_LINES[field.id] ?? ""];
    const label =
      field.id === "fetchScope"
        ? "League updates"
        : typeof said === "string"
          ? said
          : fieldLabel(field);
    if (!renderer || !label || field.kind === "messages") return [];
    const options = optionsOf(source, field.id);
    if (CHOICE_LINES[field.id] && !options?.length) return [];
    const parent = DEPENDS_ON[field.id];
    if (parent && edits[parent] && !same(edits[parent].draft, source?.[parent]))
      return [];
    const stored = storedValue(
      field,
      { settings: data.settings, own },
      of.id,
      renderer,
    );
    const saved = draftOf(stored, renderer, env);
    const editable =
      mayEdit(field.editor, data.access) &&
      !sectionOff(of.owner, data) &&
      !sectionOff(field.module, data);
    const edit = editable ? edits[field.id] : undefined;
    const draft = edit ? edit.draft : saved;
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
    const conflict: Conflict | undefined =
      altered && !same(edit?.base, stored)
        ? { label, saved: was, mine: now }
        : undefined;
    const diffs = altered
      ? [{ id: field.id, field: field.id, label, was, now }]
      : [];
    return [
      {
        field,
        section: of.id,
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
    .map((group) => ({
      ...group,
      rows: group.fields.flatMap((field) =>
        row(field, group.section ?? section),
      ),
    }))
    .filter((group) => group.rows.length);
}
