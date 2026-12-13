import {
  Button,
  clearToasts,
  Field,
  Form,
  Options,
  SelectField,
  TextField,
  toast,
} from "@sharpen/ui";
import { useId, useState } from "react";

export default function RosterEntry() {
  const teamId = useId();
  const [jersey, setJersey] = useState("");
  const [position, setPosition] = useState("Center");

  return (
    <Form
      className="stack"
      aria-label="Roster entry"
      onChange={() => clearToasts("entry")}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        toast(
          `Jersey ${data.get("jersey")} saved for ${position}.`,
          "success",
          "entry",
        );
      }}
    >
      <div className="form-grid">
        <TextField
          label="Jersey number"
          name="jersey"
          value={jersey}
          onChange={(event) => setJersey(event.target.value)}
          inputMode="numeric"
          pattern="[0-9]{1,2}"
          data-invalid="Enter one or two digits."
          required
        />
        <Field label="Team">
          <Options
            id={`team-${teamId}`}
            name="team"
            options={[
              { id: "owls", name: "Ice Owls" },
              { id: "hawks", name: "Fog Hawks" },
            ]}
          />
        </Field>
        <SelectField
          label="Position"
          name="position"
          value={position}
          onValueChange={(next) => {
            clearToasts("entry");
            setPosition(next);
          }}
          options={[
            "Center",
            "Left wing",
            "Right wing",
            "Left defense",
            "Right defense",
            "Goalie",
          ].map((label) => ({ value: label, label }))}
        />
      </div>
      <div className="actions">
        <Button type="submit" variant="primary">
          Save player
        </Button>
      </div>
    </Form>
  );
}
