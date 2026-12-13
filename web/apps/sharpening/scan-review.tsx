import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { ApiError, type EventRoster, profileQuery } from "../../client";
import { canRetainWork } from "../../event-reservations";
import { PlayerWorkSheet, priorWork } from "../../player";
import type { WorkTarget } from "../../sharpening";
import { Button, Failure, Notice, Pending, Sheet } from "../../ui";
import { SignIn } from "../../workspace";
import { useWorkProfile } from "./player-query";

export function ScanReview({
  player,
  guild,
  target,
  roster,
  error,
  retry,
  onDenied,
  onClose,
  onSaved,
  onNext,
  onFind,
  onOptions,
}: {
  player: string;
  guild: string;
  target: WorkTarget;
  roster?: EventRoster;
  error: Error | null;
  retry: () => void;
  onDenied: () => void;
  onClose: () => void;
  onSaved: (message: string, name: string) => void;
  onNext?: () => void;
  onFind?: () => void;
  onOptions?: () => void;
}) {
  const client = useQueryClient();
  const {
    selected,
    walkIn,
    revision,
    profile,
    booking,
    authorized,
    confirmed,
    changed,
  } = useWorkProfile(guild, player, roster);
  const context = profile.data;
  const denied = Boolean(
    (context && !authorized) ||
      (profile.error instanceof ApiError &&
        [401, 403].includes(profile.error.status)),
  );
  const handled = useRef(false);
  useEffect(() => {
    if (!denied || handled.current) return;
    handled.current = true;
    onDenied();
    void client.invalidateQueries({ queryKey: profileQuery(guild).queryKey });
  }, [denied, onDenied, guild, client]);
  const original = useRef(selected?.slot);
  const removed =
    original.current !== undefined && selected?.slot !== original.current;
  function refresh() {
    retry();
    void profile.refetch();
  }
  if (denied || removed)
    return (
      <Sheet title="Player unavailable" onClose={onClose}>
        <Notice tone="warning">
          {denied
            ? "Sharpening access required."
            : "This reservation is no longer available."}
        </Notice>
        {profile.error instanceof ApiError && profile.error.status === 401 ? (
          <SignIn />
        ) : (
          <Button onClick={onClose}>Back</Button>
        )}
      </Sheet>
    );
  if (!context || !canRetainWork(profile.error))
    return (
      <Sheet title="Find player" onClose={onClose}>
        {profile.error ? (
          <Failure error={profile.error} retry={refresh} />
        ) : (
          <Pending />
        )}
      </Sheet>
    );
  const receipt = priorWork(
    context.profile,
    target,
    context.timeZone ?? DEFAULT_TIMEZONE,
    context.serverClock,
  );
  const pending = !confirmed || (walkIn && !receipt);
  if (pending)
    return (
      <Sheet title="Check reservation" onClose={onClose}>
        {profile.isFetching ? (
          <Pending />
        ) : (
          <Failure
            error={new Error("This reservation changed.")}
            retry={refresh}
          />
        )}
      </Sheet>
    );
  return (
    <PlayerWorkSheet
      key={[
        revision,
        booking?.slot,
        receipt?.completedAt,
        receipt?.outcome,
      ].join(":")}
      context={context}
      target={target}
      eventName={roster?.description}
      lookup={{ error: error || profile.error || changed, retry: refresh }}
      onClose={onClose}
      onSaved={onSaved}
      onNext={onNext}
      onFind={onFind}
      onOptions={onOptions}
    />
  );
}
