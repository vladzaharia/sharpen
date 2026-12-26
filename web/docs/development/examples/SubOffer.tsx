import {
  Button,
  Failure,
  IconButton,
  InFlight,
  Notice,
  Refusal,
} from "@sharpen/ui";
import { RotateCcw } from "lucide-react";
import { useRef, useState } from "react";

type Reply = "accept" | "pass";
type Result = "sending" | "failed" | "taken" | "saved";

export default function SubOffer() {
  const [reply, setReply] = useState<Reply>("accept");
  const [result, setResult] = useState<Result>();
  const reset = useRef<HTMLButtonElement>(null);

  function send(choice: Reply) {
    setReply(choice);
    setResult("sending");
    reset.current?.focus();
  }

  function finish(outcome: Result) {
    setResult(outcome);
    reset.current?.focus();
  }

  return (
    <div className="stack">
      <div className="spread">
        <h3>Can you sub?</h3>
        <span>
          {result === "taken" || result === "saved"
            ? "Ice Owls · Thursday"
            : "Turn ended · Spot still open"}
        </span>
      </div>
      <div className="actions">
        <Button
          variant="ink"
          disabled={!!result}
          onClick={() => send("accept")}
        >
          I'm in
        </Button>
        <Button disabled={!!result} onClick={() => send("pass")}>
          Can't play
        </Button>
        <IconButton
          ref={reset}
          label="Reset offer"
          variant="quiet"
          onClick={() => setResult(undefined)}
        >
          <RotateCcw size={18} aria-hidden />
        </IconButton>
      </div>
      {result === "sending" && (
        <>
          <InFlight>Sending reply…</InFlight>
          <div className="actions">
            <Button onClick={() => finish("saved")}>Confirm reply</Button>
            {reply === "accept" && (
              <Button onClick={() => finish("taken")}>Fill spot</Button>
            )}
            <Button onClick={() => finish("failed")}>Simulate error</Button>
          </div>
        </>
      )}
      {result === "failed" && (
        <Failure error="Reply failed." retry={() => send(reply)} />
      )}
      {result === "taken" && <Refusal>Spot already filled.</Refusal>}
      {result === "saved" && (
        <Notice tone="success">
          {reply === "accept" ? "Subbing Thursday." : "Passed on Thursday."}
        </Notice>
      )}
    </div>
  );
}
