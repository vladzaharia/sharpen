import { ActionList, FloatingActions } from "@sharpen/ui";
import { useState } from "react";

const choices = ["Passing", "Breakouts", "Faceoffs"];

export default function DrillQueue() {
  const [drills, setDrills] = useState(["Warm-up", "Edge work", "Sprints"]);
  const [current, start] = useState("");
  return (
    <div className="stack">
      <p role="status">
        {current ? `Now skating · ${current}` : "Practice hasn’t started."}
      </p>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr) auto",
          gap: 12,
          maxInlineSize: "28rem",
        }}
      >
        <ActionList
          label="Start a drill"
          items={drills.map((name) => ({
            id: name,
            label: name,
            onSelect: () => start(name),
          }))}
        />
        <FloatingActions
          label="Add drill"
          items={choices.map((name) => ({
            id: name,
            label: name,
            disabled: drills.includes(name),
            onSelect: () => setDrills([...drills, name]),
          }))}
        />
      </div>
    </div>
  );
}
