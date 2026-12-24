import {
  postFailedIn,
  postRetryingIn,
  sessionPostFailed,
} from "../../../src/copy";
import { postDelivery } from "../../../src/core/post-state";
import { sessionStatus } from "../../../src/session-state";
import type { Dashboard } from "../../client";
import { Notice, StatusBadge } from "../../ui";

export type Session = Dashboard["sessions"][number];
export type SessionChange = {
  kind: "edit" | "channel" | "cancel";
  session: Session;
};

export const bookedOf = (count: number, capacity: number) =>
  `${count} of ${capacity} booked`;
export const booked = (session: Pick<Session, "reservations" | "capacity">) =>
  bookedOf(session.reservations.length, session.capacity);
const isFull = (session: Pick<Session, "reservations" | "capacity">) =>
  session.capacity > 0 && session.reservations.length >= session.capacity;

/** A session's post that has not gone out yet: still waiting for its date, retrying or failed. */
export function pendingPost(session: Session, now: number) {
  if (session.cancelled) return undefined;
  if (sessionStatus(session, now) === "complete" || session.messageId)
    return undefined;
  return (
    postDelivery({
      error: session.deliveryError,
      active: session.deliveryActive,
      attempts: session.deliveryAttempts,
    }) ?? "waiting"
  );
}

/** Badges only for exceptions: Cancelled, Post failed, Retrying, Full. */
export function SessionState({
  session,
  now,
  showBooked,
}: {
  session: Session;
  now: number;
  showBooked?: boolean;
}) {
  if (session.cancelled) return <StatusBadge status="cancelled" />;
  const delivery = pendingPost(session, now);
  if (delivery === "failed") return <StatusBadge status="post-failed" />;
  if (delivery === "retrying") return <StatusBadge status="retrying" />;
  if (isFull(session)) return <StatusBadge status="full" />;
  return showBooked ? (
    <span className="session-count">
      {session.reservations.length} of {session.capacity}
      <span className="sr-only"> booked</span>
    </span>
  ) : null;
}

export function PostIssue({
  session,
  channel,
  now,
  refusal,
  canChangeChannel = true,
}: {
  session: Session;
  channel?: string;
  now: number;
  refusal?: string;
  canChangeChannel?: boolean;
}) {
  const delivery = pendingPost(session, now);
  if (delivery !== "failed" && delivery !== "retrying") return null;
  const retrying = delivery === "retrying";
  return (
    <Notice tone={retrying ? "warning" : "error"}>
      {refusal ||
        (retrying
          ? postRetryingIn(channel ? `#${channel}` : "the channel")
          : canChangeChannel
            ? sessionPostFailed(channel)
            : channel
              ? postFailedIn("Sharpen", `#${channel}`)
              : "Posting channel unavailable.")}
    </Notice>
  );
}
