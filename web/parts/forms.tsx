import { useState } from "react";
import {
  Button,
  Field,
  Form,
  Options,
  SelectField,
} from "../../packages/ui/src";
import type { States } from "./main";

const rinks = [
  { id: "north", name: "North rink" },
  {
    id: "long",
    name: "The very long name of the second sheet at the civic centre",
  },
];

function Refused() {
  const [error, setError] = useState("");
  return (
    <Form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        setError("Choose an end time in the next 24 hours.");
      }}
    >
      <Field label="Ends" error={error}>
        <input name="ends" defaultValue="Tomorrow" enterKeyHint="done" />
      </Field>
      <Button type="submit" variant="primary">
        Save
      </Button>
    </Form>
  );
}

/** Two fields and a button, with no form around them. */
function RefusedAlone() {
  const [refused, setRefused] = useState(false);
  return (
    <div className="stack">
      <Field label="Rink sheet">
        <input defaultValue="2" />
      </Field>
      <Field label="Starts" error={refused ? "That slot is taken." : null}>
        <input defaultValue="8:00" />
      </Field>
      <Field label="Length" error={refused ? "60 minutes at most." : null}>
        <input defaultValue="90" />
      </Field>
      <Button
        onClick={() => {
          setRefused(false);
          setTimeout(() => setRefused(true), 60);
        }}
      >
        Book
      </Button>
    </div>
  );
}

function Pick() {
  const [value, setValue] = useState("north");
  return (
    <SelectField
      label="Rink"
      value={value}
      onValueChange={setValue}
      options={rinks.map(({ id, name }) => ({ value: id, label: name }))}
    />
  );
}

/** Saved, and refused only later, when the person has moved on. */
function RefusedLater() {
  const [error, setError] = useState("");
  return (
    <div className="stack">
      <Form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          setError("");
          setTimeout(() => setError("That number was taken."), 800);
        }}
      >
        <Field label="Jersey number" error={error}>
          <input defaultValue="27" />
        </Field>
        <Button type="submit">Keep number</Button>
      </Form>
      <Field label="Nickname">
        <input />
      </Field>
    </div>
  );
}

export const states: States = {
  "Refused later": RefusedLater,
  Fields: () => (
    <Form className="stack">
      <Field label="Name" hint="Your team sees this.">
        <input autoComplete="name" defaultValue="Shane Hollander" />
      </Field>
      <Field label="Rink">
        <Options options={rinks} empty="None" />
      </Field>
      <Field label="Price" suffix="USD">
        <input inputMode="decimal" />
      </Field>
      <Field label="Note">
        <textarea rows={3} placeholder="Anything the sharpener needs" />
      </Field>
      <Field label="Code" error="That code has expired.">
        <input defaultValue="4481" inputMode="numeric" />
      </Field>
      <Field label="Season">
        <input defaultValue="2026" disabled />
      </Field>
    </Form>
  ),
  "In a row": () => (
    <div className="inline-form">
      <Field label="Search">
        <input type="search" enterKeyHint="search" />
      </Field>
      <Button>Find</Button>
    </div>
  ),
  Select: Pick,
  Refused,
  "Refused without a form": RefusedAlone,
};
