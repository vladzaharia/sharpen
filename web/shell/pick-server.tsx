import { type ReactNode, useId, useState } from "react";
import { SearchField } from "../../packages/ui/src";
import { FIND_CHANNEL, FIND_ROLE } from "../../src/copy";
import { Button, Empty } from "../ui";
import css from "./pick.css?url";
import { Task } from "./side";
import { Styles } from "./styles";

export type ServerRow = {
  id: string;
  /** With its # or @. */
  name: string;
  /** One line under the name. */
  meta?: ReactNode;
  /** What a person should know before choosing it. */
  warn?: ReactNode;
  /** A role's colour in Discord; null for one without. */
  color?: string | null;
  /** Cannot be newly chosen, such as one that is gone. */
  closed?: boolean;
  /** Buttons of this row. */
  after?: ReactNode;
};

/** The channels or roles of the server: a search, "None" as a row, then one row each. */
export function ServerList({
  what,
  label,
  rows,
  none,
  value,
  multi,
  limit,
  busy,
  onChange,
}: {
  what: "channel" | "role";
  label: string;
  rows: readonly ServerRow[];
  /** The words of the row that chooses nothing; left out where there is no such choice. */
  none?: string;
  value: readonly string[];
  multi?: boolean;
  limit?: number;
  busy?: boolean;
  onChange: (value: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const name = useId();
  const needle = query.trim().toLocaleLowerCase();
  const find = what === "role" ? FIND_ROLE : FIND_CHANNEL;
  const all: ServerRow[] = [...(none ? [{ id: "", name: none }] : []), ...rows];
  const shown = all.filter((row) =>
    row.name.toLocaleLowerCase().includes(needle),
  );
  return (
    <div className="shell-pick__list">
      <Styles href={css} />
      {rows.length > 0 && (
        <SearchField
          label={find}
          hideLabel
          placeholder={find}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      {shown.length > 0 && (
        <ul className="shell-pick__rows" aria-label={label}>
          {shown.map((row) => {
            const checked = row.id ? value.includes(row.id) : !value.length;
            return (
              <li key={row.id}>
                <label>
                  <input
                    type={multi ? "checkbox" : "radio"}
                    name={name}
                    value={row.id}
                    checked={checked}
                    disabled={
                      busy ||
                      (!checked &&
                        !!row.id &&
                        (row.closed ||
                          (multi &&
                            limit !== undefined &&
                            value.length >= limit)))
                    }
                    onChange={(event) =>
                      onChange(
                        !row.id
                          ? []
                          : !multi
                            ? [row.id]
                            : event.target.checked
                              ? [...value, row.id]
                              : value.filter((id) => id !== row.id),
                      )
                    }
                  />
                  {row.color !== undefined && (
                    <span
                      className="shell-pick__dot"
                      style={row.color ? { background: row.color } : undefined}
                      aria-hidden
                    />
                  )}
                  <span className="shell-pick__who">
                    <b>{row.name}</b>
                    {row.meta && <small>{row.meta}</small>}
                    {row.warn}
                  </span>
                </label>
                {row.after}
              </li>
            );
          })}
        </ul>
      )}
      {(!rows.length || !shown.length) && (
        <Empty
          action={
            query ? (
              <Button onClick={() => setQuery("")}>Clear search</Button>
            ) : undefined
          }
        >
          {query ? `No matching ${what}s` : `No ${what}s available.`}
        </Empty>
      )}
    </div>
  );
}

export const samePick = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

/** The choice beside the page. Esc and Cancel discard it; only `action` hands a changed
 * choice on. */
export function ServerPick({
  title,
  tip,
  opened,
  action = "Done",
  busy = false,
  error,
  blocked,
  onClose,
  onDone,
  ...list
}: Omit<Parameters<typeof ServerList>[0], "value" | "onChange" | "label"> & {
  title: string;
  tip?: ReactNode;
  opened: readonly string[];
  action?: string;
  error?: ReactNode;
  /** A choice that cannot be handed on. */
  blocked?: (value: readonly string[]) => boolean;
  onClose: () => void;
  onDone: (value: string[]) => void;
}) {
  const [value, setValue] = useState(() => [...opened]);
  const changed = !samePick(value, opened);
  return (
    <Task
      title={title}
      onClose={onClose}
      busy={busy}
      unsaved={changed}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={busy || !changed || blocked?.(value)}
            onClick={() => onDone(value)}
          >
            {action}
          </Button>
        </>
      }
    >
      <Styles href={css} />
      {tip && <p className="shell-pick__tip">{tip}</p>}
      <ServerList
        {...list}
        label={title}
        value={value}
        onChange={setValue}
        busy={busy}
      />
      {error}
    </Task>
  );
}
