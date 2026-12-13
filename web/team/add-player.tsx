import { useEffect, useRef, useState } from "react";
import {
  ADD_ANYWAY,
  PLAYER_ADD,
  PLAYER_JERSEY_LABEL,
  PLAYER_KIND_LABEL,
  PLAYER_KIND_NAMES,
  PLAYER_NAME_LABEL,
  PLAYER_NAME_MAX,
} from "../../src/copy";
import { ApiError } from "../client";
import { useRosterDenial } from "../office-roster";
import { Button, Field, Form, Modal, Notice, SelectField, toast } from "../ui";
import { useWrite } from "../use-write";

const KINDS = Object.entries(PLAYER_KIND_NAMES).map(([value, label]) => ({
  value,
  label,
}));

/** Add player: someone with no Discord account or league record yet; the team's Captain or a manager adds them by hand. */
export function AddPlayer({
  guild,
  csrf,
  teams,
  selectedTeam,
  onClose,
}: {
  guild: string;
  csrf: string;
  teams: { id: string; name: string }[];
  selectedTeam?: string;
  onClose: () => void;
}) {
  const denied = useRosterDenial(guild, "team-players");
  const write = useWrite(guild, csrf, "team");
  const [team, setTeam] = useState(
    selectedTeam ?? (teams.length === 1 ? teams[0]?.id : "") ?? "",
  );
  const validTeam = teams.some((item) => item.id === team);
  const [name, setName] = useState("");
  const [jersey, setJersey] = useState("");
  const [kind, setKind] = useState("skater");
  const error = write.error instanceof ApiError ? write.error : null;
  const warning = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (error?.field === "force")
      warning.current?.scrollIntoView({ block: "center" });
  }, [error]);
  const on = (field: string) => (error?.field === field ? error.message : null);
  const change = (set: (value: string) => void) => (value: string) => {
    if (write.error) write.reset();
    set(value);
  };
  const send = (confirm: boolean) => {
    if (!validTeam || write.isPending || (confirm && error?.field !== "force"))
      return;
    write.mutate(
      { action: "player-create", teamId: team, name, jersey, kind, confirm },
      {
        onError: (error) => {
          denied(error);
        },
        onSuccess: (result) => {
          toast((result as { message?: string }).message || "Saved.");
          onClose();
        },
      },
    );
  };
  const known = ["name", "jersey", "force"];
  return (
    <Modal
      title={PLAYER_ADD}
      busy={write.isPending}
      onClose={onClose}
      footer={
        <>
          <Button disabled={write.isPending} onClick={onClose}>
            Cancel
          </Button>
          {error?.field === "force" ? (
            <Button
              variant="primary"
              disabled={!validTeam || write.isPending}
              onClick={() => send(true)}
            >
              {ADD_ANYWAY}
            </Button>
          ) : (
            <Button
              type="submit"
              form="add-player"
              variant="primary"
              disabled={!validTeam || write.isPending}
            >
              {PLAYER_ADD}
            </Button>
          )}
        </>
      }
    >
      <Form
        id="add-player"
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          send(false);
        }}
      >
        {team && !validTeam && <Notice tone="error">Team unavailable.</Notice>}
        {teams.length > 1 || !validTeam ? (
          <SelectField
            label="Team"
            value={validTeam ? team : ""}
            empty="Choose a team"
            required
            disabled={write.isPending}
            onValueChange={change(setTeam)}
            options={teams.map((item) => ({
              value: item.id,
              label: item.name,
            }))}
          />
        ) : (
          <strong>{teams[0]?.name}</strong>
        )}
        <Field label={PLAYER_NAME_LABEL} error={on("name")}>
          <input
            name="name"
            value={name}
            maxLength={PLAYER_NAME_MAX}
            autoComplete="off"
            disabled={write.isPending}
            onChange={(event) => change(setName)(event.target.value)}
          />
        </Field>
        <div className="form-grid form-grid--top">
          <Field label={PLAYER_JERSEY_LABEL} error={on("jersey")}>
            <input
              name="jersey"
              value={jersey}
              inputMode="numeric"
              maxLength={2}
              autoComplete="off"
              disabled={write.isPending}
              onChange={(event) => change(setJersey)(event.target.value)}
            />
          </Field>
          <SelectField
            label={PLAYER_KIND_LABEL}
            value={kind}
            disabled={write.isPending}
            onValueChange={change(setKind)}
            options={KINDS}
            renderValue={(value) => (
              <span>{KINDS.find((item) => item.value === value)?.label}</span>
            )}
          />
        </div>
        {error?.field === "force" && (
          <Notice tone="warning">
            <span ref={warning}>{error.message}</span>
          </Notice>
        )}
        {error && !known.includes(error.field ?? "") && (
          <Notice tone="error">{error.message}</Notice>
        )}
        {write.error && !error && (
          <Notice tone="error">{write.error.message}</Notice>
        )}
      </Form>
    </Modal>
  );
}
