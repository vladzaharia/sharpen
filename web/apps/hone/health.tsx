import { useState } from "react";
import { Button, toast } from "../../../packages/ui/src";
import { nativeClient } from "../../../src/core/native-client";
import {
  type HealthWorkout,
  healthWorkout,
  type Measured,
} from "../../../src/training/timing";
import { usePhone } from "../device/phone-state";

export function SaveWorkout({
  kind,
  entry,
}: {
  kind: HealthWorkout["kind"];
  entry: Measured & { id: string; at: number };
}) {
  const phone = usePhone();
  const [pending, set] = useState(false);
  const [saved, record] = useState<string>();
  if (!phone?.native || !phone.supports("workout")) return null;
  const workout = healthWorkout(kind, entry);
  if (!workout) return null;
  const platform = nativeClient(navigator.userAgent)?.platform;
  if (!platform) return null;
  const destination = platform === "iOS" ? "Apple Health" : "Health Connect";
  if (saved === entry.id)
    return <span role="status">Saved to {destination}</span>;
  const request = phone.request;
  async function save(workout: HealthWorkout) {
    set(true);
    try {
      const reply = await request("workout", { workout });
      if (reply.ok) record(workout.id);
      else if (reply.error !== "cancelled")
        toast(
          reply.error === "denied"
            ? `Allow workout access in ${destination}.`
            : reply.error === "unsupported"
              ? `${destination} unavailable.`
              : `Couldn’t save to ${destination}.`,
          "error",
        );
    } finally {
      set(false);
    }
  }
  return (
    <Button
      disabled={pending}
      aria-busy={pending}
      onClick={() => void save(workout)}
    >
      Save to {destination}
    </Button>
  );
}
