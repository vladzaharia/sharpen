import { PartyPopper } from "lucide-react";
import { type ReactElement, useContext, useState } from "react";
import {
  Button,
  Checkbox,
  Chips,
  Crest,
  Empty,
  Field,
  Group,
} from "../../../packages/ui/src";
import { Slab, type SlabOption } from "../../../packages/ui/src/slab";
import { CALENDAR_ICE_NAMES } from "../../../src/copy";
import { rinkGuideFor, scheduleRinkGuide } from "../../../src/core/rink-guides";
import { useRinkBrowser } from "../../rinks/browse";
import { Task } from "../../shell/side";
import { menu } from "../device/phone";
import { calendarDay, calendarWindow } from "./dates";
import type { IceFinder, IceRole } from "./ice-finder";
import { addsIce, kindFilters, pickedKinds, type What } from "./kinds";
import type { CalendarFilters, CalendarMode, CalendarRange } from "./model";
import {
  type Choices,
  calendarRows,
  categoriesFor,
  cleared,
  isIce,
  listedRegions,
  listedRinks,
  visibleRinks,
} from "./selection";
import { Cone, GoalNet, Puck, Stick, Stone } from "./signs";
import { Staff, StaffSwitch } from "./staff-switch";
import { countWords } from "./words";

export { filterCount } from "./kinds";

const WHAT: Record<What, { label: string; sign: ReactElement }> = {
  game: { label: "Games", sign: <Puck size={20} /> },
  practice: { label: "Practices", sign: <Cone size={20} /> },
  "drop-in": {
    label: CALENDAR_ICE_NAMES["drop-in"],
    sign: <GoalNet size={20} />,
  },
  "stick-puck": {
    label: CALENDAR_ICE_NAMES["stick-puck"],
    sign: <Stick size={20} />,
  },
  sharpening: { label: "Sharpening", sign: <Stone size={20} /> },
  event: { label: "Team events", sign: <PartyPopper size={20} aria-hidden /> },
};

const ROLES: SlabOption<IceRole>[] = [
  { value: "all", label: "Either" },
  { value: "skater", label: "Skater" },
  { value: "goalie", label: "Goalie" },
];

const MODES: Record<CalendarMode, string> = {
  all: "All events",
  mine: "My plans",
  asks: "No reply",
};

/** What is set, in words: the list first, then what narrows it. */
export function filterWords(
  filters: CalendarFilters,
  { ice, teams }: Choices,
  teamId?: string,
  name = MODES[filters.mode],
) {
  return [
    name,
    ...pickedKinds(filters).map((what) => WHAT[what].label),
    ...teams
      .filter((team) => (teamId ? false : filters.teams.includes(team.id)))
      .map((team) => team.name),
    ...ice.regions
      .filter((area) => area.id === filters.region)
      .map((area) => area.name),
    ...ice.arenas
      .filter((arena) => filters.rinks.includes(arena.rinkId))
      .map((arena) => arena.name),
  ].join(", ");
}

type Props = {
  filters: CalendarFilters;
  choices: Choices;
  range: CalendarRange;
  timeZone: string;
  now: number;
  apply(filters: CalendarFilters, teamId?: string): void;
  close(): void;
  /** Find ice has its own count, and asks as what a person skates. */
  finder?: Pick<IceFinder, "role" | "setRole" | "count">;
};

/** What the calendar shows. Nothing changes under it until Show. */
export function CalendarFilter({
  filters: held,
  choices,
  range,
  timeZone,
  now,
  apply,
  close,
  finder,
}: Props) {
  const [filters, update] = useState(held);
  const [teamId, setTeamId] = useState(choices.teamId);
  const [query, setQuery] = useState("");
  const { ice, teams } = choices;
  const staff = useContext(Staff);
  const possible = categoriesFor(choices).flatMap((type): What[] =>
    type === "team" ? ["game", "practice", "event"] : [type],
  );
  const { visible } = calendarRows(
    { ...choices, teamId },
    range,
    filters,
    timeZone,
    now,
  );
  const [role, setRole] = useState(finder?.role ?? "all");
  const count = finder ? finder.count(filters, role) : visible.length;
  // None picked is all of them, and then all are lit.
  const picked = pickedKinds(filters);
  function pick(next: What[]) {
    const { types, include } = kindFilters(next);
    const added = addsIce(picked.length ? picked : possible, next);
    const kinds = types.filter(isIce);
    const rinks = listedRinks(ice, kinds);
    const regions = listedRegions(ice, kinds);
    update({
      ...filters,
      mode: added && filters.mode === "mine" ? "all" : filters.mode,
      types,
      include,
      rinks: filters.rinks.filter((id) => rinks.some((r) => r.rinkId === id)),
      region: regions.find((area) => area.id === filters.region)?.id,
      ...(types.length && !kinds.length && { rinks: [], region: undefined }),
    });
  }
  return (
    <Task
      title="Filter"
      paint="snow"
      onClose={close}
      footer={
        <>
          <Button
            onClick={() => {
              update(cleared(filters.mode));
              setTeamId(choices.teamId);
              setRole("all");
            }}
          >
            Clear
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              close();
              finder?.setRole(role);
              // Whose plans the calendar shows is no question of Find ice.
              apply(finder ? { ...filters, mode: held.mode } : filters, teamId);
            }}
          >
            {count ? `Show ${count}` : "Nothing to show"}
          </Button>
        </>
      }
    >
      <div className="calendar-schedule__filter">
        {!finder &&
          (staff ? (
            <StaffSwitch
              inFilter={{ ice: ice.types.length > 0 }}
              filters={filters}
              apply={update}
            />
          ) : (
            <ModeSlab
              value={filters.mode}
              all={ice.types.length > 0}
              onChange={(mode) => update({ ...filters, mode })}
            />
          ))}
        {possible.length > 0 && (
          <Group name="What">
            <Chips
              label="What"
              options={possible.map((what) => ({
                value: what,
                label: WHAT[what].label,
                sign: WHAT[what].sign,
              }))}
              value={picked.length ? picked : possible}
              onChange={(next) =>
                pick(next.length === possible.length ? [] : next)
              }
            />
          </Group>
        )}
        {finder &&
          possible.includes("drop-in") &&
          (!picked.length || picked.includes("drop-in")) && (
            <Slab
              label={`${WHAT["drop-in"].label} as`}
              options={ROLES}
              value={role}
              onChange={setRole}
            />
          )}
        {teams.length > 1 && (
          <Group name="Teams">
            <fieldset
              className="calendar-schedule__filter-list"
              aria-label="Teams"
            >
              {teams.map((team) => (
                <Checkbox
                  key={team.id}
                  label={
                    <>
                      <Crest team={team} size={32} decorative />
                      {team.name}
                    </>
                  }
                  checked={
                    teamId
                      ? team.id === teamId
                      : filters.teams.includes(team.id)
                  }
                  onCheckedChange={() =>
                    teamId
                      ? setTeamId(team.id)
                      : update({
                          ...filters,
                          teams: toggle(filters.teams, team.id),
                        })
                  }
                />
              ))}
            </fieldset>
          </Group>
        )}
        {ice.types.length > 0 && ice.arenas.length > 0 && (
          <Rinks
            {...{
              filters,
              choices,
              range,
              timeZone,
              update,
              query,
              setQuery,
            }}
          />
        )}
      </div>
    </Task>
  );
}

export function ModeSlab({
  value,
  all,
  onChange,
}: {
  value: CalendarMode;
  all: boolean;
  onChange(mode: CalendarMode): void;
}) {
  const options: SlabOption<CalendarMode>[] = [
    { value: "mine", label: "My plans" },
    ...(all ? [{ value: "all" as const, label: "All events" }] : []),
    { value: "asks", label: "No reply" },
  ];
  return (
    <Slab label="Whose" options={options} value={value} onChange={onChange} />
  );
}

const toggle = <T,>(values: T[], value: T) =>
  values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value];

function Rinks({
  filters,
  choices: { ice },
  range,
  timeZone,
  update,
  query,
  setQuery,
}: Pick<Props, "filters" | "choices" | "range" | "timeZone"> & {
  update(next: CalendarFilters): void;
  query: string;
  setQuery(next: string): void;
}) {
  const { rinks, region, types } = filters;
  const browser = useRinkBrowser();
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
      (kinds.length && !types.includes(item.kind))
    )
      continue;
    const day = calendarDay(item.startsAt, timeZone);
    if (day >= period.from && day <= period.to)
      totals.set(item.rinkId, (totals.get(item.rinkId) ?? 0) + 1);
  }
  function change(next: string[], area?: string) {
    const includeIce = types.length > 0 && !kinds.length;
    update({
      ...filters,
      rinks: next,
      region: area,
      mode: "all",
      types: includeIce ? [...types, ...ice.types] : types,
    });
  }
  return (
    <Group name="Rinks">
      <fieldset className="calendar-schedule__filter-list" aria-label="Rinks">
        <div className="calendar-schedule__filter-search">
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
        </div>
        {list.map((arena) => {
          const count = totals.get(arena.rinkId);
          return (
            <Checkbox
              key={arena.rinkId}
              label={
                <>
                  <span>{arena.name}</span>
                  {!unavailable && (
                    <small>
                      {count ? countWords(count, "session") : "No sessions"}
                    </small>
                  )}
                </>
              }
              checked={rinks.includes(arena.rinkId)}
              onCheckedChange={() =>
                change(toggle(rinks, arena.rinkId), region)
              }
            />
          );
        })}
        {!list.length && <Empty>No rink by that name.</Empty>}
        {guides && (
          <Button onClick={() => browser.show()}>Seattle rink guides</Button>
        )}
      </fieldset>
    </Group>
  );
}
