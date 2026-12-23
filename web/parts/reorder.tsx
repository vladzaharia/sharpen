import { useState } from "react";
import { Reorder } from "../../packages/ui/src";
import type { States } from "./main";
import { OnPaints } from "./shared/paints";

const drills = [
  { id: "turns", label: "Tight turns", minutes: 8 },
  { id: "pass", label: "Give and go", minutes: 12 },
  {
    id: "rush",
    label: "Two on one with a late trailer and a second puck",
    minutes: 10,
  },
  { id: "net", label: "Shootout", minutes: 5 },
];

function Plan({ label = "Drills" }: { label?: string }) {
  const [items, setItems] = useState(drills);
  return <Reorder label={label} items={items} onChange={setItems} />;
}
export const states: States = {
  Plan: () => <Plan />,
  "Rows of its own": () => {
    const [items, setItems] = useState(drills);
    return (
      <Reorder label="Minutes" items={items} onChange={setItems}>
        {(drill, index) => (
          <span className="spread">
            <b>
              {index + 1}. {drill.label}
            </b>
            <span className="muted">{drill.minutes} min</span>
          </span>
        )}
      </Reorder>
    );
  },
  Locked: () => (
    <Reorder label="Locked" items={drills} onChange={() => {}} disabled />
  ),
  "No up button": () => (
    <Reorder label="Carried" items={drills} onChange={() => {}} up={false} />
  ),
  "One item": () => (
    <Reorder label="One" items={drills.slice(0, 1)} onChange={() => {}} />
  ),
  "On every paint": () => (
    <OnPaints>
      <Plan />
    </OnPaints>
  ),
};
