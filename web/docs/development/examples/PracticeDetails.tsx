import { Button, InlineEdit, Rating } from "@sharpen/ui";
import { useState } from "react";

const rinks = [
  { id: "north", name: "North rink" },
  { id: "south", name: "South rink" },
];

export default function PracticeDetails() {
  const [coach, setCoach] = useState("Jordan");
  const [rink, setRink] = useState("north");
  const [rating, setRating] = useState<number | null>(null);
  return (
    <div className="stack">
      <InlineEdit
        label="Coach"
        value={coach}
        onCommit={setCoach}
        validate={(name) => (name.trim() ? undefined : "Enter a name.")}
      />
      <InlineEdit
        label="Location"
        options={rinks}
        value={rink}
        onCommit={setRink}
      />
      <div className="inline-form">
        <Rating label="Ice quality" value={rating} onValueChange={setRating} />
        <Button
          variant="quiet"
          aria-disabled={rating === null}
          onClick={rating === null ? undefined : () => setRating(null)}
        >
          Clear rating
        </Button>
      </div>
    </div>
  );
}
