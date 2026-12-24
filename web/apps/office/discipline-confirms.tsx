import { Temporal } from "@js-temporal/polyfill";
import { CircleAlert } from "lucide-react";
import { useState } from "react";
import {
  ConfirmDialog,
  Notice,
  RadioGroup,
  Segmented,
} from "../../../packages/ui/src";
import { DISC_REASONS } from "../../../src/copy";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { AppealDeadline } from "../../appeal-deadline";
import { dateLabel as day } from "../../team/format";
import {
  type Action,
  lengthOf,
  type Suspension,
  type View,
} from "./discipline-data";

/** A ruling's question keeps the version it was asked about. */
export type Ask =
  | { kind: "dismiss"; id: string }
  | { kind: "appeal" | "lift" | "restore"; id: string; row: Suspension };

const LIFT_REASONS = [
  { value: "league", label: "League" },
  { value: "appeal", label: "Appeal" },
  { value: "other", label: "Other" },
];

export function Asked({
  asked,
  data,
  name,
  today,
  next,
  action,
  onClose,
}: {
  asked: Ask;
  data: View;
  name: string;
  today: string;
  next?: View["games"][string];
  action: Action;
  onClose: () => void;
}) {
  const { busy, run, error } = action;
  const [why, setWhy] = useState("league");
  const [reason, setReason] = useState("");
  const [missed, setMissed] = useState(false);
  const shared = { busy, onClose };

  if (asked.kind === "dismiss") {
    const warning = data.warnings.find((row) => row.id === asked.id);
    return (
      <ConfirmDialog
        {...shared}
        title={`Dismiss it for ${name}?`}
        cancel="Keep it"
        confirm="Dismiss"
        error={error}
        disabled={!warning}
        onConfirm={() => {
          if (!reason) return setMissed(true);
          run(
            {
              action: "warning-dismiss",
              id: asked.id,
              expectedVersion: warning?.version,
              reason,
            },
            onClose,
          );
        }}
      >
        <RadioGroup
          label="Reason"
          options={DISC_REASONS.map(([value, label]) => ({ value, label }))}
          value={reason}
          onValueChange={setReason}
          error={missed && !reason ? "Pick a reason." : null}
        />
      </ConfirmDialog>
    );
  }

  const row = asked.row;
  const current = data.suspensions.find((one) => one.id === asked.id);
  const changed = current?.version !== row.version;
  const length = lengthOf(row.openEnded ? null : row.games);
  const send = (payload: Record<string, unknown>) =>
    run(
      {
        ...payload,
        action: `susp-${asked.kind}`,
        id: row.id,
        expectedVersion: row.version,
      },
      onClose,
    );
  const review = changed && (
    <Notice tone="error">The ruling changed. Review it again.</Notice>
  );
  const answer = {
    ...shared,
    disabled: changed,
    error: changed ? null : error,
  };

  if (asked.kind === "appeal")
    return (
      <ConfirmDialog
        {...answer}
        title={`Record ${name}’s appeal?`}
        cancel="Not yet"
        confirm="It was sent"
        onConfirm={() => send({})}
      >
        <p>
          {length},{" "}
          {day(row.onDate, Temporal.Now.plainDateISO(DEFAULT_TIMEZONE))}
        </p>
        {row.appealDeadline && (
          <p>
            <AppealDeadline deadline={row.appealDeadline} today={today} />
          </p>
        )}
        <p className="office-discipline__none">
          <CircleAlert aria-hidden size={20} />
          This cannot be taken back.
        </p>
        <p>Was it already sent to the league?</p>
        {review}
      </ConfirmDialog>
    );

  if (asked.kind === "lift")
    return (
      <ConfirmDialog
        {...answer}
        title={`Let ${name} play?`}
        cancel="Keep it"
        confirm="Lift it"
        onConfirm={() => send({ reason: why })}
      >
        {next && (
          <p>
            {name} can answer for {next.opponent || "the game"},{" "}
            {day(next.localDate, Temporal.Now.plainDateISO(DEFAULT_TIMEZONE))}.
          </p>
        )}
        <Segmented
          label="Why"
          options={LIFT_REASONS}
          value={why}
          onValueChange={setWhy}
          disabled={busy}
        />
        {review}
      </ConfirmDialog>
    );

  return (
    <ConfirmDialog
      {...answer}
      title={`Restore ${name}’s suspension?`}
      cancel="Back"
      confirm="Restore"
      onConfirm={() => send({})}
    >
      <p>
        {row.openEnded
          ? `${name} sits out until the league rules.`
          : `${name} sits out ${length}.`}
      </p>
      {review}
    </ConfirmDialog>
  );
}
