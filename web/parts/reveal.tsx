import { useState } from "react";
import { Field, Form, Reveal, Switch } from "../../packages/ui/src";
import type { States } from "./main";

function Nudge() {
  const [on, setOn] = useState(false);
  return (
    <Form className="stack">
      <Switch
        label="Nudge who has not answered"
        checked={on}
        onCheckedChange={setOn}
      />
      <Reveal when={on}>
        <Field label="Hours before">
          <input inputMode="numeric" defaultValue="24" required />
        </Field>
      </Reveal>
      <p>What stands under it.</p>
    </Form>
  );
}

export const states: States = { "Off means closed": Nudge };
