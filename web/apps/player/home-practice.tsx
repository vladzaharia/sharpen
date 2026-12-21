import { ChevronRight } from "lucide-react";
import { GOALIE_TRAINING, TRAINING_TITLES } from "../../../src/copy";
import { development } from "../../../src/team/coaching/development";
import { trainingPosition } from "../../../src/team/coaching/practice-reads";
import { groupLabel, previewDrill } from "../../../src/training/practice";
import type { HubData } from "../hone/data";
import { HoneLink } from "../hone/entry";
import { DrillJerseys } from "../hone/lesson/jersey";
import { DrillPreview } from "../hone/lesson/preview";
import { choices, setupCode } from "../hone/training-choice";

export default function Practice({
  data,
  goalie,
}: {
  data: HubData;
  goalie: boolean;
}) {
  const { team, practice } = data;
  const position =
    practice.position ?? (goalie ? "goalie" : trainingPosition(data, false));
  const selection = choices(data, false, position);
  const { plan, self, strength } = practice;
  const planned = !!plan?.drills.length;
  const active = strength?.active;
  const step =
    !planned && !selection.paired && !data.scrimmages?.sessions.length
      ? development(practice, position)?.step
      : undefined;
  const x = step && previewDrill(step.i, step);
  const lead = step && x ? { i: step.i, x } : selection.lead;
  const net = position === "goalie" || lead?.x.goalie;
  return (
    <section className="player-board__section player-board__practice">
      <h2>Practice</h2>
      {lead && (
        <HoneLink
          className="player-board__drill"
          team={team}
          section={lead.i}
          detail={setupCode(lead.x)}
        >
          <DrillJerseys value={{ self: self?.number }}>
            <DrillPreview x={lead.x} className="hp-route" />
          </DrillJerseys>
          <span className="player-board__labels">
            <b>{lead.x.title}</b>
            <span>
              {lead.x.minutes} min ·{" "}
              {groupLabel(lead.x.selectedCount, lead.x.selectedGoalie)}
            </span>
          </span>
          <ChevronRight size={18} aria-hidden />
        </HoneLink>
      )}
      <div className="player-actions">
        <HoneLink
          className="button button--secondary"
          team={team}
          section={planned ? "plan" : net ? "goalies" : "onice"}
        >
          {planned ? "My plan" : net ? GOALIE_TRAINING : TRAINING_TITLES.onice}
        </HoneLink>
        <HoneLink
          className={
            active ? "button button--primary" : "button button--secondary"
          }
          team={team}
          section="away"
          detail={active ? "active" : net ? "goalie" : undefined}
        >
          {active ? "Resume workout" : TRAINING_TITLES.away}
        </HoneLink>
      </div>
    </section>
  );
}
