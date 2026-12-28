import type { XY } from "../../../../../src/team/coaching/record/form";
import type { Actor } from "../../../../ice/cast";
import { cloth, inkOnKit, type Skater, sureEnough } from "./seen";

// The record supplies a colour and sometimes a number. Never use a roster
// name, infer an identity, or point a stick at a nearby puck.
export function player(
  one: Skater,
  xy: XY,
  recorded: XY,
  middle: number,
): Actor {
  const { look, known, chosen, moved, id } = one;
  const official = look.kind === "official";
  const goalie = look.kind === "goalie";
  const primary = official ? "#ffffff" : (look.kit ?? cloth(look.color));
  const secondary = inkOnKit(primary) === "#ffffff" ? "#10bea7" : "#153458";
  return {
    role: goalie ? "goalie" : "skater",
    xy,
    path: { id, at: recorded },
    heading:
      one.heading === undefined
        ? Math.min(1, Math.max(0, 0.5 + (recorded[0] - middle) / 32)) * Math.PI
        : (-one.heading * Math.PI) / 180,
    kit: { primary, secondary },
    label: look.number === null || official ? "" : String(look.number),
    chosen,
    moved,
    hollow: known === "hollow",
    worked: known === "worked",
    faint: look.sure < sureEnough,
    official,
    noStick: !goalie && look.kind !== "skater",
  };
}
