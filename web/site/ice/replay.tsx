import { Button } from "@sharpen/ui";
import { Pause, Play, RotateCcw } from "lucide-react";
import { ICE_OWLS, player, SUB_GOALIES } from "../../../src/review/cast.ts";

const stories = {
  bench: "the bench",
  setup: "setup",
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

export function Replay({
  name,
  hero = false,
}: {
  name: Story;
  hero?: boolean;
}) {
  const nameForControl = stories[name];
  const label = `Replay ${nameForControl}`;
  const transport = (
    <div className="interactive ice-transport">
      <Button
        variant="quiet"
        className="ice-pause"
        data-pause={nameForControl}
        aria-label={`Pause ${nameForControl}`}
        disabled
      >
        <Pause size={18} aria-hidden />
        <Play size={18} aria-hidden />
      </Button>
      <Button
        variant="quiet"
        className={hero ? "replay-hero" : "ice-replay"}
        data-replay=""
        data-setup={name === "setup" ? "" : undefined}
        aria-label={label}
        title={label}
      >
        <RotateCcw size={18} aria-hidden />
        <span>Replay</span>
      </Button>
    </div>
  );
  if (name !== "net") return transport;
  return (
    <div className="ice-actions interactive">
      <GoalieAction />
      {transport}
    </div>
  );
}

const starter = player(ICE_OWLS, "Goldberg").name;
const sub = player(SUB_GOALIES, "Gaffney").name;

export const backup = [
  [
    "8:52",
    `${starter} can’t play`,
    "Invited",
    `${sub} has until 9 PM to answer in Discord or Stride. Invitations close 30 minutes before the game.`,
    `Try ${sub}’s reply`,
  ],
  [
    "8:54",
    `${sub} accepts`,
    "Not placed",
    `${sub} takes the spot. The Captain still needs to place them in goal and update the published lineup.`,
    `Place ${sub} in goal`,
  ],
  [
    "8:57",
    `${sub}’s in goal`,
    "In goal",
    `The Captain updates the lineup in Rally. When ${sub} arrives, the Captain marks them present in Roll call.`,
    "Start over",
  ],
] as const;

function GoalieAction() {
  return (
    <Button className="interactive" variant="primary" data-next="">
      {backup.map((step, index) => (
        <span key={step[0]} aria-hidden={index !== 0}>
          {step[4]}
        </span>
      ))}
    </Button>
  );
}
