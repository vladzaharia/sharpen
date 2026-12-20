import { Button } from "../../../../packages/ui/src";
import { MANAGE_FILM } from "../../../../src/copy";
import { skills } from "../../../../src/training/skills";
import { Heading } from "../practice/drill";
import practice from "../practice/practice.css?url";
import { useOrigin } from "../return";
import { SkillDetail } from "./ice";
import style from "./learn.css?url";
import { Reports } from "./reports";
import type { Props } from "./types";
import { Video } from "./video";

export function Learn(props: Props) {
  const { data, page, staff, detail, onBack, busy, go } = props;
  const ref = useOrigin(props.origin);
  const skill = skills.find((p) => p.id === detail);
  const title = {
    goalies: "Goalie review",
    path: skill?.title ?? "Skills",
    findings: "Findings",
    coaching: "What to practice",
    watch: "Reviewed clips",
  }[page];
  const plus = data.plus && data.hone;
  const report =
    plus && (page === "findings" || page === "coaching" || page === "goalies");
  const heading = (
    <Heading title={title} back={onBack} busy={busy}>
      {page === "watch" && plus && staff && (
        <Button onClick={() => go("video")}>{MANAGE_FILM}</Button>
      )}
    </Heading>
  );
  return (
    <div
      className="app-content hone-practice hone-learn"
      ref={ref}
      tabIndex={-1}
    >
      <link rel="stylesheet" href={practice} precedence="hone-practice" />
      <link rel="stylesheet" href={style} precedence="hone-learn" />
      {report ? (
        <Reports {...props} heading={heading} />
      ) : page === "watch" && plus ? (
        <Video {...props} heading={heading} />
      ) : (
        heading
      )}
      {page === "path" && <SkillDetail {...props} skill={skill} />}
    </div>
  );
}
