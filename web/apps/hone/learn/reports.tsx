import { ArrowRight } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import {
  Button,
  Field,
  Options,
  SelectField,
} from "../../../../packages/ui/src";
import { ALL_DATES } from "../../../../src/copy";
import {
  type PracticeSubject,
  profileKey,
  profiles,
  sample,
} from "../../../../src/team/coaching/practice-reads";
import { reviewHistory } from "../../../../src/team/coaching/review-summary";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import { linkedSession } from "../../../../src/team/coaching/skating-review";
import { clubDates } from "../club-zone";
import { subjectKey } from "../date/model";
import { personalIce } from "../ice/model";
import { Bare, Coaching, NoFilm } from "./coaching";
import { FilmCoaching } from "./film-coaching";
import { Choose } from "./frame";
import type { Props } from "./types";

type Selection = ReturnType<typeof sample> & {
  subject: PracticeSubject;
  props: Props;
};
export function ReviewLink({ props, subject, date }: Selection) {
  const { go, busy } = props;
  if (subject.kind === "team")
    return (
      <Button
        disabled={busy}
        variant="quiet"
        onClick={() => go("team", date?.id)}
      >
        Reviews
        <ArrowRight size={16} aria-hidden />
      </Button>
    );
  const player = subject.kind === "player" ? subject.id : undefined;
  return (
    <Button
      variant="quiet"
      disabled={busy}
      onClick={() => go("review", date?.id, player)}
    >
      Reviews
      <ArrowRight size={16} aria-hidden />
    </Button>
  );
}

export function reportScope(props: Props) {
  const { data, staff, filters, change, page, detail, busy } = props;
  const goalies =
    page === "goalies" ||
    detail === "goalie" ||
    (!staff && data.practice.position === "goalie");
  const reviews = reviewHistory(data, staff);
  const all = profiles({ ...data, reviews }, staff, goalies);
  const personal = !staff && !goalies && page === "findings";
  if (
    personal &&
    !all.some((p) => p.subject.kind === "personal") &&
    personalIce(data.replays).length
  ) {
    all.unshift({
      subject: { kind: "personal" },
      label: "My open ice",
      findings: [],
      reviews: [],
    });
  }
  // Archive recaps create player profiles before there are any reviewed
  // decisions. Keep a team view for Rally and all dates accessible in Stride.
  const onlyFilm =
    !goalies &&
    !!(data.scrimmages?.sessions.length || data.replays?.length) &&
    all.every(
      (p) =>
        !p.findings.length &&
        p.reviews.every((r) => r.gameId.startsWith("scrimmage-")),
    );
  const options = all.map((p) => ({ id: profileKey(p), name: p.label }));
  const archive =
    onlyFilm ||
    (!goalies &&
      !!data.scrimmages?.sessions.some(
        (s) => page === "findings" || s.observations?.length,
      ));
  if (archive)
    options.push({
      id: "recordings",
      name: onlyFilm ? data.name : "Scrimmage reviews",
    });
  const asked =
    filters.subject ?? (onlyFilm && staff ? "recordings" : options[0]?.id);
  // A page of a player leads here by the key that stands in an address.
  const subject = all.find(
    (p) =>
      profileKey(p) === asked ||
      (p.subject.kind === "player" && subjectKey(p.subject) === asked),
  );
  const key = subject ? profileKey(subject) : asked;
  const team = personal
    ? options.find((o) => o.id !== "personal")?.id
    : undefined;
  const picker =
    !personal &&
    options.length > 1 &&
    (staff ? (
      <SelectField
        label="Team or player"
        disabled={busy}
        value={key ?? ""}
        options={options.map((o) => ({ value: o.id, label: o.name }))}
        onValueChange={(subject) => change({ subject })}
      />
    ) : (
      <Field label="Review">
        <Options
          options={options}
          disabled={busy}
          value={key}
          onChange={(e) => change({ subject: e.currentTarget.value })}
        />
      </Field>
    ));
  return { key, archive, subject, goalies, options, picker, team };
}

// Don't truncate the date picker with the same opponent on every row.
function footageOptions(dates: { id: string; at: number; title: string }[]) {
  const when = clubDates(dates.map((d) => d.at));
  const compact =
    dates.length > 1 && dates.every((d) => d.title === dates[0]?.title);
  return dates.map((d) => ({
    id: d.id,
    name: compact ? when(d.at) : `${when(d.at)}, ${d.title}`,
  }));
}

/** What to practice: the habit that film shows, or a drill to start with. */
export function CoachingPage({
  scope,
  positions,
  root,
  ...props
}: Props & {
  scope: ReturnType<typeof reportScope>;
  positions?: ReactNode;
  root?: RefObject<HTMLDivElement | null>;
}) {
  const { data, staff, filters, change, busy } = props;
  const { key, archive, subject, goalies, options } = scope;
  const sessions = data.scrimmages?.sessions ?? [];
  const footage = (
    none: string,
    list: { id: string; at: number; title: string }[],
    subject = key,
  ) => (
    <Choose
      label="Footage"
      busy={busy}
      options={[{ id: "", name: none }, ...footageOptions(list)]}
      value={filters.game ?? ""}
      onPick={(game) => change({ subject, game: game || undefined })}
    />
  );
  const choices = (dates?: ReactNode) =>
    (positions || options.length > 1 || dates) && (
      <fieldset className="hl-choices" disabled={busy}>
        {positions}
        {options.length > 1 && (
          <Choose
            label={staff ? "Team or player" : "Review"}
            busy={busy}
            options={options}
            value={key ?? ""}
            onPick={(subject) => change({ subject })}
          />
        )}
        {dates}
      </fieldset>
    );
  const dated = sessions.find((s) => scrimmageKey(s.date) === filters.game);
  if (
    archive &&
    key === "recordings" &&
    (!filters.game || dated) &&
    !filters.topic
  )
    return (
      <FilmCoaching
        root={root}
        props={props}
        session={dated}
        choices={choices(
          sessions.length > 1 &&
            footage(
              "Suggested",
              sessions.map((s) => ({
                id: scrimmageKey(s.date),
                at: s.startsAt,
                title: s.opponent,
              })),
            ),
        )}
      />
    );
  if (!subject)
    return (
      <NoFilm
        root={root}
        props={props}
        choices={choices()}
        goalies={goalies}
        stale={!!(filters.subject || filters.game || filters.topic)}
      />
    );
  const result = sample(subject, filters.game);
  const { dates, date, findings, recap } = result;
  const selection = {
    ...result,
    subject:
      subject.subject.kind === "team"
        ? { kind: "team" as const, group: true as const }
        : subject.subject,
    props,
  };
  const page = {
    root,
    choices: choices(
      dates.length > 0 && footage(ALL_DATES, dates, profileKey(subject)),
    ),
  };
  if ((filters.game && !date) || (filters.topic && !findings.length))
    return (
      <Bare
        {...page}
        props={props}
        says="Film not found"
        action={
          <Button
            variant="primary"
            size="big"
            wide
            disabled={busy}
            onClick={() => change({ subject: profileKey(subject) })}
          >
            {ALL_DATES}
          </Button>
        }
      />
    );
  const session =
    !findings.length && !goalies && recap
      ? linkedSession(props, recap)
      : undefined;
  if (session && recap)
    return (
      <FilmCoaching
        {...page}
        props={props}
        session={session}
        recap={{ recap, selection }}
        reviews={date ? [recap] : subject.reviews}
        history={
          date
            ? undefined
            : subject.reviews
                .flatMap((r) => linkedSession(props, r) ?? [])
                .sort((a, b) => b.startsAt - a.startsAt)
        }
        review={<ReviewLink {...selection} date={date} />}
      />
    );
  return <Coaching {...page} selection={selection} />;
}
