import {
  Button,
  Form,
  InputGroup,
  NumberField,
  Segmented,
  TextArea,
  TextField,
} from "@sharpen/ui";
import { Clock } from "lucide-react";
import { useState } from "react";

export default function IceTime() {
  const [saved, setSaved] = useState("");
  const [limit, setLimit] = useState("12");
  return (
    <Form
      className="stack"
      aria-label="Ice time"
      onChange={() => setSaved("")}
      onReset={() => {
        setLimit("12");
        setSaved("");
      }}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        setSaved(
          `${data.get("kind")} at ${data.get("start")} · ${data.get("length")} min · ${limit} skaters`,
        );
      }}
    >
      <Segmented
        label="Event"
        name="kind"
        defaultValue="Practice"
        options={[
          { value: "Practice", label: "Practice" },
          { value: "Scrimmage", label: "Scrimmage" },
        ]}
      />
      <div className="form-grid">
        <TextField
          label="Start"
          type="time"
          name="start"
          defaultValue="19:00"
          required
        />
        <InputGroup
          label="Duration"
          start={<Clock size={18} aria-hidden />}
          end="min"
        >
          <input
            name="length"
            inputMode="numeric"
            pattern="[1-9][0-9]{0,2}"
            defaultValue="60"
            required
          />
        </InputGroup>
        <NumberField
          label="Skaters"
          name="limit"
          min={2}
          max={24}
          step={2}
          required
          inputMode="numeric"
          value={limit}
          onChange={(event) => setLimit(event.target.value)}
        />
      </div>
      <TextArea
        label="Note to players"
        name="note"
        rows={2}
        maxLength={300}
        grow
      />
      <div className="actions">
        <Button type="submit" variant="primary">
          Save ice time
        </Button>
        <Button type="reset" variant="quiet">
          Reset draft
        </Button>
      </div>
      {saved && <output>{saved}</output>}
    </Form>
  );
}
