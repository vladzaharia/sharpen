import { useQueryClient } from "@tanstack/react-query";
import { type EventRoster, profileQuery } from "../../client";
import type { WorkTarget } from "../../sharpening";
import { PairWork } from "./pair";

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
  onSaved: (message: string, name: string) => void;
  onNext?: () => void;
}) {
  const client = useQueryClient();
  return (
    <PairWork
      player={player}
      event={target.kind === "event" ? roster : undefined}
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
      onDone={(_, said, name) =>
        onSaved(said === "sharpened" ? "Sharpened." : "Not sharpened.", name)
      }
    />
  );
}
