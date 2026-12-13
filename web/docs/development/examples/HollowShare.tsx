import {
  Breakdown,
  type BreakdownItem,
  Field,
  Options,
  Segmented,
} from "@sharpen/ui";
import { useState } from "react";

const views = ["bar", "donut", "pie", "list"] as const;
const items: BreakdownItem[] = [
  { label: '1/2"', value: 14 },
  { label: '5/8"', value: 6 },
  { label: '3/4"', value: 2 },
];
const sessions = [
  { id: "all", name: "All sessions", items },
  {
    id: "clinic",
    name: "Goalie clinic",
    items: [{ label: "Custom goalie hollow", value: 3 }],
  },
  { id: "practice", name: "Practice", items: [{ label: '1/2"', value: 0 }] },
  { id: "tryout", name: "Tryouts", items: [] },
];

export default function HollowShare() {
  const [session, setSession] = useState("all");
  const [view, setView] = useState("donut");
  return (
    <div className="stack">
      <Field label="Session">
        <Options
          options={sessions}
          value={session}
          onChange={(e) => setSession(e.target.value)}
        />
      </Field>
      <Segmented
        label="Distribution"
        hideLabel
        value={view}
        onValueChange={setView}
        options={views.map((value) => ({
          value,
          label: value.charAt(0).toUpperCase() + value.slice(1),
        }))}
      />
      <Breakdown
        label="Completed by hollow"
        variant={views.find((v) => v === view)}
        items={sessions.find((s) => s.id === session)?.items ?? []}
        empty="No sharpenings."
      />
    </div>
  );
}
