import { Button } from "@sharpen/ui";
import { RotateCcw } from "lucide-react";

const stories = {
  bench: "the bench",
  phone: "the private reminder",
  bin: "quiet hours",
  locker: "the locker room",
  faceoff: "puck drop",
  napkin: "the Hone draft",
  net: "the goalie alert",
  board: "the schedule change",
  sharpener: "the sharpening pass",
  zam: "the resurfacer",
  skate: "the rush",
  rink: "the final play",
};
export type Story = keyof typeof stories;

export function Replay({ name }: { name: Story }) {
  const label = `Replay ${stories[name]}`;
  return (
    <Button
      variant="quiet"
      className="interactive ice-replay"
      data-replay=""
      aria-label={label}
      title={label}
    >
      <RotateCcw size={18} aria-hidden />
      <span>Replay</span>
    </Button>
  );
}
