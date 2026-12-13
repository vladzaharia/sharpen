import { Button, Field, Form, JsonInput } from "@sharpen/ui";
import { useState } from "react";

function names(data: unknown) {
  if (
    !Array.isArray(data) ||
    !data.length ||
    data.some((name) => typeof name !== "string" || !name.trim())
  )
    return "Enter a list of player names.";
}

export default function LineupImport() {
  const [draft, setDraft] = useState(JSON.stringify(["Kim", "Max"], null, 2));
  const [line, setLine] = useState<string[]>([]);
  return (
    <Form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        setLine(JSON.parse(draft));
      }}
    >
      <Field label="Players (JSON)">
        <JsonInput
          value={draft}
          onValueChange={setDraft}
          validate={names}
          required
        />
      </Field>
      <div className="actions">
        <Button type="submit">Apply lineup</Button>
        <output>{line.join(" · ")}</output>
      </div>
    </Form>
  );
}
