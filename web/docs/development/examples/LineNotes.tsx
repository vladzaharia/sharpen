import { Button, Field, Tabs } from "@sharpen/ui";
import { useState } from "react";

export default function LineNotes() {
  const [draft, setDraft] = useState("Kim at center");
  const [saved, setSaved] = useState("");
  const note = draft.trim();
  const canSave = Boolean(note) && note !== saved;

  return (
    <Tabs
      label="Line notes"
      defaultValue="draft"
      items={[
        {
          value: "draft",
          label: "Edit",
          panel: (
            <Field label="Assignment">
              <input
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
              />
            </Field>
          ),
        },
        {
          value: "review",
          label: "Review",
          panel: (
            <div className="spread">
              <p>{note || "No note."}</p>
              <Button
                aria-disabled={!canSave}
                onClick={canSave ? () => setSaved(note) : undefined}
              >
                Save changes
              </Button>
            </div>
          ),
        },
        {
          value: "saved",
          label: "Saved",
          disabled: !saved,
          panel: <p>{saved}</p>,
        },
      ]}
    />
  );
}
