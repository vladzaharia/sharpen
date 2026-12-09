import { ChevronDown, Power } from "lucide-react";
import { useState } from "react";
import { counted, MODULE_NAMES, TEAMS_UNAVAILABLE_NOTICE } from "../src/copy";
import { moduleOn } from "../src/core/module-registry";
import type { Choice, Dashboard } from "./client";
import {
  Button,
  ConfirmDialog,
  Modal,
  Notice,
  Panel,
  SelectField,
  toast,
} from "./ui";
import { useWrite } from "./use-write";
import { useWorkspace } from "./workspace";

/** The Teams switch: Turn on and Turn off, for managers (settings design 2.1). */
export function TeamsModule({ data }: { data: Dashboard }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf);
  const [open, setOpen] = useState(false);
  const status = data.teamModule;
  const on = moduleOn(data, "team");
  const canSwitch = data.actor.canSwitchModules;
  const locked = !canSwitch || (status.broken && !on) || write.isPending;
  const { counts } = status;
  const change = () =>
    write.mutate(
      { action: "module-state", module: "team", on: !on },
      {
        onSuccess: () => {
          setOpen(false);
          toast(`${MODULE_NAMES.team} turned ${on ? "off" : "on"}.`);
        },
      },
    );
  return (
    <>
      <div className="record-list panel-grid-row">
        {status.broken && canSwitch && (
          <Notice tone="error">{TEAMS_UNAVAILABLE_NOTICE}</Notice>
        )}
        <div className="record">
          <div className="record-label">
            <strong>{MODULE_NAMES.team}</strong>
          </div>
          <Button
            variant={on ? "secondary" : "primary"}
            disabled={locked}
            onClick={() => {
              write.reset();
              setOpen(true);
            }}
          >
            <Power size={17} aria-hidden="true" />
            {on ? "Turn off" : "Turn on"}
          </Button>
        </div>
      </div>
      {open && (
        <ConfirmDialog
          title={`Turn ${on ? "off" : "on"} ${MODULE_NAMES.team.toLowerCase()}?`}
          tone={on ? "danger" : undefined}
          confirm={on ? "Turn off" : "Turn on"}
          busy={write.isPending}
          error={write.error}
          onClose={() => setOpen(false)}
          onConfirm={change}
        >
          {on ? (
            <p>Cards, reminders and alerts stop. Posted messages stay.</p>
          ) : (
            <>
              <p>Cards, reminders and alerts start again.</p>
              {counts.posts > 0 && (
                <>
                  <p>
                    {counted(counts.posts, "post")} in{" "}
                    {counted(counts.channels, "channel")}
                  </p>
                  {counts.now > 0 && (
                    <p>
                      {counts.now === 1
                        ? "1 post goes out now"
                        : `${counts.now} posts go out now`}
                    </p>
                  )}
                </>
              )}
            </>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

const MAX_MANAGERS = 5;
const ROLES = [
  ["operatorRoleId", "Sharpener role", "Server managers"],
  ["organizerRoleId", "Organizer role", "Every member"],
] as const;
const RANKS = [
  ["captainRoleId", "Captain role"],
  ["alternateRoleId", "Alternate role"],
] as const;

function RoleSelect({
  name,
  label,
  empty,
  roles,
  value,
  onChange,
  disabled,
  error,
}: {
  name: string;
  label: string;
  empty: string;
  roles: Choice[];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  error?: string;
}) {
  return (
    <div className="stack">
      <SelectField
        label={label}
        name={name}
        value={value}
        onValueChange={onChange}
        options={roles.map(({ id, name }) => ({ value: id, label: name }))}
        empty={empty}
        disabled={disabled}
      />
      {error && <p className="field-error">{error}</p>}
    </div>
  );
}

function ManagerRoles({
  roles,
  value,
  onChange,
  disabled,
  error,
}: {
  roles: Choice[];
  value: string[];
  onChange: (value: string[]) => void;
  disabled: boolean;
  error?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const names = value.map((id) => roles.find((r) => r.id === id)?.name ?? id);
  return (
    <div className="field">
      <span className="field-label" id="manager-roles-label">
        Manager roles
      </span>
      <button
        type="button"
        className="select-trigger"
        aria-labelledby="manager-roles-label"
        disabled={disabled}
        onClick={() => {
          setDraft(value);
          setOpen(true);
        }}
      >
        <span>
          {names.length
            ? `${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ""}`
            : "None"}
        </span>
        <ChevronDown size={16} aria-hidden />
      </button>
      {error && <p className="field-error">{error}</p>}
      {value.map((id) => (
        <input key={id} type="hidden" name="managerRoleIds" value={id} />
      ))}
      {open && (
        <Modal
          title="Manager roles"
          onClose={() => setOpen(false)}
          footer={
            <>
              <Button onClick={() => setOpen(false)}>Cancel</Button>
              <Button
                variant="primary"
                onClick={() => {
                  onChange(draft);
                  setOpen(false);
                }}
              >
                Done
              </Button>
            </>
          }
        >
          <div className="stack">
            {roles.map(({ id, name }) => (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={draft.includes(id)}
                  disabled={!draft.includes(id) && draft.length >= MAX_MANAGERS}
                  onChange={(event) =>
                    setDraft(
                      event.target.checked
                        ? [...draft, id]
                        : draft.filter((item) => item !== id),
                    )
                  }
                />
                {name}
              </label>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

export function AccessPanel({
  data,
  locked,
  error,
}: {
  data: Dashboard;
  locked: boolean;
  error?: { message: string; field?: string };
}) {
  const [roles, setRoles] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      [...ROLES, ...RANKS].map(([key]) => [key, data.settings[key]]),
    ),
  );
  const [managers, setManagers] = useState(data.settings.managerRoleIds);
  const same =
    roles.captainRoleId && roles.captainRoleId === roles.alternateRoleId;
  const sameMessage = "Captain and Alternate need different roles.";
  const refusal = (key: string) =>
    key === "alternateRoleId" && same
      ? sameMessage
      : error?.field === key
        ? error.message
        : undefined;
  const pick = (key: string) => (value: string) =>
    setRoles((current) => ({ ...current, [key]: value }));
  return (
    <Panel title="Access">
      <div className="form-grid form-grid--roles">
        {ROLES.map(([key, label, empty]) => (
          <RoleSelect
            key={key}
            name={key}
            label={label}
            empty={empty}
            roles={data.roles}
            value={roles[key] ?? ""}
            onChange={pick(key)}
            disabled={locked}
            error={refusal(key)}
          />
        ))}
        <ManagerRoles
          roles={data.roles}
          value={managers}
          onChange={setManagers}
          disabled={locked}
          error={refusal("managerRoleIds")}
        />
        {RANKS.map(([key, label]) => (
          <RoleSelect
            key={key}
            name={key}
            label={label}
            empty="None"
            roles={data.roles}
            value={roles[key] ?? ""}
            onChange={pick(key)}
            disabled={locked}
            error={refusal(key)}
          />
        ))}
      </div>
    </Panel>
  );
}
