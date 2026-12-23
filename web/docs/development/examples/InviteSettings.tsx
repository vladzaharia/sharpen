import {
  Button,
  Checkbox,
  CheckboxGroup,
  Fieldset,
  Form,
  RadioGroup,
} from "@sharpen/ui";
import { useState } from "react";

const positions = ["Forward", "Defense", "Goalie"];

export default function InviteSettings() {
  const [picks, setPicks] = useState(["Defense"]);
  const [reminder, setReminder] = useState("unanswered");
  const [saved, setSaved] = useState("");
  const all = picks.length === positions.length;
  return (
    <Form
      className="stack"
      aria-label="Invite settings"
      onChange={() => setSaved("")}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const roles = data.getAll("position");
        setSaved(`Sub invites saved for ${roles.join(", ")}.`);
      }}
    >
      <Fieldset label="Sub invites">
        <Checkbox
          label="All positions"
          checked={all}
          indeterminate={!all && picks.length > 0}
          onCheckedChange={(checked) => setPicks(checked ? positions : [])}
        />
        <CheckboxGroup
          label="Positions"
          hideLabel
          className="check-row-nested"
          name="position"
          required
          options={positions.map((label) => ({ value: label, label }))}
          value={picks}
          onValueChange={setPicks}
        />
      </Fieldset>
      <RadioGroup
        label="Game reminders"
        name="reminders"
        tiles
        value={reminder}
        onValueChange={setReminder}
        options={[
          { value: "all", label: "Every game" },
          { value: "unanswered", label: "If I haven’t replied" },
          { value: "off", label: "Off" },
        ]}
      />
      <div className="actions">
        <Button type="submit" variant="primary">
          Save invites
        </Button>
        {saved && <output>{saved}</output>}
      </div>
    </Form>
  );
}
