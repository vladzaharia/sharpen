import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  ADD_ANYWAY,
  CHOOSE_POSITION,
  PHONE,
  PHONE_WHO_THEIRS,
  PLAYER_ADD,
  PLAYER_JERSEY_LABEL,
  PLAYER_KIND_NAMES,
  PLAYER_NAME_LABEL,
  PLAYER_NAME_MAX,
  POSITION_NAMES,
  playerAdded,
} from "../../../../src/copy";
import { ApiError, post } from "../../../client";
import { Button, Form, Notice, TextField, toast } from "../../../ui";
import { PageSheet } from "../../page-actions";
import { useTeamText } from "../../team-text";
import { todayKey } from "../game-actions";

type Kind = keyof typeof PLAYER_KIND_NAMES;
type Skating = "C" | "W" | "D";
const SKATING = ["C", "W", "D"] as const;

/** One choice of a few, in the kit's segmented control. */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  error,
}: {
  label: string;
  value: T | null;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  error?: string | null;
}) {
  return (
    <fieldset className="gd-choice">
      <legend className="sr-only">{label}</legend>
      <div className="segmented">
        {options.map((option) => (
          <Button
            key={option.value}
            variant="secondary"
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </Button>
        ))}
      </div>
      {error && <p className="field-error">{error}</p>}
    </fieldset>
  );
}

/**
 * Add player: someone with no Discord account or league record yet. Skater or Goalie first, then a Skater's first position.
 * The number is sent in this one request and is never kept on the device.
 */
export function AddPlayer({
  guild,
  csrf,
  team,
  onClose,
}: {
  guild: string;
  csrf: string;
  team: string;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [jersey, setJersey] = useState("");
  const [phone, setPhone] = useState("");
  const [kind, setKind] = useState<Kind>("skater");
  const [position, setPosition] = useState<Skating | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{
    message: string;
    field?: string;
  } | null>(null);
  // One request id for this form; a second tap after a lost answer replays rather than adds twice.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const sharing = useTeamText();
  const on = (field: string) =>
    failure?.field === field ? failure.message : null;

  async function send(confirm: boolean) {
    if (kind === "skater" && !position) {
      setFailure({ message: CHOOSE_POSITION, field: "position" });
      return;
    }
    if (!(await sharing.allow(name))) return;
    setBusy(true);
    setFailure(null);
    try {
      await post("/api/gameday/bench/people", guild, csrf, {
        requestId,
        team,
        action: "player-add",
        name,
        jersey,
        phone,
        kind,
        position: kind === "skater" ? position : undefined,
        confirm,
      });
      toast(playerAdded(name.trim()));
      await client.invalidateQueries({
        queryKey: [...todayKey(guild), "players", team],
      });
      onClose();
    } catch (error) {
      // A refusal is a different request next time; a lost answer keeps the id so the replay is safe.
      if (error instanceof ApiError && error.status > 0)
        setRequestId(crypto.randomUUID());
      setFailure(
        error instanceof ApiError && error.status > 0
          ? { message: error.message, field: error.field }
          : { message: "You are offline." },
      );
      setBusy(false);
    }
  }
  const known = ["name", "jersey", "phone", "kind", "position", "force"];
  return (
    <PageSheet
      title={PLAYER_ADD}
      busy={busy}
      onClose={onClose}
      footer={
        <Button
          type="submit"
          form="gd-add-player"
          variant="primary"
          disabled={busy}
        >
          {PLAYER_ADD}
        </Button>
      }
    >
      <Form
        id="gd-add-player"
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void send(false);
        }}
      >
        <TextField
          label={PLAYER_NAME_LABEL}
          error={on("name")}
          value={name}
          maxLength={PLAYER_NAME_MAX}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
        <TextField
          label={PLAYER_JERSEY_LABEL}
          error={on("jersey")}
          value={jersey}
          inputMode="numeric"
          maxLength={2}
          autoComplete="off"
          onChange={(event) => setJersey(event.target.value)}
        />
        <div className="gd-phone-field">
          <TextField
            label={PHONE}
            error={on("phone")}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
          />
          <p className="gd-contact-who">{PHONE_WHO_THEIRS}</p>
        </div>
        <Choice<Kind>
          label="Skater or Goalie"
          value={kind}
          options={(Object.keys(PLAYER_KIND_NAMES) as Kind[]).map((value) => ({
            value,
            label: PLAYER_KIND_NAMES[value],
          }))}
          onChange={setKind}
          error={on("kind")}
        />
        {kind === "skater" && (
          <Choice<Skating>
            label="Skater position"
            value={position}
            options={SKATING.map((value) => ({
              value,
              label: POSITION_NAMES[value],
            }))}
            onChange={setPosition}
            error={on("position")}
          />
        )}
        {failure?.field === "force" && (
          <Notice tone="warning">
            <span>{failure.message}</span>
            <Button disabled={busy} onClick={() => void send(true)}>
              {ADD_ANYWAY}
            </Button>
          </Notice>
        )}
        {failure && !known.includes(failure.field ?? "") && (
          <Notice tone="error">{failure.message}</Notice>
        )}
      </Form>
      {sharing.dialog}
    </PageSheet>
  );
}
