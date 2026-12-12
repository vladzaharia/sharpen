import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";
import type { SectionDescriptor, SectionField } from "../../src/core/sections";
import { mayEdit, sectionOff } from "../../src/core/sections";
import { settingsQuery } from "../client";
import { Button, ConfirmDialog, Failure, Form, InFlight, toast } from "../ui";
import { useWrite } from "../use-write";
import { useWorkspace } from "../workspace";
import type { PageData } from "./data";
import { envOf, ownOf } from "./data";
import { EquipmentPoolGroup, useEquipmentPool } from "./extras";
import {
  draftOf,
  fieldLabel,
  isChanged,
  rendererOf,
  storedValue,
  valueOfDraft,
} from "./fields";

/** A field a section's store labels itself (`SectionStore.describe`), by the line that carries the label. */
const LABEL_LINES: Record<string, string> = { postHour: "postTimeLabel" };
/** A `choices` field whose store lists its choices in words, by the line that carries them. */
const CHOICE_LINES: Record<string, string> = {
  groups: "groupChoices",
  follow: "followChoices",
};

/** A field whose choices belong to another field's value: it is hidden while that field is changed and not saved. */
const DEPENDS_ON: Record<string, string> = { groups: "area", follow: "area" };

const optionsOf = (own: Record<string, unknown> | undefined, id: string) => {
  const said = own?.[CHOICE_LINES[id] ?? ""];
  return Array.isArray(said)
    ? (said as { value: string; label: string; parent?: string }[])
    : undefined;
};

export type GroupView = {
  id: string;
  /** The group's name, shown as its heading when the page has more than one group. */
  title: string;
  fields: readonly SectionField[];
  actions?: ReactNode;
  below?: ReactNode;
};

/**
 * A settings page: its groups as divided blocks, and one Save at the end that sends every field
 * changed on the page in one request, with the values opened as `base`. A save the server calls
 * stale reloads the settings and keeps what was typed, so the next Save is made against the new
 * values. The equipment pool is another server's setting, so it follows the page's request.
 */
export function SettingsForm({
  data,
  section,
  title,
  groups,
  withPool,
}: {
  data: PageData;
  section: SectionDescriptor;
  /** The page's name, said in its saved toast. */
  title: string;
  groups: readonly GroupView[];
  withPool: boolean;
}) {
  const { guild } = useWorkspace();
  const queryClient = useQueryClient();
  const write = useWrite(guild, data.csrf, "settings");
  const poolWrite = useWrite(guild, data.csrf);
  const pool = useEquipmentPool(
    data,
    withPool && data.scope === "manager" && data.access.administrator,
  );
  const env = envOf(data);
  const [touched, setTouched] = useState<Record<string, unknown>>({});
  const [confirming, setConfirming] = useState(false);
  // Set before the request goes, so a second press in the same instant sends nothing.
  const sending = useRef(false);
  const busy = write.isPending || poolWrite.isPending;
  const rows = groups.map((group) => ({
    ...group,
    rows: group.fields.flatMap((field) => {
      const renderer = rendererOf(field);
      const said = LABEL_LINES[field.id]
        ? ownOf(data)[section.id]?.[LABEL_LINES[field.id] ?? ""]
        : undefined;
      const label = typeof said === "string" ? said : fieldLabel(field);
      if (!renderer || !label) return [];
      const own = ownOf(data)[section.id];
      // Choices the store lists are none without them, and stale once the field they depend on is changed.
      if (CHOICE_LINES[field.id] && !optionsOf(own, field.id)?.length)
        return [];
      const parent = DEPENDS_ON[field.id];
      if (
        parent &&
        Object.hasOwn(touched, parent) &&
        (touched[parent] || null) !== (own?.[parent] ?? null)
      )
        return [];
      const stored = storedValue(
        field,
        { settings: data.settings, own: ownOf(data) },
        section.id,
        renderer,
      );
      const draft = Object.hasOwn(touched, field.id)
        ? touched[field.id]
        : draftOf(stored, renderer, env);
      const off =
        sectionOff(section.owner, data) ?? sectionOff(field.module, data);
      const editable = mayEdit(field.editor, data.access) && !off;
      return [{ field, label, renderer, stored, draft, editable }];
    }),
  }));
  const changed = rows
    .flatMap((group) => group.rows)
    .filter(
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
  const failure = (poolWrite.error ?? write.error) as
    | (Error & { field?: string })
    | null;
  const refetch = () =>
    queryClient.invalidateQueries({ queryKey: settingsQuery(guild).queryKey });
  const run = async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      if (changed.length) {
        const sent = touched;
        await write.mutateAsync({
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
        });
        // Typed values stay until the saved ones have been read back, so no field shows its old value.
        await refetch();
        // Only what was sent is cleared: a field typed in while the save ran keeps its edit.
        setTouched((current) =>
          Object.fromEntries(
            Object.entries(current).filter(
              ([id, draft]) => !Object.hasOwn(sent, id) || sent[id] !== draft,
            ),
          ),
        );
      }
      if (pool.changed) {
        await poolWrite.mutateAsync(
          pool.leaving
            ? {
                action: "equipment-pool",
                sourceGuildId: "own",
                confirmLeavePool: pool.poolId,
              }
            : { action: "equipment-pool", sourceGuildId: pool.value },
        );
        await refetch();
        pool.reset();
      }
      toast(`${title} saved.`);
    } catch {
      await refetch();
    } finally {
      sending.current = false;
    }
  };
  const submit = () => {
    if (busy || (!changed.length && !pool.changed)) return;
    if (pool.changed && pool.leaving) setConfirming(true);
    else void run();
  };
  const many = groups.length + (pool.shown && withPool ? 1 : 0) > 1;
  const edited = () => {
    write.reset();
    poolWrite.reset();
  };
  return (
    <Form
      className="settings-groups"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {rows.map((group) => (
        <div className="settings-group" key={group.id}>
          {(many || group.actions) && (
            <header className="panel-heading">
              {many && <h2>{group.title}</h2>}
              {group.actions}
            </header>
          )}
          <div className="form-grid">
            {group.rows.map(({ field, label, renderer, draft, editable }) => (
              <div
                key={field.id}
                className={renderer.wide ? "settings-wide" : undefined}
              >
                <renderer.Control
                  field={field}
                  label={label}
                  draft={draft}
                  onChange={(next) => {
                    edited();
                    setTouched((current) => ({ ...current, [field.id]: next }));
                  }}
                  disabled={!editable || busy}
                  env={env}
                  options={optionsOf(ownOf(data)[section.id], field.id)}
                />
              </div>
            ))}
          </div>
          {group.below}
        </div>
      ))}
      {withPool && pool.shown && (
        <EquipmentPoolGroup
          pool={{
            ...pool,
            choose: (next) => {
              edited();
              pool.choose(next);
            },
          }}
          heading={many}
          busy={busy}
        />
      )}
      <div className="actions settings-save">
        {busy && <InFlight>Saving</InFlight>}
        <Button
          type="submit"
          variant="primary"
          disabled={(!changed.length && !pool.changed) || busy}
        >
          Save
        </Button>
      </div>
      {failure && <Failure error={failure} />}
      {confirming && (
        <ConfirmDialog
          title="Permanently leave shared equipment?"
          tone="danger"
          confirm="Leave permanently"
          busy={busy}
          onClose={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void run();
          }}
        >
          <p>Leaving cannot be undone.</p>
        </ConfirmDialog>
      )}
    </Form>
  );
}
