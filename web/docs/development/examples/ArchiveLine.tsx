import { Button, NameConfirmation } from "@sharpen/ui";
import { useState } from "react";

export default function ArchiveLine() {
  const [line, assign] = useState("Blue line");
  const [open, show] = useState(false);
  return (
    <div className="actions">
      <p role="status">{line || "No line assigned."}</p>
      <Button onClick={() => (line ? show(true) : assign("Blue line"))}>
        {line ? "Remove line" : "Restore line"}
      </Button>
      {open && (
        <NameConfirmation
          name={line}
          title="Remove line?"
          confirm="Remove"
          onClose={() => show(false)}
          onConfirm={() => {
            assign("");
            show(false);
          }}
        />
      )}
    </div>
  );
}
