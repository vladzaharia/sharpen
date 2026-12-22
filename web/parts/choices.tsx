import { useState } from "react";
import {
  Checkbox,
  CheckboxGroup,
  Field,
  Fieldset,
  RadioGroup,
  SelectField,
  Switch,
} from "../../packages/ui/src";
import type { States } from "./main";

const positions = [
  { value: "c", label: "Center" },
  { value: "w", label: "Wing" },
  { value: "g", label: "Goalie, only when the other two cannot make it" },
];

function Saved() {
  const [on, setOn] = useState(false);
  return <Switch label="Weekly post" checked={on} onCheckedChange={setOn} />;
}

export const states: States = {
  Switches: () => (
    <div className="stack">
      <Saved />
      <Switch label="On" defaultChecked />
      <Switch label="Saving" pending defaultChecked />
      <Switch label="Unavailable" disabled />
      <Switch label="Blocked" blocked="Ask a manager." />
    </div>
  ),
  Checkboxes: () => (
    <div className="stack">
      <Checkbox label="I will bring the pucks" />
      <Checkbox label="Some positions" indeterminate />
      <Checkbox
        label="Accept the terms"
        required
        error="Accept them to go on."
      />
      <Checkbox label="Blocked" blocked="Ask a manager." />
    </div>
  ),
  Groups: () => (
    <div className="stack">
      <CheckboxGroup
        label="Positions"
        options={positions}
        defaultValue={["c"]}
      />
      <RadioGroup label="Plays" options={positions} defaultValue="w" />
      <RadioGroup label="Larger targets" tiles options={positions} />
      <RadioGroup
        label="Blocked"
        blocked="The roster is locked."
        options={positions}
        defaultValue="c"
      />
      <Fieldset label="Ice time" blocked="The roster is locked.">
        <Field label="Rink code">
          <input defaultValue="4481" />
        </Field>
        <SelectField
          label="Sheet"
          options={positions}
          value="c"
          onValueChange={() => {}}
        />
      </Fieldset>
      <Fieldset label="Reminder" error="Choose at least one.">
        <Checkbox label="The day before" />
      </Fieldset>
    </div>
  ),
};
