import { Button } from "../../../../packages/ui/src";
import { MANAGE_FILM } from "../../../../src/copy";
import { profiles } from "../../../../src/team/coaching/practice-reads";
import { skills } from "../../../../src/training/skills";
import { ToggleGroup } from "../lesson";
import { Heading } from "../practice/drill";
import practice from "../practice/practice.css?url";
import { useOrigin } from "../return";
import { GoaliePractice, Ice, SkillDetail } from "./ice";
import style from "./learn.css?url";
import { Reports } from "./reports";
import type { Props } from "./types";
import { Video } from "./video";

export function Learn(props: Props) {
  const { data, page, staff, detail, onBack, busy, go } = props;
  const ref = useOrigin(props.origin);
  const skill = skills.find((p) => p.id === detail);
  const title = {
    onice: "On the ice",
    goalies: "Goaltending",
    path: skill?.title ?? "Skills",
    findings: "Findings",
    coaching: "What to practice",
    watch: "Game video",
  }[page];
  const plus = data.plus && data.hone;
  const both =
    page === "goalies" && plus && profiles(data, staff, true).length > 0;
  const net = both && !(props.filters.practice ?? detail === "practice");
  return (
    <div
      className="app-content hone-practice hone-learn"
      ref={ref}
      tabIndex={-1}
    >
      <link rel="stylesheet" href={practice} precedence="hone-practice" />
      <link rel="stylesheet" href={style} precedence="hone-learn" />
      <Heading title={title} back={onBack} busy={busy}>
        {page === "watch" && plus && staff && (
          <Button onClick={() => go("video")}>{MANAGE_FILM}</Button>
        )}
        {page === "onice" && (
          <Button onClick={() => go("plan")}>
            {staff ? "Group plan" : "My plan"}
          </Button>
        )}
      </Heading>
      {page === "onice" && <Ice {...props} />}
      {page === "path" && <SkillDetail {...props} skill={skill} />}
      {both && (
        <ToggleGroup
          label="Goaltending"
          labels={["Findings", "Practice"]}
          active={net ? 0 : 1}
          set={(i) => props.change({ ...props.filters, practice: i === 1 })}
        />
      )}
      {plus && (page === "findings" || page === "coaching" || net) && (
        <Reports {...props} />
      )}
      {page === "goalies" && !net && <GoaliePractice {...props} />}
      {page === "watch" && plus && <Video {...props} />}
    </div>
  );
}
