import { Checkbox, Form, Listbox, type SelectionOption } from "@sharpen/ui";
import { useState } from "react";

const roster: SelectionOption[] = [
  { group: "Forwards", value: "0", label: "Avery Cole" },
  { group: "Forwards", value: "00", label: "Kim Lee", disabled: true },
  { group: "Defence", value: "7", label: "Sam Ortiz" },
  { group: "Defence", value: "18", label: "Theo Park" },
];

export default function CaptainList() {
  const [confirmed, confirm] = useState(false);
  const [captain, choose] = useState("7");
  return (
    <Form
      className="stack"
      aria-label="Captain appointment"
      onSubmit={(event) => event.preventDefault()}
    >
      <Listbox
        label="Acting captain"
        name="captain"
        options={roster}
        value={captain}
        onValueChange={choose}
        disabled={confirmed}
      />
      <Checkbox
        label="Lineup locked"
        checked={confirmed}
        onCheckedChange={confirm}
      />
    </Form>
  );
}
