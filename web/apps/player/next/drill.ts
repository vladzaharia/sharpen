import { trainingPosition } from "../../../../src/team/coaching/practice-reads";
import { groupLabel } from "../../../../src/training/practice";
import type { HubData } from "../../hone/data";
import { DrillPreview } from "../../hone/lesson/preview";
import { choices, setupCode } from "../../hone/training-choice";

/** The drill that training itself opens with, from the plan when there is one. The catalogue
 * comes with it, so this file is loaded only when a drill is to be shown. */
export function leadDrill(data: HubData, goalie: boolean) {
  const { practice } = data;
  if (!practice) return null;
  const position =
    practice.position ?? (goalie ? "goalie" : trainingPosition(data, false));
  const lead = choices(data, false, position).lead;
  return (
    lead && {
      ...lead,
      detail: setupCode(lead.x),
      group: groupLabel(lead.x.selectedCount, lead.x.selectedGoalie),
      planned: !!practice.plan?.drills.length,
      number: practice.self?.number,
      Picture: DrillPreview,
    }
  );
}
export type LeadDrill = NonNullable<ReturnType<typeof leadDrill>>;
