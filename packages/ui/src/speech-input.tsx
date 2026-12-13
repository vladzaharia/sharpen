import { Mic } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./buttons.js";
import { Checkbox } from "./choices.js";
import { InFlight, Notice } from "./feedback.js";
import { Field, Options } from "./forms.js";

export type SpeechRequest = {
  device: string;
  model: string;
  signal: AbortSignal;
};

type Take = { finish: () => string | Promise<string> };
type Option = { id: string; name: string };
type Stage = "idle" | "starting" | "active" | "finishing";

/** Capture belongs to the host. Start only on a confirmed user action.
 * The host must release resources on abort, including after a successful take. */
export function SpeechInput({
  label,
  models,
  devices,
  consent,
  onStart,
  onResult,
  disabled = false,
  startLabel = "Start dictation",
  finishLabel = "Finish dictation",
  activeLabel = "Listening…",
}: {
  label: string;
  models: readonly Option[];
  devices: readonly Option[];
  consent: string;
  onStart: (request: SpeechRequest) => Take | Promise<Take>;
  onResult: (text: string) => void;
  disabled?: boolean;
  startLabel?: string;
  finishLabel?: string;
  activeLabel?: string;
}) {
  const [modelId, setModel] = useState("");
  const [deviceId, setDevice] = useState("");
  const model =
    models.find((item) => item.id === modelId)?.id ?? models[0]?.id ?? "";
  const device =
    devices.find((item) => item.id === deviceId)?.id ?? devices[0]?.id ?? "";
  const [agreed, agree] = useState(false);
  const [stage, update] = useState<Stage>("idle");
  const [error, report] = useState("");
  const start = useRef<HTMLButtonElement>(null);
  const request = useRef<{ controller: AbortController; take?: Take } | null>(
    null,
  );
  const busy = stage !== "idle";
  const blocked = disabled || !model || !device;
  const scope = JSON.stringify([device, model, consent, disabled]);

  const previous = useRef(scope);
  const clear = useCallback(() => {
    const current = request.current;
    request.current = null;
    current?.controller.abort();
  }, []);
  useLayoutEffect(() => {
    if (previous.current !== scope) {
      previous.current = scope;
      agree(false);
      update("idle");
      report("");
    }
    return clear;
  }, [scope, clear]);

  function end(issue = "") {
    clear();
    agree(false);
    update("idle");
    report(issue);
  }
  function cancel() {
    end();
    start.current?.focus();
  }
  async function begin() {
    if (blocked || request.current || !agreed) return;
    const controller = new AbortController();
    request.current = { controller };
    update("starting");
    report("");
    try {
      const take = await onStart({ model, device, signal: controller.signal });
      if (controller.signal.aborted) return;
      request.current = { controller, take };
      update("active");
    } catch {
      if (!controller.signal.aborted)
        end("Couldn’t start. Check the microphone and try again.");
    }
  }
  async function finish() {
    const session = request.current;
    if (!session?.take || blocked) return;
    const { controller, take } = session;
    request.current = { controller };
    update("finishing");
    let text: string;
    try {
      text = (await take.finish()).trim();
    } catch {
      if (!controller.signal.aborted)
        end("Couldn’t finish dictation. Try again.");
      return;
    }
    if (controller.signal.aborted) return;
    if (!text) return end("No speech detected. Try again.");
    end();
    onResult(text);
  }

  return (
    <section
      className="ui-speech"
      aria-label={label}
      onKeyDown={(event) => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          !request.current
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }}
    >
      <div className="ui-speech-choices">
        <Field label="Model">
          <Options
            options={models}
            empty={models.length ? undefined : "No models"}
            value={model}
            disabled={disabled || busy || !models.length}
            onChange={(event) => setModel(event.currentTarget.value)}
          />
        </Field>
        <Field label="Microphone">
          <Options
            options={devices}
            empty={devices.length ? undefined : "No microphones"}
            value={device}
            disabled={disabled || busy || !devices.length}
            onChange={(event) => setDevice(event.currentTarget.value)}
          />
        </Field>
      </div>
      <Checkbox
        label={consent}
        checked={agreed}
        onCheckedChange={agree}
        disabled={blocked || busy}
      />
      <div className="actions">
        <Button
          ref={start}
          disabled={blocked}
          aria-disabled={
            !agreed || stage === "starting" || stage === "finishing"
          }
          onClick={() => {
            if (stage === "active") void finish();
            else if (!busy) void begin();
          }}
        >
          <Mic size={16} aria-hidden />{" "}
          {stage === "active" || stage === "finishing"
            ? finishLabel
            : startLabel}
        </Button>
        {busy && <Button onClick={cancel}>Cancel</Button>}
      </div>
      {busy && (
        <InFlight>
          {stage === "active"
            ? activeLabel
            : stage === "starting"
              ? "Starting…"
              : "Finishing…"}
        </InFlight>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </section>
  );
}
