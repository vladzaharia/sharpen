import { Button, Form, MentionField } from "@sharpen/ui";
import { useState } from "react";

const players = [
  { value: "sam", label: "Sam Ortiz" },
  { value: "sara", label: "Sara Kim" },
  { value: "sal", label: "Sal Fox", disabled: true },
];

export default function BenchMention() {
  const [note, post] = useState("");
  return (
    <Form
      aria-label="Line note"
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        post(String(new FormData(event.currentTarget).get("note")));
      }}
    >
      <MentionField label="Bench note" name="note" options={players} required />
      <div className="actions">
        <Button type="submit">Send note</Button>
      </div>
      {note && <p role="status">{note}</p>}
    </Form>
  );
}
