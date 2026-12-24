import type { ReactNode } from "react";
import { Button } from "../../../../packages/ui/src";
import { MANAGE_FILM, REVIEWS } from "../../../../src/copy";
import { sample } from "../../../../src/team/coaching/practice-reads";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import { skills } from "../../../../src/training/skills";
import { Development } from "../development";
import { Heading } from "../practice/drill";
import practice from "../practice/practice.css?url";
import { useOrigin } from "../return";
import type { ReviewProps } from "../review/model";
import { SkillDetail } from "./ice";
import style from "./learn.css?url";
import { Reports, reportScope } from "./reports";
import { TeamFilm } from "./team-film-page";
import type { Props } from "./types";
import { Video } from "./video";

export function Learn({
  review,
  reviewPositions,
  ...props
}: Props & {
  reviewPositions?: ReactNode;
  review: (
    target: Pick<ReviewProps, "data" | "player" | "game" | "reports">,
  ) => ReactNode;
}) {
  const { data, page, staff, detail, onBack, busy, go } = props;
  const ref = useOrigin(props.origin);
  const skill = skills.find((p) => p.id === detail);
  const plus = data.plus && data.hone;
  const report =
    plus && (page === "findings" || page === "coaching" || page === "goalies")
      ? reportScope(props)
      : undefined;
  const profile = report?.subject;
  const reviews = page === "findings" || page === "goalies";
  // One page for every position, with film and without. Only the team's own film is another.
  if (
    reviews &&
    report &&
    profile?.subject.kind !== "team" &&
    (profile || (!staff && props.filters.subject !== "recordings"))
  ) {
    const { subject, game, topic } = props.filters;
    return review({
      data,
      player:
        profile?.subject.kind === "player" ? profile.subject.id : undefined,
      game,
      reports: {
        positions: reviewPositions,
        picker: report.picker,
        team: report.team,
        goalies: report.goalies,
        readings: profile?.findings ?? [],
        reviews: profile?.reviews ?? [],
        gone: profile
          ? !!game && !sample(profile, game).date
          : !!(game || topic || (subject && subject !== "personal")),
        drill: staff ? undefined : (
          <div className="hone-practice hone-learn">
            <link rel="stylesheet" href={practice} precedence="hone-practice" />
            <link rel="stylesheet" href={style} precedence="hone-learn" />
            <Development {...props} />
          </div>
        ),
      },
    });
  }
  const { game, topic } = props.filters;
  if (
    page === "findings" &&
    report?.key === "recordings" &&
    report.archive &&
    !topic &&
    (!game ||
      data.scrimmages?.sessions.some((s) => scrimmageKey(s.date) === game))
  )
    return (
      <TeamFilm
        props={props}
        title="Team film"
        head={
          (reviewPositions || report.picker) && (
            <>
              {reviewPositions}
              {report.picker}
            </>
          )
        }
      />
    );
  const title = {
    goalies: REVIEWS,
    development: "Skill plan",
    path: skill?.title ?? "Skills",
    findings:
      report &&
      !staff &&
      props.filters.subject === "recordings" &&
      !props.filters.game &&
      !props.filters.topic
        ? "Team film"
        : REVIEWS,
    coaching: "What to practice",
    watch: "Reviewed clips",
  }[page];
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
        <Reports
          {...props}
          scope={report}
          heading={
            reviewPositions ? (
              <div className="hp-stack">
                {heading}
                {reviewPositions}
              </div>
            ) : (
              heading
            )
          }
        />
      ) : page === "watch" && plus ? (
        <Video {...props} heading={heading} />
      ) : (
        heading
      )}
      {page === "development" && plus && !staff && (
        <div className="hone-column">
          <Development {...props} />
        </div>
      )}
      {page === "path" && <SkillDetail {...props} skill={skill} />}
    </div>
  );
}
