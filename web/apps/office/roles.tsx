import { useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { KeyRound } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ConfirmDialog, SearchField } from "../../../packages/ui/src";
import { ROLE_SLOT_COPY, ROLE_UNSET, UNKNOWN_ROLE } from "../../../src/copy";
import {
  ROLE_REGISTRY,
  type RoleSlotId,
} from "../../../src/core/module-registry";
import { type SectionField, viewableFields } from "../../../src/core/sections";
import { ApiError, settingsQuery, workspaceKey } from "../../client";
import { envOf, ownOf, type PageData } from "../../settings/data";
import { fieldLabel, rendererOf, storedValue } from "../../settings/fields";
import { Place } from "../../shell/place";
import { Styles } from "../../shell/styles";
import { Button, Empty, Notice, toast } from "../../ui";
import { useWrite } from "../../use-write";
import { useWorkspace } from "../../workspace";
import { OfficePane } from "./parts/office-pane";
import css from "./roles.css?url";

const idsOf = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((id): id is string => typeof id === "string" && !!id)
    : typeof value === "string" && value
      ? [value]
      : [];
const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

type Row = {
  field: SectionField;
  label: string;
  stored: unknown;
  ids: string[];
  editable: boolean;
};

/** Which server role holds each rank and each way in. A press opens the choice beside the list. */
export function RolesPage({
  data,
  notice,
}: {
  data: PageData;
  notice?: ReactNode;
}) {
  const env = envOf(data);
  const own = ownOf(data);
  const [open, setOpen] = useState<string>();
  const rows = viewableFields(data.access, data).flatMap(
    ({ section, field }): Row[] => {
      const renderer = rendererOf(field);
      const label = fieldLabel(field);
      if (section !== "roles" || !renderer || !label) return [];
      const stored = storedValue(
        field,
        { settings: data.settings, own },
        section,
        renderer,
      );
      const editable =
        field.editor === "admin"
          ? data.access.administrator
          : data.access.manager;
      return [{ field, label, stored, ids: idsOf(stored), editable }];
    },
  );
  const blank = (field: SectionField) =>
    ROLE_UNSET[ROLE_REGISTRY[field.slot as RoleSlotId].unset];
  const name = (id: string) => {
    const role = env.roles.find((item) => item.id === id);
    return role ? `@${role.name}` : UNKNOWN_ROLE;
  };
  const value = (field: SectionField, ids: readonly string[]) =>
    ids.map(name).join(", ") || blank(field);
  const chosen = rows.find((row) => row.field.id === open);
  return (
    <Place
      id="office-roles"
      title="Roles"
      paint="snow"
      low
      sign={<KeyRound />}
      fact={`${rows.filter((row) => row.ids.length).length} set`}
      wide
    >
      <Styles href={css} />
      {notice}
      {rows.length ? (
        <ul className="office-roles__rows">
          {rows.map((row) => {
            const body = (
              <>
                <b>{row.label}</b>
                <span data-unset={!row.ids.length || undefined}>
                  {value(row.field, row.ids)}
                </span>
              </>
            );
            return (
              <li key={row.field.id} data-open={open === row.field.id || null}>
                {row.editable ? (
                  <button
                    type="button"
                    className="office-roles__row"
                    onClick={() => setOpen(row.field.id)}
                  >
                    {body}
                  </button>
                ) : (
                  <div className="office-roles__row">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <Empty>No roles to set</Empty>
      )}
      {chosen && (
        <RoleChoice
          key={chosen.field.id}
          row={chosen}
          data={data}
          blank={blank(chosen.field)}
          name={name}
          say={(ids) => value(chosen.field, ids)}
          onClose={() => setOpen(undefined)}
        />
      )}
    </Place>
  );
}

function RoleChoice({
  row,
  data,
  blank,
  name,
  say,
  onClose,
}: {
  row: Row;
  data: PageData;
  blank: string;
  name: (id: string) => string;
  say: (ids: readonly string[]) => string;
  onClose: () => void;
}) {
  const { guild } = useWorkspace();
  const queryClient = useQueryClient();
  const write = useWrite(guild, data.csrf, "settings");
  const roles = envOf(data).roles;
  const { field, label } = row;
  const slot = field.slot as RoleSlotId;
  const multi = field.kind === "roles";
  const limit = ROLE_REGISTRY[slot].many ?? 1;
  // Compare with what the pane opened on, even after a background read.
  const [base, setBase] = useState(() => ({
    stored: row.stored,
    ids: row.ids,
  }));
  const [selected, setSelected] = useState(row.ids);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const stale = !busy && !same(base.ids, row.ids);
  const changed = !same(selected, base.ids);
  // A place beside the page leaves it without closing the pane: that asks too.
  const leaving = useBlocker({
    withResolver: true,
    disabled: !changed || busy,
    enableBeforeUnload: changed && !busy,
    shouldBlockFn: ({ current, next }) =>
      current.pathname !== next.pathname ||
      current.search.guild !== next.search.guild,
  });
  const gone = (id: string) => !roles.some((role) => role.id === id);
  const removed = selected.some((id) => gone(id) && !base.ids.includes(id));
  const needle = query.trim().toLocaleLowerCase();
  const visible = [
    ...(multi ? [] : [""]),
    ...base.ids.filter(gone),
    ...roles.map((role) => role.id),
  ].filter((id) =>
    (id ? name(id) : blank).toLocaleLowerCase().includes(needle),
  );
  const pick = (ids: string[]) => {
    write.reset();
    setSelected(ids);
  };
  const put = (ids: string[], before: unknown) =>
    write.mutateAsync({
      action: "settings-section",
      section: "roles",
      values: { [field.id]: multi ? ids : (ids[0] ?? "") },
      base: { [field.id]: before ?? "" },
    });
  const refetch = () =>
    queryClient.invalidateQueries({ queryKey: settingsQuery(guild).queryKey });
  const failed = async (error: unknown) => {
    if (
      error instanceof ApiError &&
      (error.status === 401 || error.status === 403)
    )
      await queryClient.invalidateQueries({ queryKey: workspaceKey(guild) });
    else await refetch();
  };
  const save = async () => {
    setBusy(true);
    const was = base.ids;
    try {
      await put(selected, base.stored);
      await refetch();
      const now = multi ? selected : (selected[0] ?? "");
      toast(`${label}: ${say(selected)}`, "success", {
        undo: () => {
          void put(was, now)
            .then(refetch)
            .catch((error: Error) => {
              toast(error.message, "error");
              void failed(error);
            });
        },
      });
      onClose();
    } catch (error) {
      await failed(error);
      setBusy(false);
    }
  };
  return (
    <OfficePane
      title={label}
      fact={multi ? `${selected.length} of ${limit}` : "One role"}
      onClose={onClose}
      busy={busy}
      unsaved={changed}
      refusal={!stale && write.error?.message}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            aria-busy={busy}
            disabled={busy || stale || removed || !changed}
            onClick={() => void save()}
          >
            Save
          </Button>
        </>
      }
    >
      {stale && (
        <div className="roster-conflict" role="alert">
          <Notice tone="warning">{label} changed while you were editing</Notice>
          <p>Saved: {say(row.ids)}</p>
          <p>Your choice: {say(selected)}</p>
          <div className="actions">
            <Button
              onClick={() => {
                setBase({ stored: row.stored, ids: row.ids });
                pick(row.ids);
              }}
            >
              Use saved
            </Button>
            <Button
              onClick={() => setBase({ stored: row.stored, ids: row.ids })}
            >
              Keep mine
            </Button>
          </div>
        </div>
      )}
      <p className="office-pane__note">{ROLE_SLOT_COPY[slot].grants}</p>
      <SearchField
        label="Search roles"
        hideLabel
        placeholder="Search roles"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {visible.length ? (
        <fieldset className="office-roles__choices" aria-label={label}>
          {visible.map((id) => {
            const checked = id ? selected.includes(id) : !selected.length;
            return (
              <label key={id}>
                <input
                  type={multi ? "checkbox" : "radio"}
                  name="office-role"
                  checked={checked}
                  disabled={
                    busy ||
                    (!checked &&
                      ((!!id && gone(id)) ||
                        (multi && selected.length >= limit)))
                  }
                  onChange={(event) =>
                    pick(
                      multi
                        ? event.target.checked
                          ? [...selected, id]
                          : selected.filter((other) => other !== id)
                        : id
                          ? [id]
                          : [],
                    )
                  }
                />
                <span>{id ? name(id) : blank}</span>
              </label>
            );
          })}
        </fieldset>
      ) : (
        <Empty
          action={<Button onClick={() => setQuery("")}>Clear search</Button>}
        >
          No matching roles
        </Empty>
      )}
      {leaving.status === "blocked" && (
        <ConfirmDialog
          title="Discard changes?"
          tone="danger"
          confirm="Discard"
          onClose={leaving.reset}
          onConfirm={leaving.proceed}
        />
      )}
    </OfficePane>
  );
}
