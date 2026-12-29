import { GROUP_PLAN, MY_PLAN, TRAINING_LOG } from "../../../src/copy";
import type { Meaning } from "../../shell/meanings";
import type { HubData, Screen } from "./data";

type Door = {
  name: string;
  sign: Meaning;
  go: [page: Screen, detail?: string];
};
type Wing = { name: "On the ice" | "In goal"; doors: Door[] };

/** The ways to train without Hone+, in the order they are used. */
export function wings(
  { practice }: Pick<HubData, "practice">,
  staff: boolean,
): Wing[] {
  const shared: Door = { name: "Shared plans", sign: "shared", go: ["shared"] };
  const log: Door = { name: TRAINING_LOG, sign: "past", go: ["log"] };
  return [
    {
      name: "On the ice",
      doors: [
        { name: "Drills", sign: "drills", go: ["library"] },
        { name: "Sessions", sign: "calendar", go: ["sessions"] },
        { name: "Basics", sign: "basics", go: ["basics"] },
        { name: staff ? GROUP_PLAN : MY_PLAN, sign: "plan", go: ["plan"] },
        ...(practice.shared.length ? [shared] : []),
        ...(staff ? [] : [log]),
        { name: "OnIce Training", sign: "openIce", go: ["onice"] },
      ],
    },
    {
      name: "In goal",
      doors: [
        { name: "Goalie drills", sign: "goalie", go: ["goalies", "library"] },
        { name: "First saves", sign: "basics", go: ["goalies", "basics"] },
      ],
    },
  ];
}
