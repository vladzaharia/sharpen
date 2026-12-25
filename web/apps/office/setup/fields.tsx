import {
  BellRing,
  CalendarDays,
  CalendarPlus,
  ClipboardCheck,
  Clock,
  Gauge,
  Globe,
  KeyRound,
  Link2,
  ListChecks,
  type LucideIcon,
  Megaphone,
  Pin,
  RefreshCw,
  Repeat,
  Send,
  TriangleAlert,
  UserCheck,
  Users,
  Wrench,
} from "lucide-react";
import {
  FIND_CHANNEL,
  FIND_ROLE,
  hourName,
  ROLE_SLOT_COPY,
  ROLE_UNSET,
  SLOT_COPY,
  UNKNOWN_CHANNEL,
  UNKNOWN_ROLE,
  WEEKDAY_NAMES,
} from "../../../../src/copy";
import { clock } from "../../../../src/core/game-clock";
import type { RoleSlotId, SlotId } from "../../../../src/core/module-registry";
import { ROLE_REGISTRY } from "../../../../src/core/module-registry";
import { DEFAULT_TIMEZONE } from "../../../../src/zones";
import {
  CHOICES,
  type ControlProps,
  fieldSummary,
  type Renderer,
  ZONES,
} from "../../../settings/fields";
import { problemOf } from "../form-fields";
import { type Ask, type Option, Picks, Stepper } from "./answers";

const ICONS: Record<string, LucideIcon> = {
  timeZone: Globe,
  managerRoleIds: KeyRound,
  announcementsChannelId: Megaphone,
  captainsChannelId: BellRing,
  gamesChannelId: ClipboardCheck,
  alertsChannelId: TriangleAlert,
  fetchScope: RefreshCw,
  operatorRoleId: Wrench,
  organizerRoleId: CalendarPlus,
  bookingRoleId: UserCheck,
  priorityRoleId: Clock,
  announcementChannelId: Send,
  panelChannelId: Pin,
  cyclesPerBlade: Repeat,
  lowRingPercent: Gauge,
  channelId: Megaphone,
  dropInChannelId: Users,
  groups: ListChecks,
  postDay: CalendarDays,
  postHour: Clock,
};
const LETTERS: Record<string, string> = {
  captainRoleId: "C",
  alternateRoleId: "A",
};

export function iconOf(id: string) {
  if (LETTERS[id]) return <b aria-hidden>{LETTERS[id]}</b>;
  const Icon = ICONS[id] ?? Link2;
  return <Icon aria-hidden size={20} />;
}

const asList = (draft: unknown): string[] =>
  Array.isArray(draft) ? draft : draft ? [String(draft)] : [];

/** A field of a step as a question. */
export function askOf(props: ControlProps, renderer: Renderer): Ask {
  const { field, label, draft, env, onChange } = props;
  const base = {
    key: field.id,
    name: label,
    value: fieldSummary(props),
    icon: iconOf(field.id),
    draft,
    commit: onChange,
  };
  const picks = (
    options: Option[],
    value: string,
    change: (value: string) => void,
    search?: string,
  ) => (
    <Picks
      name={label}
      options={options}
      value={[value]}
      onChange={([next = ""]) => change(next)}
      search={search}
    />
  );

  if (field.slot) {
    const channel = field.kind === "channel";
    const slot = channel ? undefined : ROLE_REGISTRY[field.slot as RoleSlotId];
    const items = channel ? env.channels : env.roles;
    const blank = slot ? ROLE_UNSET[slot.unset] : "None";
    const multi = field.kind === "roles";
    const name = (id: string) => {
      const item = items.find((item) => item.id === id);
      return item
        ? (channel ? "#" : "@") + item.name
        : channel
          ? UNKNOWN_CHANNEL
          : UNKNOWN_ROLE;
    };
    const gone = asList(draft).filter(
      (id) => !items.some((item) => item.id === id),
    );
    return {
      ...base,
      muted: !asList(draft).length,
      tells: channel
        ? SLOT_COPY[field.slot as SlotId]?.receives
        : ROLE_SLOT_COPY[field.slot as RoleSlotId]?.grants,
      body: (held, change) => (
        <Picks
          name={label}
          search={
            items.length ? (channel ? FIND_CHANNEL : FIND_ROLE) : undefined
          }
          none={channel ? "No channels available." : "No roles available."}
          limit={multi ? (slot?.many ?? 1) : undefined}
          options={[
            ...(multi ? [] : [{ value: "", label: blank }]),
            ...items.map((item) => ({ value: item.id, label: name(item.id) })),
            ...gone.map((id) => ({ value: id, label: name(id), closed: true })),
          ]}
          value={multi || asList(held).length ? asList(held) : [""]}
          onChange={(next) => change(multi ? next : (next[0] ?? ""))}
        />
      ),
    };
  }
  const text = String(draft ?? "");
  if (field.id === "groups" && props.options) {
    const options = props.options;
    return {
      ...base,
      muted: !asList(draft).length,
      body: (held, change) => (
        <Picks
          name={label}
          limit={options.length}
          options={options}
          value={asList(held)}
          onChange={change}
        />
      ),
    };
  }
  if (field.id === "timeZone") {
    const current = text || DEFAULT_TIMEZONE;
    return {
      ...base,
      muted: !text || text === DEFAULT_TIMEZONE,
      body: (held, change) =>
        picks(
          // The zone in use stands first, not somewhere down the list.
          [...ZONES]
            .sort((a, b) => Number(b.id === current) - Number(a.id === current))
            .map((zone) => {
              const [city = zone.name, ...rest] = zone.name.split(" · ");
              const title = rest.join(" · ");
              return {
                value: zone.id,
                label: title || city,
                under: title ? city : undefined,
                end: clock(Date.now() / 1000, zone.id),
              };
            }),
          String(held || DEFAULT_TIMEZONE),
          change,
          "Find a time zone",
        ),
    };
  }
  if (field.kind === "integer" && field.id !== "postHour") {
    const unit = field.id === "cyclesPerBlade" ? "per blade" : undefined;
    return {
      ...base,
      problem: (held) => problemOf(field, held),
      body: (held, change) => (
        <Stepper
          label={label}
          unit={field.id === "lowRingPercent" ? "%" : unit}
          value={String(held ?? "")}
          min={field.min}
          max={field.max}
          error={problemOf(field, held)}
          onChange={change}
        />
      ),
    };
  }
  const hour = field.id === "postHour";
  if (hour || field.kind === "weekday" || field.kind === "choice") {
    const options: Option[] = hour
      ? Array.from(
          { length: (field.max ?? 23) - (field.min ?? 0) + 1 },
          (_, index) => {
            const at = (field.min ?? 0) + index;
            return { value: String(at), label: hourName(at) };
          },
        )
      : field.kind === "weekday"
        ? (field.days ?? Object.keys(WEEKDAY_NAMES).map(Number)).map((day) => ({
            value: String(day),
            label: WEEKDAY_NAMES[day as keyof typeof WEEKDAY_NAMES] ?? "",
          }))
        : (field.choices ?? []).map((value) => ({
            value,
            label: CHOICES[field.id]?.[value] ?? value,
          }));
    if (field.optional && !hour) options.unshift({ value: "", label: "None" });
    return {
      ...base,
      muted: !text,
      body: (held, change) => picks(options, String(held ?? ""), change),
    };
  }
  return {
    ...base,
    muted: !asList(draft).length,
    body: (held, change) => (
      <renderer.Control {...props} draft={held} onChange={change} />
    ),
  };
}
