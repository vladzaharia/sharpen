import { forfeitLines } from "../../../src/copy";
import { ApiError } from "../../client";
import { ConfirmDialog } from "../../ui";
import type { Game, Payload } from "./ops";

/** A gate that asked first (publish, answer for, fill): what is in the way, and the op to send again. */
export type Anyway = {
  payload: Payload;
  title: string;
  lines: string[];
  hash: string;
  /** A player the rulebook makes ineligible is among the issues. */
  ineligible: boolean;
};

const ANYWAY_LABEL: Partial<Record<Payload["action"], string>> = {
  "roster-publish": "Publish anyway",
  "roster-update": "Publish anyway",
  "alert-apply": "Move In anyway",
  "availability-for": "In anyway",
};

/** The refusal a gate sent, as a dialog to confirm; null for any other error. */
export function anywayOf(payload: Payload, error: unknown): Anyway | null {
  if (!(error instanceof ApiError) || error.code !== "issues" || !error.gate)
    return null;
  return {
    payload,
    title: error.message,
    lines: error.gate.lines,
    hash: error.gate.hash,
    ineligible: error.gate.ineligible === true,
  };
}

export function AnywayDialog({
  ask,
  forfeit,
  onClose,
  onConfirm,
}: {
  ask: Anyway;
  forfeit: Game["forfeit"];
  onClose: () => void;
  onConfirm: (payload: Payload) => void;
}) {
  return (
    <ConfirmDialog
      title={ask.title}
      tone={ask.ineligible ? "danger" : undefined}
      confirm={ANYWAY_LABEL[ask.payload.action] ?? "Go ahead"}
      onClose={onClose}
      onConfirm={() =>
        onConfirm({ ...ask.payload, anyway: true, hash: ask.hash } as Payload)
      }
    >
      {ask.lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {forfeit &&
        ask.ineligible &&
        forfeitLines(forfeit).map((line) => <p key={line}>{line}</p>)}
    </ConfirmDialog>
  );
}
