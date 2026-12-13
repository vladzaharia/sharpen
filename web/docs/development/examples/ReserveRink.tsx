import { Button, Popconfirm, Popover } from "@sharpen/ui";
import { useState } from "react";

export default function ReserveRink() {
  const [held, hold] = useState(true);
  const [confirm, ask] = useState(false);
  const [preview, show] = useState(false);
  const [door, choose] = useState("Main entrance");
  return (
    <div className="stack">
      <p role="status">
        {held ? "On hold" : "Available"} · {door}
      </p>
      <div className="actions">
        <Popover
          label="Rink 2 entrance"
          openOnHover
          delay={200}
          closeDelay={150}
          open={preview}
          onOpenChange={show}
          align="start"
          trigger={<Button>Rink 2 entrance</Button>}
        >
          <strong>Door C · Bench level</strong>
          <Button
            onClick={() => {
              choose("Door C");
              show(false);
            }}
          >
            Meet here
          </Button>
        </Popover>
        <Popconfirm
          trigger={<Button>{held ? "Release ice" : "Hold ice"}</Button>}
          title={held ? "Release Rink 2?" : "Hold Rink 2?"}
          confirm={held ? "Release" : "Hold"}
          open={confirm}
          onOpenChange={ask}
          onConfirm={() => {
            hold(!held);
            ask(false);
          }}
        />
      </div>
    </div>
  );
}
