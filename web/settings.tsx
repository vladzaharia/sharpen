import { ChevronDown, Power } from "lucide-react";
import { useState } from "react";
import {
  counted,
  MODULE_OFF_EFFECT,
  MODULE_ON_EFFECT,
  TEAMS_UNAVAILABLE_NOTICE,
} from "../src/copy";
import { MODULES, type ModuleId, moduleOn } from "../src/core/module-registry";
import type { Choice, SettingsData } from "./client";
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

/** The module switches, in registry order: Turn on and Turn off, for server administrators (settings design 2.1). */
export function ModuleSwitches({ data }: { data: SettingsData }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf, "settings");
  const [open, setOpen] = useState<ModuleId | null>(null);
  const status = data.teamModule;
  const canSwitch = data.actor.canSwitchModules;
  const { counts } = status;
  const switching = MODULES.find((module) => module.id === open);
  const on = switching ? moduleOn(data, switching.id) : false;
  const change = () => {
    if (!switching) return;
    write.mutate(
      { action: "module-state", module: switching.id, on: !on },
      {
        onSuccess: () => {
          setOpen(null);
          toast(`${switching.name} turned ${on ? "off" : "on"}.`);
        },
      },
    );
  };
  return (
    <>
      <div className="record-list panel-grid-row">
        {status.broken && canSwitch && (
          <Notice tone="error">{TEAMS_UNAVAILABLE_NOTICE}</Notice>
        )}
        {MODULES.map((module) => {
          const moduleIsOn = moduleOn(data, module.id);
          const broken = module.id === "team" && status.broken;
          return (
            <div className="record" key={module.id}>
              <div className="record-label">
                <strong>{module.name}</strong>
              </div>
              <Button
                variant={moduleIsOn ? "secondary" : "primary"}
                aria-label={`Turn ${moduleIsOn ? "off" : "on"} ${module.name}`}
                disabled={
                  !canSwitch || (broken && !moduleIsOn) || write.isPending
                }
                onClick={() => {
                  write.reset();
                  setOpen(module.id);
                }}
              >
                <Power size={17} aria-hidden="true" />
                {moduleIsOn ? "Turn off" : "Turn on"}
              </Button>
            </div>
          );
        })}
      </div>
      {switching && (
        <ConfirmDialog
          title={`Turn ${on ? "off" : "on"} ${switching.name.toLowerCase()}?`}
          tone={on ? "danger" : undefined}
          confirm={on ? "Turn off" : "Turn on"}
          busy={write.isPending}
          error={write.error}
          onClose={() => setOpen(null)}
          onConfirm={change}
        >
          <p>
            {on
              ? MODULE_OFF_EFFECT[switching.id]
              : MODULE_ON_EFFECT[switching.id]}
          </p>
          {!on && switching.id === "team" && counts.posts > 0 && (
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
  sharpening,
  locked,
  error,
}: {
  data: SettingsData;
  /** The Sharpener and Organizer roles show only while Sharpening is on. */
  sharpening: boolean;
  locked: boolean;
  error?: { message: string; field?: string };
}) {
  const [roles, setRoles] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      [...ROLES, ...RANKS].map(([key]) => [key, data.settings[key]]),
    ),
  );
  const [managers, setManagers] = useState(data.settings.managerRoleIds);
  // Captain and Alternate rank team members: they show only while Team management is on, and keep their values.
  const team = moduleOn(data, "team");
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
        {(sharpening ? ROLES : []).map(([key, label, empty]) => (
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
        {RANKS.map(([key, label]) =>
          team ? (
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
          ) : (
            <input
              key={key}
              type="hidden"
              name={key}
              value={roles[key] ?? ""}
            />
          ),
        )}
      </div>
    </Panel>
  );
}
