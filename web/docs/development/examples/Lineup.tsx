import {
  Button,
  JerseyDisc,
  LineDiagram,
  Sheet,
  TacticalRink,
} from "@sharpen/ui";
import { useState } from "react";

export default function Lineup() {
  const [assigned, setAssigned] = useState(false);
  const [editing, setEditing] = useState(false);
  const wing = { name: "Rowan Lee", number: "18" };

  return (
    <>
      <TacticalRink
        label="Line 1"
        slots={[
          { position: "LW", name: "Jules", number: "7" },
          { position: "C", name: "Kim", number: "20", mine: true },
          {
            position: "RW",
            ...(assigned ? wing : { name: null }),
            onSelect: () => setEditing(true),
          },
          { position: "LD", name: "Alex", number: "2" },
          {
            position: "RD",
            name: "Max",
            number: "5",
            delay: "10 minutes late",
          },
          { position: "G", name: "Cory", number: "31" },
        ]}
      />
      {editing && (
        <Sheet
          title="Right wing"
          onClose={() => setEditing(false)}
          footer={
            <Button
              variant={assigned ? "secondary" : "primary"}
              onClick={() => {
                setAssigned(!assigned);
                setEditing(false);
              }}
            >
              {assigned ? "Clear spot" : "Add to lineup"}
            </Button>
          }
        >
          <div className="spread">
            <div className="actions">
              <JerseyDisc number={wing.number} />
              <strong>{wing.name}</strong>
            </div>
            <div className="actions">
              <LineDiagram position="RW" />
              Line 1
            </div>
          </div>
        </Sheet>
      )}
    </>
  );
}
