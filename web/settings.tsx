import { ChevronDown, Power } from "lucide-react";
import { useState } from "react";
import { counted, TEAMS_UNAVAILABLE_NOTICE } from "../src/copy";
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

/** The Teams switch: Set up, Turn on teams and Turn off, for administrators (design 7.1, 11.2). */
export function TeamsModule({ data }: { data: Dashboard }) {
  const { guild } = useWorkspace();
  const write = useWrite(guild, data.csrf);
  const [confirming, setConfirming] = useState<"on" | "off">();
  const status = data.teamModule;
  const locked = !data.actor.admin || status.broken || write.isPending;
  const change = (state: "setup" | "on" | "off") =>
    write.mutate(
      { action: "module-state", state },
      {
        onSuccess: () => {
          setConfirming(undefined);
          toast(
            state === "off"
              ? "Teams turned off."
              : state === "on"
                ? "Teams turned on."
                : "Teams set up.",
          );
        },
        onError: (error) => {
          if (state === "setup") toast(error.message, "error");
        },
      },
    );
  return (
    <>
      <div className="record-list panel-grid-row">
        {status.broken && data.actor.admin && (
          <Notice tone="error">{TEAMS_UNAVAILABLE_NOTICE}</Notice>
        )}
        <div className="record">
          <div className="record-label">
            <strong>Teams</strong>
          </div>
          {status.state === "off" ? (
            <Button disabled={locked} onClick={() => change("setup")}>
              Set up
            </Button>
          ) : (
            <>
              {status.state === "setup" && (
                <Button
                  variant="primary"
                  disabled={locked || status.withRole === 0}
                  onClick={() => {
                    write.reset();
                    setConfirming("on");
                  }}
                >
                  Turn on teams
                </Button>
              )}
              <Button
                variant="danger"
                disabled={locked}
                onClick={() => {
                  write.reset();
                  setConfirming("off");
                }}
              >
                <Power size={17} aria-hidden="true" />
                Turn off
              </Button>
            </>
          )}
        </div>
      </div>
      {confirming === "on" && (
        <ConfirmDialog
          title="Turn on teams?"
          confirm="Turn on teams"
          busy={write.isPending}
          error={write.error}
          onClose={() => setConfirming(undefined)}
          onConfirm={() => change("on")}
        >
          <p>{counted(status.withRole, "team")}</p>
          {status.noChannel.map((name) => (
            <p key={name}>{name}: no channel</p>
          ))}
        </ConfirmDialog>
      )}
      {confirming === "off" && (
        <ConfirmDialog
          title="Turn off teams?"
          tone="danger"
          confirm="Turn off"
          busy={write.isPending}
          error={write.error}
          onClose={() => setConfirming(undefined)}
          onConfirm={() => change("off")}
        >
          <p>Scheduled posts stop. Posted messages stay.</p>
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
