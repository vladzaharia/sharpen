import { Check, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { Menu, MenuItem, SearchField, Toggle } from "../../../packages/ui/src";
import type { PlayerRow } from "../../../src/team/players";
import {
  countOf,
  FROM_ROSTER,
  type PlayersView,
  STATUSES,
  teamIds,
} from "./players-list";

type Choice = { value: string; label: string; count?: number };
const NO_TEAM = { id: "none", name: "No team" };
/** With more teams than this the row of chips would push the statuses away. */
const TEAM_CHIPS = 3;

function Count({ value }: { value?: number }) {
  return value === undefined ? null : <small>{value}</small>;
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

export function PlayerFilters({
  data,
  everyone,
  team,
  status,
  text,
  onText,
  apply,
  children,
}: {
  data: PlayersView;
  /** The club without a filter, once it is read. */
  everyone?: readonly PlayerRow[];
  team: string;
  status: string;
  text: string;
  onText(text: string): void;
  apply(team: string, status: string): void;
  /** What there is to do about the list, at its line's end. */
  children?: ReactNode;
}) {
  const count = (filter: { team?: string; status?: string }) =>
    everyone && countOf(everyone, filter);
  const choice = (value: string): Choice => ({
    value,
    label: STATUSES.find((one) => one.value === value)?.label ?? "",
    count: count({ team, status: value }),
  });
  const loose = (everyone ?? data.players).some((row) => !teamIds(row).length);
  const teams: Choice[] =
    data.teams.length > 1 || team || loose
      ? [...data.teams, ...(loose || team === "none" ? [NO_TEAM] : [])].map(
          (one) => ({
            value: one.id,
            label: one.name,
            count: count({ team: one.id, status }),
          }),
        )
      : [];
  const own = ["review", "suspended"].filter(
    (value) =>
      (data.league.roster || !FROM_ROSTER.includes(value)) &&
      (value === status || !!count({ status: value })),
  );
  const rest = STATUSES.map((one) => one.value).filter(
    (value) =>
      !own.includes(value) &&
      (data.league.roster || !FROM_ROSTER.includes(value)),
  );
  const chip = (
    one: Choice,
    pressed: boolean,
    press: () => void,
  ): ReactNode => (
    <Toggle key={one.value} pressed={pressed} onPressedChange={press}>
      {one.label}
      <Count value={one.count} />
    </Toggle>
  );
  const statusChip = (value: string) =>
    chip(choice(value), value === status, () =>
      apply(team, value === status ? "" : value),
    );
  return (
    <div className="office-players__filters" data-tour="players-filters">
      <SearchField
        label="Find a player"
        hideLabel
        placeholder="Find a player"
        value={text}
        onChange={(event) => onText(event.target.value)}
      />
      <fieldset aria-label="Show">
        {chip(
          { value: "all", label: "All", count: count({}) },
          !team && !status,
          () => apply("", ""),
        )}
        {own.includes("review") && statusChip("review")}
        {teams.length > TEAM_CHIPS + 1 ? (
          <MoreChip
            label="Team"
            options={teams}
            value={team}
            onChange={(value) => apply(value, status)}
          />
        ) : (
          teams.map((one) =>
            chip(one, one.value === team, () =>
              apply(one.value === team ? "" : one.value, status),
            ),
          )
        )}
        {own.includes("suspended") && statusChip("suspended")}
        <MoreChip
          label="Status"
          options={rest.map(choice)}
          value={status}
          onChange={(value) => apply(team, value)}
        />
      </fieldset>
      {children}
    </div>
  );
}
