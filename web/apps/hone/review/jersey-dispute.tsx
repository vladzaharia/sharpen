import { useRef, useState } from "react";
import { ConfirmDialog, toast } from "../../../../packages/ui/src";
import { dayLabel } from "../../../team/format";
import { disputeRequest, type PersonalGame, type ReviewProps } from "./model";

export function JerseyDispute({
  pending,
  current,
  send,
  onClose,
  onSuccess,
}: {
  pending: PersonalGame;
  current?: PersonalGame;
  send: ReviewProps["dispute"];
  onClose: () => void;
  onSuccess?: () => void;
}) {
  const [saving, save] = useState(false);
  const locked = useRef(false);
  const request = disputeRequest(pending, current);
  async function confirm() {
    if (!request || locked.current) return;
    locked.current = true;
    save(true);
    try {
      if (await send(request)) {
        onClose();
        onSuccess?.();
        toast("Jersey reported.");
      }
    } catch {
      toast("Couldn’t report this jersey.", "error");
    } finally {
      locked.current = false;
      save(false);
    }
  }
  return (
    <ConfirmDialog
      title="Wrong jersey?"
      tone="danger"
      confirm="Hide observations"
      onConfirm={confirm}
      busy={saving}
      disabled={!request}
      error={
        !request && !saving ? new Error("Review changed. Open it again.") : null
      }
      onClose={onClose}
    >
      <p>
        {dayLabel(pending.at, Date.now() / 1000)} · {pending.title}
      </p>
      <p>
        {pending.id.startsWith("scrimmage-")
          ? "This unlinks your jersey and removes your personal observations and coaching for this scrimmage."
          : "This removes your film observations and coaching for this game. Official stats stay unchanged."}
      </p>
    </ConfirmDialog>
  );
}
