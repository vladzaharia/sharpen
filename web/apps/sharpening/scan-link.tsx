import { CalendarX, QrCode } from "lucide-react";
import { useState } from "react";
import { Button } from "../../../packages/ui/src";
import { Slab } from "../../../packages/ui/src/slab";
import { WALK_IN } from "../../../src/copy";
import { clock } from "../../../src/core/game-clock";
import type { SharpeningEvents } from "../../client";
import type { WorkTarget } from "../../sharpening";
import { Field, Form, formData } from "../../ui";
import { Alert } from "./alert";
import { Skate } from "./bench/art";

type Sessions = SharpeningEvents["events"];

/** A day this week by its name, a later one by its date. */
function starts(seconds: number, timeZone?: string) {
  const near = seconds * 1000 - Date.now() < 6 * 86_400_000;
  const day = new Date(seconds * 1000).toLocaleDateString("en-US", {
    timeZone,
    ...(near ? { weekday: "short" } : { month: "short", day: "numeric" }),
  });
  return `${day}${near ? "" : ","} ${clock(seconds, timeZone)}`;
}

/** A label opened outside the scanner: what its pair is sharpened for, then the pair. */
export function LinkBody({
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
    <>
      <div className="grind-scan__still" data-night aria-hidden="true">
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
                  {item.description}, {starts(item.startsAt, zone)}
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
    </>
  );
}
