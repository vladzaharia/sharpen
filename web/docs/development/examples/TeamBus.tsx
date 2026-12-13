import {
  Announcement,
  Button,
  clearToasts,
  Stack,
  Switch,
  toast,
} from "@sharpen/ui";
import { useRef, useState } from "react";

export default function TeamBus() {
  const ride = useRef<HTMLInputElement>(null);
  const [riding, setRiding] = useState(true);
  const [seat, setSeat] = useState(true);
  const [gate, setGate] = useState(true);

  function confirm() {
    ride.current?.focus();
    setSeat(false);
    toast("Seat confirmed.", "success", "bus");
  }

  return (
    <Stack gap="sm">
      <Switch
        label="Take the team bus"
        ref={ride}
        checked={riding}
        onCheckedChange={(next) => {
          clearToasts("bus");
          setRiding(next);
          setSeat(next);
          setGate(next);
        }}
      />
      <Announcement
        tone="warning"
        dismissLabel="Dismiss seat reminder"
        returnFocus={ride}
        onDismiss={() => setSeat(false)}
        action={<Button onClick={confirm}>Confirm seat</Button>}
      >
        {seat ? "Unclaimed seats open at noon." : null}
      </Announcement>
      <Announcement
        variant="inline"
        dismissLabel="Dismiss gate change"
        returnFocus={ride}
        onDismiss={() => setGate(false)}
      >
        {gate ? "Pickup moved to Gate 3." : null}
      </Announcement>
    </Stack>
  );
}
