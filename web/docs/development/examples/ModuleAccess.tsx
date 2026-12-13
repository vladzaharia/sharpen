import { Button, ConfirmDialog, Failure, Switch } from "@sharpen/ui";
import { useRef, useState } from "react";

export default function ModuleAccess() {
  const [enabled, setEnabled] = useState(true);
  const [step, setStep] = useState<"confirm" | "saving" | "failed">();
  const control = useRef<HTMLInputElement>(null);
  const action = enabled ? "Turn off" : "Turn on";

  function finish(saved: boolean) {
    if (saved) setEnabled(!enabled);
    setStep(saved ? undefined : "failed");
    control.current?.focus();
  }

  return (
    <div className="stack">
      <Switch
        label={<strong>Teams</strong>}
        ref={control}
        checked={enabled}
        pending={step === "saving"}
        onCheckedChange={() => setStep("confirm")}
      />
      {step === "confirm" && (
        <ConfirmDialog
          title={`${action} Teams?`}
          tone={enabled ? "danger" : "primary"}
          confirm={action}
          onClose={() => setStep(undefined)}
          onConfirm={() => setStep("saving")}
        >
          {enabled ? "Game posts will stop." : "Game posts will resume."}
        </ConfirmDialog>
      )}
      {step === "saving" && (
        <>
          <span role="status">Updating Teams…</span>
          <div className="actions">
            <Button onClick={() => finish(true)}>Complete change</Button>
            <Button onClick={() => finish(false)}>Simulate failure</Button>
          </div>
        </>
      )}
      {step === "failed" && (
        <Failure
          error={new Error("Couldn’t update Teams.")}
          retry={() => {
            control.current?.focus();
            setStep("saving");
          }}
        />
      )}
    </div>
  );
}
