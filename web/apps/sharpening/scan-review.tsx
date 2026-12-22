import { useQueryClient } from "@tanstack/react-query";
import { toast } from "../../../packages/ui/src";
import { type EventRoster, profileQuery } from "../../client";
import type { WorkTarget } from "../../sharpening";
import { useWrite } from "../../use-write";
import { PairWork } from "./pair";
import { useWorkProfile } from "./player-query";

/** The pair that was scanned, or found by name, over the scanner. */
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
}: {
  player: string;
  guild: string;
  target: WorkTarget;
  roster?: EventRoster;
  error: Error | null;
  retry: () => void;
  onDenied: () => void;
  onClose: () => void;
  onSaved: (message: string, name: string, undo?: () => void) => void;
  onNext?: () => void;
}) {
  const client = useQueryClient();
  const event = target.kind === "event" ? roster : undefined;
  const csrf = useWorkProfile(guild, player, event).profile.data?.csrf ?? "";
  const write = useWrite(guild, csrf, true, "always");
  return (
    <PairWork
      player={player}
      event={event}
      stop={
        error
          ? { said: "Not loaded", fix: { label: "Retry", run: retry } }
          : undefined
      }
      onDenied={() => {
        onDenied();
        void client.invalidateQueries({
          queryKey: profileQuery(guild).queryKey,
        });
      }}
      onClose={onClose}
      onNext={onNext}
      onDone={(_, said, name, completedAt) =>
        onSaved(
          said === "sharpened" ? "Sharpened." : "Not sharpened.",
          name,
          event && completedAt
            ? () =>
                // Not `mutate`: its callbacks are dropped with this pane.
                void write
                  .mutateAsync({
                    action: "profile-undo",
                    profileId: player,
                    sessionId: event.id,
                    completedAt,
                  })
                  .catch((error: Error) => toast(error.message, "error"))
            : undefined,
        )
      }
    />
  );
}
