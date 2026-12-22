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

export const states: States = {
  Fields: () => (
    <Form className="stack">
      <Field label="Name" hint="Your team sees this.">
        <input autoComplete="name" defaultValue="Sam Kim" />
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
};
