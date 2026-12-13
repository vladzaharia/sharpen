import { Button, type ChoiceOption, Combobox, Form } from "@sharpen/ui";
import { useRef, useState } from "react";

const channels: ChoiceOption[] = [
  { value: "schedule", label: "#games" },
  { value: "board", label: "#news" },
  { value: "off-ice", label: "#social", disabled: true },
  { value: "captains", label: "#bench" },
];

export default function GamePosts() {
  const [channel, setChannel] = useState("schedule");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const field = useRef<HTMLInputElement>(null);
  return (
    <Form
      className="stack"
      aria-label="Game posts"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        if (data.get("channel") === "board") {
          setError("No permission to post in #news.");
          field.current?.focus();
          return;
        }
        const name = channels.find(
          (row) => row.value === data.get("channel"),
        )?.label;
        if (name) setSaved(`Posts saved for ${name}.`);
      }}
    >
      <Combobox
        label="Channel"
        name="channel"
        required
        ref={field}
        error={error}
        options={channels}
        value={channel}
        onValueChange={(next) => {
          setChannel(next);
          setError("");
          setSaved("");
        }}
      />
      <Combobox
        label="Role to mention"
        name="role"
        empty="None"
        defaultValue="captain"
        options={[
          { value: "captain", label: "Captains" },
          { value: "player", label: "Players" },
          { value: "sub", label: "Subs" },
        ]}
        onValueChange={() => setSaved("")}
      />
      <div className="actions">
        <Button type="submit" variant="primary">
          Save posts
        </Button>
        {saved && <output>{saved}</output>}
      </div>
    </Form>
  );
}
