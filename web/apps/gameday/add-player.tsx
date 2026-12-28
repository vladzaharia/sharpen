import { useQueryClient } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { Slab } from "../../../packages/ui/src/slab";
import {
  ADD_ANYWAY,
  PHONE,
  PHONE_WHO_THEIRS,
  PLAYER_ADD,
  PLAYER_JERSEY_LABEL,
  PLAYER_KIND_NAMES,
  PLAYER_NAME_LABEL,
  PLAYER_NAME_MAX,
  POSITION_NAMES,
  playerAdded,
} from "../../../src/copy";
import { ApiError, post } from "../../client";
import { Task } from "../../shell/side";
import { Button, Form, Notice, Refusal, TextField, toast } from "../../ui";
import { useTeamText } from "../team-text";
import { todayKey } from "./game-actions";

type Kind = keyof typeof PLAYER_KIND_NAMES;
type Skating = "C" | "W" | "D";
const SKATING = ["C", "W", "D"] as const;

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
    status?: number;
  } | null>(null);
  // One request id for this form; a second tap after a lost answer replays rather than adds twice.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const sharing = useTeamText("Accept and add");
  // After the first try every field that is still empty says so, all at once.
  const [tried, setTried] = useState(false);
  const missing = {
    name: tried && !name.trim(),
    position: tried && kind === "skater" && !position,
  };
  const on = (field: string) =>
    failure?.field === field ? failure.message : null;

  async function send(confirm: boolean) {
    setTried(true);
    if (!name.trim() || (kind === "skater" && !position)) {
      setFailure(null);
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
          ? {
              message: error.message,
              field: error.field,
              status: error.status,
            }
          : { message: "No signal" },
      );
      setBusy(false);
    }
  }
  const known = ["name", "jersey", "phone", "kind", "position", "force"];
  const other = failure && !known.includes(failure.field ?? "");
  const typed = !!(name.trim() || jersey || phone);
  return (
    <Task
      unshared
      title={PLAYER_ADD}
      paint="accent"
      busy={busy}
      unsaved={typed}
      onClose={onClose}
      className="rally-roster__add"
      footer={
        <>
          {other && <Refusal error={failure}>{failure.message}</Refusal>}
          <Button
            type="submit"
            form="gd-add-player"
            variant="primary"
            size="big"
            wide
            disabled={busy}
          >
            {PLAYER_ADD}
          </Button>
        </>
      }
    >
      <Form
        id="gd-add-player"
        className="rally-roster__add-form"
        onSubmit={(event) => {
          event.preventDefault();
          void send(false);
        }}
      >
        <TextField
          label={PLAYER_NAME_LABEL}
          error={missing.name ? "Required." : on("name")}
          value={name}
          maxLength={PLAYER_NAME_MAX}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
        />
        <div className="rally-roster__add-pair">
          <TextField
            label={PLAYER_JERSEY_LABEL}
            error={on("jersey")}
            value={jersey}
            inputMode="numeric"
            maxLength={2}
            autoComplete="off"
            onChange={(event) => setJersey(event.target.value)}
          />
          <TextField
            label={PHONE}
            error={on("phone")}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
          />
        </div>
        <p className="rally-roster__add-who">{PHONE_WHO_THEIRS}</p>
        <div>
          <Slab
            label="Skater or Goalie"
            value={kind}
            options={(Object.keys(PLAYER_KIND_NAMES) as Kind[]).map(
              (value) => ({ value, label: PLAYER_KIND_NAMES[value] }),
            )}
            onChange={setKind}
          />
          {on("kind") && <p className="field-error">{on("kind")}</p>}
        </div>
        {kind === "skater" && (
          <div>
            <Slab
              label="Skater position"
              value={position}
              options={SKATING.map((value) => ({
                value,
                label: POSITION_NAMES[value],
              }))}
              onChange={(next) => {
                setPosition(next);
                if (failure?.field === "position") setFailure(null);
              }}
            />
            {(missing.position || on("position")) && (
              <p className="field-error" role="alert">
                <CircleAlert aria-hidden />
                {missing.position ? "Required." : on("position")}
              </p>
            )}
          </div>
        )}
        {failure?.field === "force" && (
          <Notice tone="warning">
            <span>{failure.message}</span>
            <Button disabled={busy} onClick={() => void send(true)}>
              {ADD_ANYWAY}
            </Button>
          </Notice>
        )}
      </Form>
      {sharing.dialog}
    </Task>
  );
}
