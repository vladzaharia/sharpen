import { Button, Form, TagField } from "@sharpen/ui";
import { useState } from "react";

export default function DrillTags() {
  const [pinned, save] = useState<string[]>([]);
  return (
    <Form
      className="stack"
      aria-label="Practice board"
      onSubmit={(event) => {
        event.preventDefault();
        save(new FormData(event.currentTarget).getAll("drill").map(String));
      }}
      onReset={() => save([])}
    >
      <TagField
        label="Drills"
        addLabel="Add drill"
        name="drill"
        locked={["Warmup"]}
        defaultValue={["Warmup", "Passing"]}
      />
      <div className="actions">
        <Button type="submit" variant="primary">
          Post drills
        </Button>
        <Button type="reset">Reset board</Button>
      </div>
      <p role="status">{pinned.length ? pinned.join(" · ") : "No post."}</p>
    </Form>
  );
}
