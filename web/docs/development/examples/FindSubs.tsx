import { CheckboxGroup, SearchField, Toggle } from "@sharpen/ui";
import { useState } from "react";

const subs = [
  { name: "Jo Chen", position: "Wing", available: true },
  { name: "Sam Ortiz", position: "Goalie", available: false },
  { name: "Alex Park", position: "Defense", available: true },
];

export default function FindSubs() {
  const [query, setQuery] = useState("");
  const [available, setAvailable] = useState(false);
  const [roles, setRoles] = useState<string[]>([]);
  const matches = subs.filter(
    (sub) =>
      sub.name.toLowerCase().includes(query.trim().toLowerCase()) &&
      (!available || sub.available) &&
      (!roles.length || roles.includes(sub.position)),
  );
  return (
    <div className="stack">
      <div className="inline-form">
        <SearchField
          label="Player name"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <Toggle pressed={available} onPressedChange={setAvailable}>
          Available only
        </Toggle>
      </div>
      <CheckboxGroup
        label="Positions"
        hideLabel
        name="position"
        options={["Wing", "Center", "Defense", "Goalie"].map((label) => ({
          value: label,
          label,
          disabled: !subs.some((sub) => sub.position === label),
        }))}
        value={roles}
        onValueChange={setRoles}
      />
      <div className="stack" aria-live="polite">
        {matches.map((sub) => (
          <div className="spread" key={sub.name}>
            <strong>{sub.name}</strong>
            <span>{sub.position}</span>
          </div>
        ))}
        {!matches.length && <p>No matching subs.</p>}
      </div>
    </div>
  );
}
