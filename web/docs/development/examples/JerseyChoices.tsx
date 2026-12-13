import {
  Button,
  Disclosure,
  ErrorSummary,
  type FieldIssue,
  Form,
  Result,
  TextField,
} from "@sharpen/ui";
import { useId, useLayoutEffect, useRef, useState } from "react";

const taken = new Set(["12", "44"]);

export default function JerseyChoices() {
  const first = useId();
  const backup = useId();
  const input = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLElement>(null);
  const [number, setNumber] = useState("12");
  const [other, setOther] = useState("44");
  const [attempt, setAttempt] = useState(0);
  const [saved, setSaved] = useState(false);
  const previous = useRef(false);

  const issues: FieldIssue[] = [];
  function issue(id: string, label: string, value: string) {
    const message = taken.has(value)
      ? `${value} is taken.`
      : id === backup && value === number
        ? "Choose a different number."
        : null;
    if (message) issues.push({ id, label, message });
    return attempt ? message : null;
  }
  const primaryError = issue(first, "First choice", number);
  const backupError = issue(backup, "Second choice", other);

  useLayoutEffect(() => {
    if (saved) result.current?.focus();
    else if (previous.current) input.current?.focus();
    previous.current = saved;
  }, [saved]);

  if (saved)
    return (
      <Result
        ref={result}
        title="Numbers available"
        tone="success"
        action={<Button onClick={() => setSaved(false)}>Edit choices</Button>}
      >
        <p>
          First choice {number} · Second choice {other}
        </p>
      </Result>
    );

  return (
    <Form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        setAttempt(attempt + 1);
        setSaved(!issues.length);
      }}
    >
      {attempt > 0 && (
        <ErrorSummary
          key={attempt}
          title="Check your numbers"
          issues={issues}
          focusOnMount
        />
      )}
      <TextField
        id={first}
        ref={input}
        label="First choice"
        inputMode="numeric"
        required
        pattern="[0-9]{1,2}"
        value={number}
        error={primaryError}
        onChange={(event) => setNumber(event.target.value)}
      />
      <Disclosure summary="Backup jersey">
        <TextField
          id={backup}
          label="Second choice"
          inputMode="numeric"
          required
          pattern="[0-9]{1,2}"
          value={other}
          error={backupError}
          onChange={(event) => setOther(event.target.value)}
        />
      </Disclosure>
      <div className="actions">
        <Button type="submit" variant="primary">
          Check numbers
        </Button>
      </div>
    </Form>
  );
}
