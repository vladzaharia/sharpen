import { type BranchOption, Button, Cascader, Form } from "@sharpen/ui";
import { useState } from "react";

const arenas: BranchOption[] = [
  {
    value: "east",
    label: "East",
    children: [
      {
        value: "lake",
        label: "Lakeside",
        children: [
          { value: "north", label: "North" },
          { value: "south", label: "South", disabled: true },
        ],
      },
      {
        value: "park",
        label: "Park",
        children: [{ value: "main", label: "Main" }],
      },
    ],
  },
  {
    value: "west",
    label: "West",
    children: [
      {
        value: "harbour",
        label: "Harbour",
        children: [{ value: "upper", label: "Upper" }],
      },
    ],
  },
];

export default function RinkPath() {
  const [saved, save] = useState("");
  return (
    <Form
      aria-label="Venue"
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        const names = Array.from(
          event.currentTarget.querySelectorAll("select"),
          (field) => field.selectedOptions[0]?.text,
        );
        save(names.join(" · "));
      }}
    >
      <Cascader
        label="Game location"
        name="rink"
        levels={["District", "Arena", "Pad"]}
        options={arenas}
        defaultValue={["east", "lake"]}
        required
      />
      <div className="actions">
        <Button type="submit">Set venue</Button>
      </div>
      <p role="status">{saved || "No venue."}</p>
    </Form>
  );
}
