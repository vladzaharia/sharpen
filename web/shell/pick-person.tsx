import { Check, Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ListRow, Plate, RowList, SearchField } from "../../packages/ui/src";
import { Empty } from "../ui";
import css from "./pick.css?url";
import { PickField } from "./pick-field";
import { Task } from "./side";
import { Styles } from "./styles";

export type Person = {
  id: string;
  name: string;
  number?: string | number | null;
  /** The line under the name. */
  meta?: ReactNode;
};

/** A shorter list is read; a longer one is searched. */
const SEARCH_FROM = 10;

const numeral = (person: Person) => String(person.number ?? "").trim();

/** One way to choose a person: number tile, name, second line, A to Z. */
export function PeopleList({
  people,
  label,
  what = "players",
  chosen,
  none,
  add,
  text,
  onText,
  onPick,
}: {
  people: readonly Person[];
  label: string;
  what?: "players" | "accounts";
  /** The id that is chosen now. */
  chosen?: string;
  /** The words of the row that chooses nobody, its id "". */
  none?: string;
  /** A pick adds the person to a list. */
  add?: boolean;
  /** Kept by a caller that comes back to the same names. */
  text?: string;
  onText?: (text: string) => void;
  onPick: (id: string) => void;
}) {
  const [own, setOwn] = useState("");
  const typed = text ?? own;
  const long = people.length >= SEARCH_FROM;
  const query = long ? typed.trim().toLocaleLowerCase() : "";
  const found = people
    .filter(
      (person) =>
        !query ||
        person.name.toLocaleLowerCase().includes(query) ||
        numeral(person) === query.replace("#", ""),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const rows: Person[] =
    none && !query ? [{ id: "", name: none }, ...found] : found;
  return (
    <div className="shell-pick__people">
      <Styles href={css} />
      {long && (
        <SearchField
          label="Name or number"
          hideLabel
          placeholder="Name or number"
          value={typed}
          onChange={(event) => (onText ?? setOwn)(event.target.value)}
        />
      )}
      {rows.length === 0 ? (
        <Empty>{people.length ? `No ${what} match` : `No ${what}`}</Empty>
      ) : (
        <RowList label={label} cells={{ lead: true, fact: true }}>
          {rows.map((person) => (
            <ListRow
              key={person.id}
              item={person.id}
              lead={<Plate number={numeral(person)} name={person.name} />}
              name={person.name}
              meta={person.meta}
              fact={
                add ? (
                  <Plus size={18} aria-hidden />
                ) : person.id === chosen ? (
                  <Check size={18} aria-hidden />
                ) : null
              }
              open={
                <button
                  type="button"
                  aria-pressed={add ? undefined : person.id === chosen}
                  onClick={() => onPick(person.id)}
                />
              }
            />
          ))}
        </RowList>
      )}
    </div>
  );
}

/** A field holding one person, chosen from `PeopleList` beside it. */
export function PersonField({
  label,
  hideLabel,
  value,
  people,
  what,
  empty,
  none,
  error,
  disabled,
  onChange,
}: {
  label: string;
  hideLabel?: boolean;
  value: string;
  people: readonly Person[];
  what?: "players" | "accounts";
  /** What the field says before a choice. */
  empty: string;
  /** Offered where nobody is a choice. */
  none?: string;
  error?: string | null;
  disabled?: boolean;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const person = people.find((item) => item.id === value);
  return (
    <>
      <PickField
        label={label}
        hideLabel={hideLabel}
        value={person?.name ?? empty}
        lead={
          person && (
            <Plate number={numeral(person)} name={person.name} size={32} />
          )
        }
        error={error}
        disabled={disabled}
        onClick={() => setOpen(true)}
      />
      {open && (
        <Task title={label} onClose={() => setOpen(false)} unsaved={false}>
          <PeopleList
            people={people}
            label={label}
            what={what}
            chosen={value}
            none={none}
            onPick={(id) => {
              onChange(id);
              setOpen(false);
            }}
          />
        </Task>
      )}
    </>
  );
}
