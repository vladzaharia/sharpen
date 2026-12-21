import { ArrowLeft, ChevronRight, SlidersHorizontal } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { ActionLink } from "../../../packages/ui/src";
import { CALENDAR_ICE_NAMES } from "../../../src/copy";
import {
  publicRinkPath,
  rinkGuideFor,
  scheduleRinkGuide,
} from "../../../src/core/rink-guides";
import { publicUrl } from "../../../src/hosts";
import { Button, Empty, Field, IconButton, Sheet } from "../../ui";
import { calendarDay, calendarWindow } from "./dates";
import { periodLabel } from "./days";
import type {
  CalendarFilters,
  CalendarRange,
  Category,
  TeamKind,
} from "./model";
import {
  type Choices,
  categoriesFor,
  cleared,
  isIce,
  listedRegions,
  listedRinks,
  visibleRinks,
} from "./selection";

const categoryNames: Record<Category, string> = {
  team: "Team events",
  ...CALENDAR_ICE_NAMES,
  sharpening: "Sharpening",
};

const kindNames: Record<TeamKind, string> = {
  game: "Games",
  practice: "Practices",
  event: "Gatherings",
};

const sections = { types: "Event type", rinks: "Rink", teams: "Team" };
type Group = keyof typeof sections;

type Props = {
  filters: CalendarFilters;
  choices: Choices;
  range: CalendarRange;
  timeZone: string;
  apply: (filters: CalendarFilters, teamId?: string) => void;
};

function summary(filters: CalendarFilters, choices: Choices) {
  const { types, include, rinks, teams, region } = filters;
  const labels = types.map((type) =>
    type === "team" && include ? kindNames[include] : categoryNames[type],
  );
  const arenas = choices.ice.arenas.filter((arena) =>
    rinks.includes(arena.rinkId),
  );
  const selected = choices.teams.filter((team) => teams.includes(team.id));
  const rink =
    arenas.length > 1
      ? `${arenas.length} rinks`
      : (arenas[0]?.name ??
        choices.ice.regions.find((area) => area.id === region)?.name);
  const team =
    selected.length > 1 ? `${selected.length} teams` : selected[0]?.name;
  return {
    types: labels.join(" · ") || "All types",
    rinks: rink ?? "All rinks",
    teams:
      team ??
      choices.teams.find((team) => team.id === choices.teamId)?.name ??
      "All teams",
    active: [...labels, rink, team].filter(Boolean),
  };
}

function toggle<T>(values: T[], value: T) {
  return values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value];
}

function Option({
  name,
  checked,
  radio,
  change,
  children,
}: {
  name: string;
  checked: boolean;
  radio?: boolean;
  change: () => void;
  children: ReactNode;
}) {
  return (
    <label className="calendar-option">
      <input
        name={name}
        type={radio ? "radio" : "checkbox"}
        checked={checked}
        onChange={change}
      />
      <span>{children}</span>
    </label>
  );
}

type Edit = Props & { update: (next: CalendarFilters) => void };

function Events({ filters, choices, update }: Edit) {
  const { types, include } = filters;
  const changeType = (type: Category) => {
    const next = toggle(types, type);
    const kinds = next.filter(isIce);
    const rinks = listedRinks(choices.ice, kinds);
    const regions = listedRegions(choices.ice, kinds);
    update({
      ...filters,
      mode: isIce(type) && next.includes(type) ? "all" : filters.mode,
      types: next,
      include: next.includes("team") ? include : undefined,
      rinks: filters.rinks.filter((id) => rinks.some((r) => r.rinkId === id)),
      region: regions.find((area) => area.id === filters.region)?.id,
      ...(next.length && !kinds.length && { rinks: [], region: undefined }),
    });
  };
  return (
    <>
      <fieldset className="calendar-options">
        <legend className="sr-only">Event type</legend>
        {categoriesFor(choices).map((type) => (
          <Option
            key={type}
            name="types"
            checked={types.includes(type)}
            change={() => changeType(type)}
          >
            {categoryNames[type]}
          </Option>
        ))}
      </fieldset>
      {types.includes("team") && (
        <Field label="Include">
          <select
            value={include ?? ""}
            onChange={(event) =>
              update({
                ...filters,
                include: (event.target.value || undefined) as
                  | TeamKind
                  | undefined,
              })
            }
          >
            <option value="">All team events</option>
            {Object.entries(kindNames).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </Field>
      )}
    </>
  );
}

function Rinks({ filters, choices, range, timeZone, update }: Edit) {
  const { ice } = choices;
  const { rinks, region, types } = filters;
  const [query, setQuery] = useState("");
  const kinds = types.filter(isIce);
  const regions = listedRegions(ice, kinds);
  const list = visibleRinks(ice, region, query, kinds);
  // Keep the directory reachable when a venue has games but no public ice.
  const guides = visibleRinks(ice, region, "", kinds).some(
    (arena) => scheduleRinkGuide(arena.rinkId) || rinkGuideFor(arena.name),
  );
  const period = calendarWindow(range);
  const unavailable =
    typeof ice.unavailable === "function"
      ? ice.unavailable({
          ...period,
          mode: "all",
          types: kinds.length ? kinds : ice.types,
          rinks: [],
          region,
        })
      : ice.unavailable;
  const totals = new Map<string, number>();
  for (const item of ice.items) {
    if (
      !item.rinkId ||
      !isIce(item.kind) ||
      (types.some(isIce) && !types.includes(item.kind))
    )
      continue;
    const day = calendarDay(item.startsAt, timeZone);
    if (day >= period.from && day <= period.to)
      totals.set(item.rinkId, (totals.get(item.rinkId) ?? 0) + 1);
  }
  function change(next: string[], area?: string) {
    const includeIce = types.length > 0 && !types.some(isIce);
    update({
      ...filters,
      rinks: next,
      region: area,
      mode: "all",
      types: includeIce ? [...types, ...ice.types] : types,
    });
  }
  return (
    <>
      <Field label="Search rinks">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </Field>
      {regions.length > 0 && (
        <Field label="Region">
          <select
            value={region ?? ""}
            onChange={(event) => {
              const area = event.target.value || undefined;
              const allowed = visibleRinks(ice, area, "", kinds);
              change(
                rinks.filter((id) =>
                  allowed.some((rink) => rink.rinkId === id),
                ),
                area,
              );
            }}
          >
            <option value="">All regions</option>
            {regions.map((area) => (
              <option key={area.id} value={area.id}>
                {area.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <fieldset className="calendar-options">
        <legend aria-live="polite" aria-atomic="true">
          {periodLabel(range)} · {list.length}{" "}
          {list.length === 1 ? "rink" : "rinks"}
        </legend>
        {list.map((arena) => {
          const count = totals.get(arena.rinkId);
          return (
            <Option
              key={arena.rinkId}
              name="rink"
              checked={rinks.includes(arena.rinkId)}
              change={() => change(toggle(rinks, arena.rinkId), region)}
            >
              {arena.name}
              {!unavailable && (
                <small>
                  {count
                    ? `${count} ${count === 1 ? "session" : "sessions"}`
                    : "No sessions"}
                </small>
              )}
            </Option>
          );
        })}
        {!list.length && <Empty>No matching rinks.</Empty>}
      </fieldset>
      {guides && (
        <ActionLink
          href={publicUrl(publicRinkPath(), location.origin)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Seattle rink guides
        </ActionLink>
      )}
    </>
  );
}

function FilterSheet(props: Props & { close: () => void }) {
  const { choices, close, apply } = props;
  const [group, setGroup] = useState<Group>();
  const [teamId, setTeamId] = useState(choices.teamId);
  const [filters, update] = useState(props.filters);
  const labels = summary(filters, { ...choices, teamId });
  const editing = { ...props, filters, update };
  const content = useRef<HTMLDivElement>(null);
  const previous = useRef<Group | undefined>(undefined);
  useLayoutEffect(() => {
    const body = content.current;
    if (!body || (!previous.current && !group)) return;
    body.closest(".sheet")?.scrollTo({ top: 0 });
    const target =
      group === "rinks"
        ? body
            .closest(".sheet")
            ?.querySelector<HTMLElement>(".sheet-back-title button")
        : group
          ? body.querySelector<HTMLElement>("input, select")
          : body.querySelector<HTMLElement>(
              `[data-group="${previous.current}"]`,
            );
    target?.focus({ preventScroll: true });
    previous.current = group;
  }, [group]);

  function clear() {
    if (group === "types")
      update({ ...filters, types: [], include: undefined });
    else if (group === "rinks")
      update({ ...filters, rinks: [], region: undefined });
    else if (group === "teams") {
      update({ ...filters, teams: [] });
      setTeamId(choices.teamId);
    } else {
      update(cleared(filters.mode));
      setTeamId(choices.teamId);
    }
  }
  function confirm() {
    if (group) setGroup(undefined);
    else {
      close();
      apply(filters, teamId);
    }
  }
  return (
    <Sheet
      title={group ? sections[group] : "Filter"}
      className="calendar-sheet"
      titleContent={
        group && (
          <div className="sheet-back-title">
            <IconButton
              label="Back to Filter"
              variant="quiet"
              onClick={() => setGroup(undefined)}
            >
              <ArrowLeft size={18} aria-hidden />
            </IconButton>
            <span className="display" aria-hidden>
              {sections[group]}
            </span>
          </div>
        )
      }
      onClose={close}
      footer={
        <>
          <Button variant="quiet" onClick={clear}>
            {group === "rinks"
              ? "Clear rinks"
              : group
                ? "Clear"
                : "Clear filters"}
          </Button>
          <Button variant="primary" onClick={confirm}>
            {group ? "Done" : "Apply"}
          </Button>
        </>
      }
    >
      <div className="stack" ref={content}>
        {!group && (
          <div className="calendar-groups">
            {(Object.keys(sections) as Group[]).map((id) => {
              if (
                id === "rinks" &&
                (!choices.ice.types.length || !choices.ice.arenas.length)
              )
                return null;
              if (id === "teams" && choices.teams.length < 2) return null;
              return (
                <button
                  type="button"
                  key={id}
                  data-group={id}
                  onClick={() => setGroup(id)}
                >
                  {sections[id]} <span>{labels[id]}</span>{" "}
                  <ChevronRight size={16} aria-hidden />
                </button>
              );
            })}
          </div>
        )}
        {group === "types" && <Events {...editing} />}
        {group === "rinks" && <Rinks {...editing} />}
        {group === "teams" && (
          <fieldset className="calendar-options">
            <legend className="sr-only">Team</legend>
            {choices.teams.map((team) => (
              <Option
                key={team.id}
                name="team"
                radio={!!teamId}
                checked={
                  teamId ? team.id === teamId : filters.teams.includes(team.id)
                }
                change={() =>
                  teamId
                    ? setTeamId(team.id)
                    : update({
                        ...filters,
                        teams: toggle(filters.teams, team.id),
                      })
                }
              >
                {team.name}
              </Option>
            ))}
          </fieldset>
        )}
      </div>
    </Sheet>
  );
}

export function CalendarFilter(
  props: Props & { publicIceGuide?: "picker" | "filtered" },
) {
  const [open, setOpen] = useState(false);
  const { filters, apply, choices } = props;
  const { active } = summary(filters, choices);
  const count = active.length;
  return (
    <>
      <Button
        className="calendar-filter"
        data-tour={
          props.publicIceGuide === "picker"
            ? "player-ice-filter"
            : props.publicIceGuide === "filtered"
              ? "player-ice-filtered"
              : undefined
        }
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <SlidersHorizontal size={17} aria-hidden /> Filter
        {count > 0 && <span>{count}</span>}
      </Button>
      {count > 0 && (
        <div className="calendar-active">
          <span>{active.join(" · ")}</span>
          <Button variant="quiet" onClick={() => apply(cleared(filters.mode))}>
            Clear
          </Button>
        </div>
      )}
      {open && <FilterSheet {...props} close={() => setOpen(false)} />}
    </>
  );
}
