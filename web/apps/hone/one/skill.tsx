import { ChevronRight, Waypoints } from "lucide-react";
import { relatedSkill } from "../../../../src/training/skills";
import type { Visit } from "../data";
import { FilmStyles } from "../film/styles";
import css from "./skill.css?url";

/** The way from a drill to the skill it is a step of. */
export function SkillWay({
  drill,
  goalie,
  leave,
}: {
  drill: number;
  goalie: boolean;
  leave: (visit: Visit) => void;
}) {
  const skill = relatedSkill(drill, goalie);
  return (
    skill && (
      <>
        <FilmStyles href={css} />
        <button
          type="button"
          className="hone-skill"
          onClick={() => leave({ page: "path", detail: skill.id })}
        >
          <Waypoints aria-hidden />
          {skill.title}
          <ChevronRight aria-hidden />
        </button>
      </>
    )
  );
}
