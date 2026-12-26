import { ChevronRight, Radius, Shield, Snowflake } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import {
  CHANNEL_FOLLOWS,
  FIND_CHANNEL,
  FIND_ROLE,
  FORUM_KIND,
  FORUM_POSTS,
  MODULE_NAMES,
  ROLE_SLOT_COPY,
  ROLE_UNSET,
  SLOT_COPY,
  UNKNOWN_CHANNEL,
  UNKNOWN_ROLE,
} from "../../src/copy";
import {
  type ModuleId,
  ROLE_REGISTRY,
  type RoleSlotId,
  type SlotId,
} from "../../src/core/module-registry";
import { ServerPick } from "../shell/pick-server";
import { Task } from "../shell/side";
import { Button, Empty, Field, Switch } from "../ui";
import type { ControlProps } from "./fields";

const symbols = { team: Shield, sharpening: Radius, "stick-puck": Snowflake };

/** The whole row toggles the control. The caller owns the committed value. */
export function ModuleToggle({
  id,
  on,
  disabled,
  pending,
  onChange,
}: {
  id: ModuleId;
  on: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
  pending?: boolean;
}) {
  const Icon = symbols[id];
  return (
    <div className="module-toggle">
      <Switch
        name={id}
        label={
          <>
            <Icon size={22} aria-hidden />
            <strong>{MODULE_NAMES[id]}</strong>
          </>
        }
        checked={on}
        disabled={disabled}
        pending={pending}
        onCheckedChange={onChange}
      />
    </div>
  );
}

export function ValueRow({
  label,
  value,
  disabled,
  onClick,
  error,
}: {
  label: string;
  value: ReactNode;
  disabled: boolean;
  onClick: () => void;
  error?: string | null;
}) {
  const id = useId();
  return (
    <button
      type="button"
      className="setting-value"
      aria-haspopup="dialog"
      aria-labelledby={id}
      aria-describedby={`${id}-value`}
      onClick={onClick}
      disabled={disabled}
    >
      <strong id={id}>{label}</strong>
      <span id={`${id}-value`}>
        {value}
        {error && <span className="field-error">{error}</span>}
      </span>
      {!disabled && <ChevronRight size={16} aria-hidden />}
    </button>
  );
}

type PickerProps = Pick<ControlProps, "field" | "draft" | "label" | "env">;
const chosen = (draft: unknown): string[] =>
  Array.isArray(draft)
    ? draft
    : typeof draft === "string" && draft
      ? [draft]
      : [];
function choices({ field, env }: PickerProps) {
  const channel = field.kind === "channel";
  const slot = channel ? undefined : ROLE_REGISTRY[field.slot as RoleSlotId];
  // Game posts may also go to a forum, which is named with its kind.
  const forums = field.slot === "team.games" ? (env.forums ?? []) : [];
  const items = channel ? [...env.channels, ...forums] : env.roles;
  const isForum = (id: string) => forums.some((item) => item.id === id);
  const blank = slot
    ? ROLE_UNSET[slot.unset]
    : (channel && CHANNEL_FOLLOWS[field.id]) || "None";
  const name = (id: string) => {
    const item = items.find((item) => item.id === id);
    return item
      ? (channel ? "#" : "@") +
          item.name +
          (isForum(id) ? ` · ${FORUM_KIND}` : "")
      : channel
        ? UNKNOWN_CHANNEL
        : UNKNOWN_ROLE;
  };
  return { channel, slot, items, blank, name, isForum };
}

export function discordValue(props: PickerProps) {
  const { name, blank } = choices(props);
  return chosen(props.draft).map(name).join(", ") || blank;
}

/** A temporary selection, including any saved option that Discord no longer lists.
 * Esc and Cancel discard it. Only Done hands a changed selection to the page. */
export function DiscordPicker(
  props: PickerProps & {
    close: () => void;
    commit: (draft: unknown) => void;
    action?: string;
    busy?: boolean;
    error?: ReactNode;
  },
) {
  const {
    label,
    field,
    draft,
    close,
    commit,
    action = "Done",
    busy = false,
    error,
  } = props;
  const { channel, slot, items, blank, name, isForum } = choices(props);
  const multi = field.kind === "roles";
  const limit = slot?.many ?? 1;
  const opened = chosen(draft);
  const tip = channel
    ? opened.some(isForum)
      ? FORUM_POSTS
      : SLOT_COPY[field.slot as SlotId]?.receives
    : ROLE_SLOT_COPY[field.slot as RoleSlotId]?.grants;
  const gone = opened.filter((key) => !items.some((item) => item.id === key));
  return (
    <ServerPick
      what={channel ? "channel" : "role"}
      title={label}
      tip={tip}
      none={blank}
      rows={[...items.map((item) => item.id), ...gone].map((id) => ({
        id,
        name: name(id),
        closed: gone.includes(id),
      }))}
      opened={opened}
      multi={multi}
      limit={limit}
      action={action}
      busy={busy}
      error={error}
      // One that was gone when this opened may stay; no other may be added.
      blocked={(value) =>
        value.some(
          (key) =>
            !items.some((item) => item.id === key) && !opened.includes(key),
        )
      }
      onClose={close}
      onDone={(value) => commit(multi ? value : (value[0] ?? ""))}
    />
  );
}

export function DiscordSetting(props: ControlProps) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <ValueRow
        label={props.label}
        value={discordValue(props)}
        error={props.error}
        disabled={props.disabled}
        onClick={() => setOpen(true)}
      />
      {open && !props.disabled && (
        <DiscordPicker
          {...props}
          close={close}
          error={undefined}
          commit={(value) => {
            props.onChange(value);
            close();
          }}
        />
      )}
    </>
  );
}
