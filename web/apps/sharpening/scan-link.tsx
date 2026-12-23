import { CalendarX, QrCode } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import { WALK_IN } from "../../../src/copy";
import type { SharpeningEvents } from "../../client";
import type { WorkTarget } from "../../sharpening";
import { Field, Form, formData, when } from "../../ui";
import { Alert } from "./alert";
import { Skate } from "./bench/art";
import { BenchState } from "./bench/state";

type Sessions = SharpeningEvents["events"];

/** A label opened outside the scanner: what its pair is sharpened for, then the pair. */
export function LinkBench({
  sessions,
  zone,
  gone,
  onOpen,
}: {
  sessions: Sessions;
  zone?: string;
  /** The session it was opened for has closed. */
  gone: boolean;
  onOpen: (target: WorkTarget) => void;
}) {
  const [first] = sessions;
  const [kind, setKind] = useState<"event" | "adhoc">(
    first && !gone ? "event" : "adhoc",
  );
  const [picked, setPicked] = useState(first?.id ?? "");
  // A session can end while this is open. It is never swapped for another one unsaid.
  const session = sessions.find(({ id }) => id === picked);
  const fault = gone
    ? "This session is no longer available."
    : first
      ? undefined
      : "No open session.";
  return (
    <BenchState name="Skate label" sign={<QrCode aria-hidden />}>
      <div className="grind-scan__still" aria-hidden="true">
        <Skate />
        <span className="grind-scan__label">
          <QrCode />
        </span>
      </div>
      {fault && (
        <Alert className="grind-bench__fault">
          <CalendarX aria-hidden />
          <strong>{fault}</strong>
        </Alert>
      )}
      <Form
        className="grind-scan__link"
        aria-label="Open label"
        onSubmit={(submit) => {
          formData(submit);
          if (kind === "adhoc") onOpen({ kind });
          else if (session) onOpen({ kind, id: session.id });
        }}
      >
        <Slab
          label="Sharpening for"
          options={[
            { value: "event", label: "Session", disabled: !first },
            { value: "adhoc", label: WALK_IN },
          ]}
          value={kind}
          onChange={setKind}
        />
        {kind === "event" && first && (
          <Field label="Session">
            <select
              value={session ? picked : ""}
              onChange={(event) => setPicked(event.target.value)}
            >
              {!session && <option value="">Choose a session</option>}
              {sessions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.description}, {when(item.startsAt, zone)}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Button
          type="submit"
          variant="primary"
          size="big"
          wide
          disabled={kind === "event" && !session}
        >
          Open label
        </Button>
      </Form>
    </BenchState>
  );
}
