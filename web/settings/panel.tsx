import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";
import type { SectionDescriptor, SectionField } from "../../src/core/sections";
import { mayEdit, sectionOff } from "../../src/core/sections";
import { settingsQuery } from "../client";
import { Button, Failure, Form, toast } from "../ui";
import { useWrite } from "../use-write";
import { useWorkspace } from "../workspace";
import type { PageData } from "./data";
import { envOf } from "./data";
import {
  draftOf,
  fieldLabel,
  isChanged,
  rendererOf,
  storedValue,
  valueOfDraft,
} from "./fields";

/**
 * One group of a settings page: its fields as the declared kinds say, and one Save that sends only
 * what changed, with the values opened as `base`. A save the server calls stale reloads the
 * settings and keeps what was typed, so the next Save is made against the new values.
 */
export function SettingsGroup({
  data,
  section,
  title,
  heading,
  fields,
  actions,
  below,
}: {
  data: PageData;
  section: SectionDescriptor;
  /** The group's name, said in its saved toast. */
  title: string;
  /** Show the name as a heading: only when the page has more than one group. */
  heading: boolean;
  fields: readonly SectionField[];
  actions?: ReactNode;
  below?: ReactNode;
}) {
  const { guild } = useWorkspace();
  const queryClient = useQueryClient();
  const write = useWrite(guild, data.csrf, "settings");
  const env = envOf(data);
  const [touched, setTouched] = useState<Record<string, unknown>>({});
  // Set before the request goes, so a second press in the same instant sends nothing.
  const sending = useRef(false);
  const rows = fields.flatMap((field) => {
    const renderer = rendererOf(field);
    const label = fieldLabel(field);
    if (!renderer || !label) return [];
    const stored = storedValue(field, data.settings, renderer);
    const draft = Object.hasOwn(touched, field.id)
      ? touched[field.id]
      : draftOf(stored, renderer, env);
    const off =
      sectionOff(section.owner, data) ?? sectionOff(field.module, data);
    const editable = mayEdit(field.editor, data.access) && !off;
    return [{ field, label, renderer, stored, draft, editable }];
  });
  const changed = rows.filter(
    (row) =>
      row.editable &&
      isChanged(
        row.field,
        touched[row.field.id],
        row.stored,
        row.renderer,
        env,
      ),
  );
  const failure = write.error as (Error & { field?: string }) | null;
  const save = () => {
    if (sending.current) return;
    sending.current = true;
    write.mutate(
      {
        action: "settings-section",
        section: section.id,
        values: Object.fromEntries(
          changed.map((row) => [
            row.field.id,
            valueOfDraft(row.draft, row.renderer, env),
          ]),
        ),
        base: Object.fromEntries(
          changed.map((row) => [
            row.field.id,
            row.field.kind === "messages" ? {} : (row.stored ?? ""),
          ]),
        ),
      },
      {
        // Typed values stay until the saved ones have been read back, so no field shows its old value.
        onSuccess: async () => {
          await queryClient.invalidateQueries({
            queryKey: settingsQuery(guild).queryKey,
          });
          setTouched({});
          sending.current = false;
          toast(`${title} saved.`);
        },
        onError: async () => {
          await queryClient.invalidateQueries({
            queryKey: settingsQuery(guild).queryKey,
          });
          sending.current = false;
        },
      },
    );
  };
  return (
    <div className="settings-group">
      {(heading || actions) && (
        <header className="panel-heading">
          {heading && <h2>{title}</h2>}
          {actions}
        </header>
      )}
      <Form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (changed.length && !write.isPending) save();
        }}
      >
        <div className="form-grid">
          {rows.map(({ field, label, renderer, draft, editable }) => (
            <div
              key={field.id}
              className={renderer.wide ? "settings-wide" : undefined}
            >
              <renderer.Control
                field={field}
                label={label}
                draft={draft}
                onChange={(next) => {
                  write.reset();
                  setTouched((current) => ({ ...current, [field.id]: next }));
                }}
                disabled={!editable || write.isPending}
                env={env}
              />
            </div>
          ))}
        </div>
        <div className="actions">
          <Button
            type="submit"
            variant="primary"
            disabled={!changed.length || write.isPending}
          >
            Save
          </Button>
        </div>
        {failure && <Failure error={failure} />}
      </Form>
      {below}
    </div>
  );
}
