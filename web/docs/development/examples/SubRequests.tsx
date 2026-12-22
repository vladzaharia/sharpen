import { Field, SwitchBlock } from "@sharpen/ui";
import { useState } from "react";

export default function SubRequests() {
  const [on, setOn] = useState(false);
  return (
    <SwitchBlock name="Available to sub" value={on} onChange={setOn}>
      <Field label="Puck drop before">
        <input type="time" name="before" defaultValue="22:00" />
      </Field>
    </SwitchBlock>
  );
}
