import { Button, Fault } from "@sharpen/ui";
import { useState } from "react";

export default function FixList() {
  const [fixed, setFixed] = useState(false);

  return (
    <ul>
      <Fault
        tone="error"
        name="Schedule didn't update"
        since="Last good Wed 4:48 PM"
        resolved={fixed && "Up to date"}
        action={<Button onClick={() => setFixed(true)}>Try again</Button>}
      />
    </ul>
  );
}
