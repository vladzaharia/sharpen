import { useLayoutEffect, useRef } from "react";
import { ListRow, Plate, RowList, SearchField } from "../../../packages/ui/src";
import type { Paint } from "../../../packages/ui/src/paint";
import { Task } from "../../shell/side";
import { Empty } from "../../ui";
import { type effectiveMarks, markWord, type RollRow } from "./ops";

/** Everybody by name or number, with who is not on the list as a group of their own. */
export function FindPlayer({
  rows,
  ids,
  marks,
  paint,
  onClose,
  onPick,
  text,
  onText,
}: {
  rows: RollRow[];
  /** Who stands on the page now. */
  ids: string[];
  marks: ReturnType<typeof effectiveMarks>;
  paint?: Paint;
  onClose: () => void;
  onPick: (row: RollRow) => void;
  /** Kept by the caller, so Back from a person finds the same names. */
  text: string;
  onText: (text: string) => void;
}) {
  const page = useRef<HTMLDivElement>(null);
  // In the press that opened it, or a phone keeps its keys down.
  useLayoutEffect(() => {
    page.current?.querySelector("input")?.focus({ preventScroll: true });
  }, []);
  const query = text.trim().toLocaleLowerCase();
  const found = [...new Map(rows.map((row) => [row.person.id, row])).values()]
    .filter(
      ({ person }) =>
        !query ||
        person.name.toLocaleLowerCase().includes(query) ||
        person.number === query.replace("#", ""),
    )
    .sort((a, b) => a.person.name.localeCompare(b.person.name));
  const groups = [
    { rows: found.filter(({ person }) => ids.includes(person.id)) },
    {
      title: "Not on tonight’s list",
      rows: found.filter(({ person }) => !ids.includes(person.id)),
    },
  ].filter((group) => group.rows.length);
  return (
    <Task title="Find player" paint={paint} onClose={onClose} unsaved={false}>
      <div className="rally-roll__find" ref={page}>
        <SearchField
          label="Name or number"
          hideLabel
          placeholder="Name or number"
          data-landing=""
          value={text}
          onChange={(event) => onText(event.target.value)}
        />
        {groups.length === 0 && (
          <Empty>{rows.length ? "No players match" : "No players"}</Empty>
        )}
        {groups.map(({ title, rows }) => (
          <section key={title ?? "list"}>
            {title && <h3>{title}</h3>}
            <RowList label={title ?? "Find player"} cells={{ lead: true }}>
              {rows.map((row) => {
                const status = marks.get(row.person.id)?.status;
                return (
                  <ListRow
                    key={row.person.id}
                    item={row.person.id}
                    lead={
                      <Plate
                        number={row.person.number}
                        name={row.person.name}
                      />
                    }
                    name={row.person.name}
                    meta={[
                      row.position,
                      row.timing,
                      status ? markWord(status) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    open={<button type="button" onClick={() => onPick(row)} />}
                  />
                );
              })}
            </RowList>
          </section>
        ))}
      </div>
    </Task>
  );
}
