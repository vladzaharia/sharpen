import { ActionBar, type ActionItem } from "@sharpen/ui";
import { useId, useState } from "react";

const equipment = ["Pucks", "Cones", "Sticks", "Towels", "Bottles"];

export default function GearCount() {
  const summary = useId();
  const [bag, setBag] = useState<Record<string, number>>({});
  const items: ActionItem[] = equipment.map((name) => ({
    id: name,
    label: name,
    onSelect: () => setBag({ ...bag, [name]: (bag[name] ?? 0) + 1 }),
  }));
  const packed = Object.entries(bag).map(
    ([name, count]) => `${name} · ${count}`,
  );
  return (
    <div className="stack">
      <ActionBar
        label="Pack equipment"
        items={[
          ...items,
          { id: "summary", label: "Packed totals", href: `#${summary}` },
          {
            id: "clear",
            label: "Empty bag",
            disabled: !packed.length,
            onSelect: () => setBag({}),
          },
        ]}
        maxVisible={4}
        overflowLabel="More gear"
      />
      <p id={summary} tabIndex={-1} role="status">
        {packed.join(", ") || "Nothing packed."}
      </p>
    </div>
  );
}
