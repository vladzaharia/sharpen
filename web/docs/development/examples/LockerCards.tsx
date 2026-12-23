import { Button, DescriptionList, KeyValue, Panel } from "@sharpen/ui";
import { MapPin } from "lucide-react";
import { useState } from "react";

const room = {
  color: "var(--accent)",
  fontFamily: "var(--font-display)",
  fontSize: "var(--text-display)",
  fontWeight: "var(--display-weight)",
  fontStretch: "var(--display-width)",
  lineHeight: "var(--leading-tight)",
};
const slots = [
  {
    team: "Sea Lions",
    room: 3,
    arrival: "5:30 PM",
    ice: "6 PM",
    clear: "7:15 PM",
  },
  {
    team: "Ice Owls",
    room: 5,
    arrival: "7 PM",
    ice: "7:30 PM",
    clear: "8:45 PM",
  },
];

export default function LockerCards() {
  const [index, setIndex] = useState(0);
  const slot = slots[index];
  if (!slot) return null;
  return (
    <Panel className="stack">
      <div className="spread">
        <strong>
          <MapPin aria-hidden size={18} /> Harbor Ice, East rink
        </strong>
        <Button onClick={() => setIndex((index + 1) % slots.length)}>
          Next team
        </Button>
      </div>
      <div role="status" aria-atomic="true">
        <strong style={room}>Room {slot.room}</strong>
        <p>{slot.team}</p>
      </div>
      <DescriptionList>
        <KeyValue label="Arrive">{slot.arrival}</KeyValue>
        <KeyValue label="On ice">{slot.ice}</KeyValue>
        <KeyValue label="Clear by">{slot.clear}</KeyValue>
      </DescriptionList>
    </Panel>
  );
}
