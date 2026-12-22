import { development } from "../../../../src/team/coaching/development";
import { trainingPosition } from "../../../../src/team/coaching/practice-reads";
import { groupLabel, previewDrill } from "../../../../src/training/practice";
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
  const selection = choices(data, false, position);
  const planned = !!practice.plan?.drills.length;
  // Before there is film, somebody's own goal says what comes first.
  const step =
    !planned && !selection.paired && !data.scrimmages?.sessions.length
      ? development(practice, position)?.step
      : undefined;
  const x = step && previewDrill(step.i, step);
  const lead = step && x ? { i: step.i, x } : selection.lead;
  return (
    lead && {
      ...lead,
      detail: setupCode(lead.x),
      group: groupLabel(lead.x.selectedCount, lead.x.selectedGoalie),
      planned,
      number: practice.self?.number,
      Picture: DrillPreview,
    }
  );
}
export type LeadDrill = NonNullable<ReturnType<typeof leadDrill>>;
