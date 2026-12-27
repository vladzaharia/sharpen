import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { Menu, MenuItem, SearchField, Toggle } from "../../../packages/ui/src";
import { NOT_LINKED } from "../../../src/copy";
import type { PeopleList } from "./people-query";

type Choice = { value: string; label: string; count?: number };
/** What the list is narrowed to: one of the filters, or where people are known from. */
export type Narrow = { show?: string; known?: string; team?: string };

const TEAM_CHIPS = 3;

function Count({ value }: { value?: number }) {
  return value === undefined ? null : <small> {value}</small>;
}

/** A chip that holds the choices with no chip of their own. */
function MoreChip({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Choice[];
  value: string;
  onChange(value: string): void;
}) {
  const chosen = options.find((option) => option.value === value);
  return (
    <Menu
      label={label}
      trigger={
        <button
          type="button"
          className="ui-chips__chip"
          data-chosen={!!chosen || undefined}
          aria-label={chosen ? `${label}, ${chosen.label}` : undefined}
        >
          {chosen?.label ?? label}
          <Count value={chosen?.count} />
          <ChevronDown aria-hidden />
        </button>
      }
    >
      {options.map((option) => (
        <MenuItem
          key={option.value}
          onClick={() => onChange(option.value === value ? "" : option.value)}
        >
          <span className="office-players__option">
            {option.label}
            <Count value={option.count} />
            {option.value === value && <Check aria-label="Chosen" size={18} />}
          </span>
        </MenuItem>
      ))}
    </Menu>
  );
}

export function PeopleFilters({
  data,
  manager,
  narrow,
  text,
  onText,
  apply,
  children,
}: {
  data?: PeopleList;
  manager: boolean;
  narrow: Narrow;
  text: string;
  onText(text: string): void;
  apply(narrow: Narrow): void;
  /** What there is to do about the list, at its line's end. */
  children?: ReactNode;
}) {
  const counts = data?.counts ?? {};
  const { show, known, team } = narrow;
  const chip = (
    key: string,
    label: string,
    pressed: boolean,
    next: Narrow,
    count?: number,
  ) => (
    <Toggle key={key} pressed={pressed} onPressedChange={() => apply(next)}>
      {label}
      <Count value={count} />
    </Toggle>
  );
  const showChip = (value: keyof typeof counts, label: string) =>
    chip(
      value,
      label,
      show === value,
      { team, show: show === value ? undefined : value },
      counts[value],
    );
  const teams: Choice[] = [
    ...(data?.teams ?? []).map((one) => ({
      value: one.id,
      label: one.name,
      count: one.count,
    })),
    { value: "none", label: "No team", count: data?.noTeam },
  ];
  // "Not linked" and the other places someone is known from share one value.
  const where = known ? `known:${known}` : show ? `show:${show}` : "";
  const rest: Choice[] = [
    { value: "show:registered", label: "Registered", count: counts.registered },
    { value: "show:likely", label: "Likely suspension", count: counts.likely },
    { value: "show:conflict", label: "Conflict", count: counts.conflict },
    // Only a team whose league source reads rosters can have somebody off it.
    ...(counts["not-on-league"] || show === "not-on-league"
      ? [
          {
            value: "show:not-on-league",
            label: "Not on league",
            count: counts["not-on-league"],
          },
        ]
      : []),
    { value: "show:hidden", label: "Hidden", count: counts.hidden },
    { value: "known:discord", label: "In Discord" },
    { value: "known:league", label: "In the league" },
    { value: "known:league-only", label: "In the league, not in Discord" },
    {
      value: "show:letters",
      label: "Captains and Alternates",
      count: counts.letters,
    },
  ];
  return (
    <div className="office-players__filters" data-tour="players-filters">
      <SearchField
        label="Find a person"
        hideLabel
        placeholder="Name, number or team"
        value={text}
        onChange={(event) => onText(event.target.value.slice(0, 100))}
      />
      {/* A chip says a count: the line is drawn once, with the list. */}
      {data && (
        <fieldset aria-label="Show" className="ui-chips__run">
          {chip("all", "All", !show && !known && !team, {}, data?.everybody)}
          {!manager ? (
            showChip("registered", "Registered")
          ) : (
            <>
              {showChip("players", "Players")}
              {!!(counts.decide || show === "decide") &&
                showChip("decide", "To decide")}
              {teams.length > TEAM_CHIPS + 1 ? (
                <MoreChip
                  label="Team"
                  options={teams}
                  value={team ?? ""}
                  onChange={(value) =>
                    apply({ show, known, team: value || undefined })
                  }
                />
              ) : (
                (data?.teams.length ?? 0) > 0 &&
                teams.map((one) =>
                  chip(
                    one.value,
                    one.label,
                    team === one.value,
                    {
                      show,
                      known,
                      team: team === one.value ? undefined : one.value,
                    },
                    one.count,
                  ),
                )
              )}
              {!!(counts.suspended || show === "suspended") &&
                showChip("suspended", "Suspended")}
              {showChip("unlinked", NOT_LINKED)}
              <MoreChip
                label="Filters"
                options={rest}
                value={where}
                onChange={(value) => {
                  const [kind, one] = value.split(":");
                  apply({ team, ...(one && { [kind as string]: one }) });
                }}
              />
            </>
          )}
        </fieldset>
      )}
      {data && children}
    </div>
  );
}
