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
  const wing = { name: "Moreau", number: "18" };

  return (
    <>
      <TacticalRink
        label="Line 1"
        slots={[
          { position: "LW", name: "Dunlop", number: "7" },
          { position: "C", name: "Hollander", number: "24", mine: true },
          {
            position: "RW",
            ...(assigned ? wing : { name: null }),
            onSelect: () => setEditing(true),
          },
          { position: "LD", name: "Dolo", number: "3" },
          {
            position: "RD",
            name: "Hitch",
            number: "14",
            delay: "10 minutes late",
          },
          { position: "G", name: "Goldberg", number: "33" },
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
