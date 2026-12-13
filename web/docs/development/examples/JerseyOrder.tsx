import { TextField, Wizard, type WizardStep } from "@sharpen/ui";
import { useState } from "react";

export default function JerseyOrder() {
  const [order, setOrder] = useState("");
  const steps: WizardStep[] = [
    {
      id: "name",
      label: "Nameplate",
      children: (
        <TextField
          name="name"
          label="Name on jersey"
          autoComplete="off"
          required
        />
      ),
    },
    {
      id: "number",
      label: "Number",
      children: (
        <TextField
          name="jersey"
          label="Jersey number"
          inputMode="numeric"
          pattern="[0-9]{1,3}"
          required
        />
      ),
    },
  ];
  return (
    <div className="stack">
      <Wizard
        label="Practice jersey"
        steps={steps}
        finish="Preview jersey"
        onComplete={(data) =>
          setOrder(`${data.get("name")} · ${data.get("jersey")}`)
        }
      />
      <output aria-label="Jersey preview">{order}</output>
    </div>
  );
}
