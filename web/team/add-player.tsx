import { useState } from "react";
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
  onClose,
}: {
  guild: string;
  csrf: string;
  teams: { id: string; name: string }[];
  onClose: () => void;
}) {
  const write = useWrite(guild, csrf, "team");
  const [team, setTeam] = useState(teams[0]?.id ?? "");
  const [name, setName] = useState("");
  const [jersey, setJersey] = useState("");
  const [kind, setKind] = useState("skater");
  const error = write.error instanceof ApiError ? write.error : null;
  const on = (field: string) => (error?.field === field ? error.message : null);
  const send = (confirm: boolean) =>
    write.mutate(
      { action: "player-create", teamId: team, name, jersey, kind, confirm },
      {
        onSuccess: (result) => {
          toast((result as { message?: string }).message || "Saved.");
          onClose();
        },
      },
    );
  const known = ["name", "jersey", "kind", "force"];
  return (
    <Modal
      title={PLAYER_ADD}
      busy={write.isPending}
      onClose={onClose}
      footer={
        <Button
          type="submit"
          form="add-player"
          variant="primary"
          disabled={write.isPending}
        >
          {PLAYER_ADD}
        </Button>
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
        {teams.length > 1 && (
          <SelectField
            label="Team"
            value={team}
            onValueChange={setTeam}
            options={teams.map((item) => ({
              value: item.id,
              label: item.name,
            }))}
            renderValue={(value) => (
              <span>{teams.find((item) => item.id === value)?.name}</span>
            )}
          />
        )}
        <Field label={PLAYER_NAME_LABEL} error={on("name")}>
          <input
            name="name"
            value={name}
            maxLength={PLAYER_NAME_MAX}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <Field label={PLAYER_JERSEY_LABEL} error={on("jersey")}>
          <input
            name="jersey"
            value={jersey}
            inputMode="numeric"
            maxLength={2}
            autoComplete="off"
            onChange={(event) => setJersey(event.target.value)}
          />
        </Field>
        <SelectField
          label={PLAYER_KIND_LABEL}
          value={kind}
          onValueChange={setKind}
          options={KINDS}
          renderValue={(value) => (
            <span>{KINDS.find((item) => item.value === value)?.label}</span>
          )}
        />
        {error?.field === "force" && (
          <Notice tone="warning">
            <span>{error.message}</span>
            <Button disabled={write.isPending} onClick={() => send(true)}>
              {ADD_ANYWAY}
            </Button>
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
