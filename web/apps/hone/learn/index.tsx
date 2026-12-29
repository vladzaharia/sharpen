import type { ReactNode } from "react";
import { REVIEWS, SKILL_PLAN } from "../../../../src/copy";
import { sample } from "../../../../src/team/coaching/practice-reads";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import { skills } from "../../../../src/training/skills";
import { SkillPlan } from "../development";
import { Heading } from "../practice/drill";
import practice from "../practice/practice.css?url";
import { useOrigin } from "../return";
import { CLIPS, MINE } from "../review/band";
import { SkillDrill } from "../review/drill";
import type { ReviewProps } from "../review/model";
import { NoFilm } from "./coaching";
import { SkillDetail, SkillPage } from "./ice";
import style from "./learn.css?url";
import { CoachingPage, reportScope } from "./reports";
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
    start: ReviewProps["start"],
  ) => ReactNode;
}) {
  const { data, page, staff, detail, onBack, busy } = props;
  const ref = useOrigin(props.origin);
  const skill = skills.find((p) => p.id === detail);
  const plus = data.plus && data.hone;
  const report =
    plus && (page === "findings" || page === "coaching" || page === "goalies")
      ? reportScope(props)
      : undefined;
  const profile = report?.subject;
  const reviews = page === "findings" || page === "goalies";
  // One page for every position and for the team, with film and without. Only the
  // recordings are another.
  if (
    reviews &&
    report &&
    (profile || (!staff && props.filters.subject !== "recordings"))
  ) {
    const { subject, game, topic } = props.filters;
    return review(
      {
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
          drill: staff
            ? undefined
            : (focus) => <SkillDrill {...props} focus={focus} />,
        },
      },
      profile?.subject.kind === "team" ? "team" : "review",
    );
  }
  if (page === "watch" && plus) return <Video {...props} root={ref} />;
  if (page === "coaching" && report)
    return (
      <CoachingPage
        {...props}
        root={ref}
        scope={report}
        positions={reviewPositions}
      />
    );
  if (page === "development" && plus && !staff)
    return <SkillPlan {...props} root={ref} />;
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
  if (reviews && report)
    return (
      <NoFilm
        head={MINE}
        root={ref}
        props={props}
        choices={
          (reviewPositions || report.picker) && (
            <fieldset className="hl-choices" disabled={busy}>
              {reviewPositions}
              {report.picker}
            </fieldset>
          )
        }
        goalies={report.goalies}
        stale={
          !!(props.filters.subject || props.filters.game || props.filters.topic)
        }
      />
    );
  if (page === "path" && plus && skill)
    return <SkillPage {...props} skill={skill} />;
  const title = {
    goalies: REVIEWS,
    development: SKILL_PLAN,
    path: skill?.title ?? "Skills",
    findings: REVIEWS,
    coaching: "What to practice",
    watch: CLIPS.title,
  }[page];
  return (
    <div
      className="app-content hone-practice hone-learn"
      ref={ref}
      tabIndex={-1}
    >
      <link rel="stylesheet" href={practice} precedence="hone-practice" />
      <link rel="stylesheet" href={style} precedence="hone-learn" />
      <Heading title={title} back={onBack} busy={busy} />
      {page === "path" && <SkillDetail {...props} skill={skill} />}
    </div>
  );
}
