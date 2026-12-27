import { ArrowRight, Play } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import {
  Button,
  Empty,
  Field,
  ListRow,
  Meter,
  Options,
  Panel,
  RowList,
  SelectField,
} from "../../../../packages/ui/src";
import { MANAGE_FILM } from "../../../../src/copy";
import {
  exampleFor,
  type PracticeSubject,
  profileKey,
  profiles,
  sample,
} from "../../../../src/team/coaching/practice-reads";
import { count, roleOf, unitOf } from "../../../../src/team/coaching/reads";
import { reviewHistory } from "../../../../src/team/coaching/review-summary";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import { linkedSession } from "../../../../src/team/coaching/skating-review";
import { type Finding, topics } from "../../../../src/team/coaching/topics";
import type { Recap } from "../../../../src/team/coaching/view";
import { previewDrill } from "../../../../src/training/practice";
import { relatedSkill } from "../../../../src/training/skills";
import { goaliePace } from "../../../../src/training/summary";
import { plural } from "../../../team/format";
import { sampleScope } from "../card";
import { clubDates, clubDay } from "../club-zone";
import { iceTime } from "../data";
import { personalIce } from "../ice/model";
import { opportunityFor } from "../learning";
import { DrillPreview } from "../lesson/preview";
import { coachingSetup } from "../training-choice";
import { Bare, Coaching, NoFilm } from "./coaching";
import { FilmCoaching } from "./film-coaching";
import { Choose } from "./frame";
import { SkillLinks } from "./ice";
import { Recordings } from "./recordings";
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

function Observation({
  f,
  selection,
  expanded,
}: {
  f: Finding;
  selection: Selection;
  expanded?: boolean;
}) {
  const {
    subject,
    date,
    props: { examples, go },
  } = selection;
  const topic = topics[f.key];
  const moment = exampleFor(f);
  const card = opportunityFor(selection.props.data, subject, f.key, date?.id);
  const link = { name: "film", key: f.key, subject } as const;
  const skill = !expanded && relatedSkill(topic.drill, roleOf(f) === "goalie");
  // Repeated controls need a stable name when the player returns from film.
  const action = (name: string) =>
    selection.findings.length > 1 ? `${name} · ${topic.name}` : undefined;
  return (
    <div className="hl-reading">
      <Meter label={topic.name} value={f.hits} max={f.seen} />
      <p>{topic.observed}</p>
      <span className="hone-meta">
        {[`${count(f)} ${unitOf(f.key, f.seen)}`, sampleScope(f, !date)]
          .filter(Boolean)
          .join(" · ")}
      </span>
      <div className="hp-actions">
        {moment && (
          <Button
            aria-label={action("Watch clip")}
            onClick={() => examples({ ...link, ...moment })}
          >
            <Play size={16} aria-hidden />
            Watch clip
          </Button>
        )}
        <Button
          aria-label={action("History")}
          onClick={() => examples({ ...link, game: date?.id })}
        >
          History
        </Button>
        {card && (
          <Button
            aria-label={action("Practice from film")}
            onClick={() => go("focus", card.id)}
          >
            Practice from film
          </Button>
        )}
        {skill && (
          <Button
            variant="quiet"
            aria-label={action(skill.title)}
            onClick={() => go("path", skill.id)}
          >
            {skill.title}
            <ArrowRight size={16} aria-hidden />
          </Button>
        )}
      </div>
    </div>
  );
}

/** With one finding, show the authorized game breakdown and give its skill
 * progression the adjacent column. No film is requested until a press. */
function SingleFinding({ f, selection }: { f: Finding; selection: Selection }) {
  const {
    subject,
    date,
    props: { data, go, examples },
  } = selection;
  const skill = relatedSkill(topics[f.key].drill, roleOf(f) === "goalie");
  const games =
    !date && f.games.length > 1
      ? [...f.games].sort((a, b) => b.at - a.at).slice(0, 4)
      : [];
  const when = clubDates(games.map((g) => g.at));
  return (
    <div className={skill ? "hp-columns" : "hp-stack"}>
      <div className="hp-stack">
        <Panel>
          <Observation f={f} selection={selection} expanded />
        </Panel>
        {games.length > 0 && (
          <section className="hp-stack hp-sessions">
            <h2>By game</h2>
            <RowList label="By game" cells={{ lead: true, last: true }}>
              {games.map((g) => (
                <ListRow
                  key={g.id}
                  item={g.id}
                  lead={<strong className="hl-timestamp">{count(g)}</strong>}
                  name={g.title}
                  meta={when(g.at)}
                  open={
                    <button
                      type="button"
                      aria-label={`${when(g.at)} · ${g.title} · ${count(g)}`}
                      onClick={() =>
                        examples({
                          name: "film",
                          key: f.key,
                          subject,
                          game: g.id,
                        })
                      }
                    />
                  }
                />
              ))}
            </RowList>
          </section>
        )}
      </div>
      {skill && (
        <section className="hp-stack hp-sessions">
          <div className="hp-line">
            <h2>Practice</h2>
            <Button variant="quiet" onClick={() => go("path", skill.id)}>
              {skill.title}
              <ArrowRight size={16} aria-hidden />
            </Button>
          </div>
          <SkillLinks
            go={go}
            skill={skill}
            plus={!selection.props.staff && data.hone && data.plus}
          />
        </section>
      )}
    </div>
  );
}

function Readings({ selection }: { selection: Selection }) {
  const { findings, recap } = selection;
  return (
    <section className="hp-stack hp-sessions">
      <div className="hp-line">
        <h2>{plural(findings.length, "finding")}</h2>
        <div className="hp-actions hl-review">
          <ReviewLink {...selection} />
        </div>
      </div>
      {findings.length === 1 && findings[0] ? (
        <SingleFinding f={findings[0]} selection={selection} />
      ) : findings.length ? (
        <div className="hp-history">
          {findings.map((f) => (
            <Observation key={f.key} f={f} selection={selection} />
          ))}
        </div>
      ) : (
        recap && <RecapFocus recap={recap} selection={selection} />
      )}
    </section>
  );
}

function Lesson({
  i,
  detail,
  title,
  cue,
  caption,
  measure,
  selection,
}: {
  i: number;
  detail: string;
  title: string;
  cue: string;
  caption: string;
  measure?: string;
  selection: Selection;
}) {
  const {
    subject,
    props: { go, data },
  } = selection;
  const net = detail.endsWith("g");
  const x = previewDrill(i, { count: Number(detail[0]), net });
  const path = relatedSkill(i, net);
  const card =
    subject.kind === "personal" &&
    data.learning?.cards.find(
      (c) =>
        c.source === "report" && c.samples[0]?.game === selection.recap?.gameId,
    );
  if (!x) return null;
  return (
    <div className="hp-columns">
      <Panel className="hl-session">
        <div className="hl-heading">
          <div>
            <h2>{title}</h2>
            {caption && <span className="hone-meta">{caption}</span>}
          </div>
        </div>
        <p>{cue}</p>
        <div className="hone-exercise">
          <DrillPreview x={x} className="hone-rink-map" />
          <div>
            <h3>{x.title}</h3>
            <span className="hp-meta">
              {[`${x.minutes} min`, x.players, net && goaliePace(i)]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>
        </div>
        <p>{measure ?? x.target}</p>
        <div className="hp-actions">
          <Button variant="primary" onClick={() => go(i, detail)}>
            Open drill
          </Button>
          {card && (
            <Button onClick={() => go("focus", card.id)}>
              {selection.props.staff ? "Game focus" : "My focus"}
            </Button>
          )}
        </div>
      </Panel>
      {path && (
        <section className="hp-stack">
          <h2>{path.title}</h2>
          <p>{path.cue}</p>
          <SkillLinks
            skill={path}
            current={i + detail}
            go={go}
            plus={!selection.props.staff && data.plus}
          />
        </section>
      )}
    </div>
  );
}

function RecapFocus({
  recap: r,
  selection,
}: {
  recap: Recap;
  selection: Selection;
}) {
  const detail = coachingSetup(r.drill);
  if (!detail) return null;
  return (
    <Lesson
      i={r.drill}
      detail={detail}
      selection={selection}
      title={r.title}
      cue={r.plan.strength}
      measure={r.plan.measure}
      caption={`${clubDay(r.startsAt)} · ${iceTime(r)}`}
    />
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
  const key =
    filters.subject ?? (onlyFilm && staff ? "recordings" : options[0]?.id);
  const subject = all.find((p) => profileKey(p) === key);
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
    name: compact ? when(d.at) : `${when(d.at)} · ${d.title}`,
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
      dates.length > 0 && footage("All dates", dates, profileKey(subject)),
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
            All dates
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

export function Reports({
  heading,
  scope,
  ...props
}: Props & {
  heading: ReactNode;
  scope: ReturnType<typeof reportScope>;
}) {
  const { data, staff, go, filters, change, page, busy } = props;
  const { key, archive, subject, goalies, picker } = scope;
  if (!data.hone || !data.plus) return heading;
  if (archive && key === "recordings" && !filters.game && !filters.topic) {
    return (
      <>
        <div className="hl-report-head">
          {heading}
          <div className="hp-fields hl-filters">{picker}</div>
        </div>
        <Recordings props={props} />
      </>
    );
  }
  if (!subject) {
    const stale = filters.subject || filters.game || filters.topic;
    return (
      <>
        {heading}
        <Empty
          action={
            stale ? (
              <Button disabled={busy} onClick={() => change({})}>
                Show reviews
              </Button>
            ) : (
              <Button
                disabled={busy}
                onClick={() =>
                  go(goalies ? "goalies" : staff ? "video" : "onice")
                }
              >
                {goalies ? "Goalies" : staff ? MANAGE_FILM : "OnIce"}
              </Button>
            )
          }
        >
          {stale
            ? "Film not found"
            : goalies
              ? "No goalie footage reviewed."
              : "No observations yet."}
        </Empty>
      </>
    );
  }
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
  const session =
    !findings.length && !goalies && recap
      ? linkedSession(props, recap)
      : undefined;
  return (
    <>
      <div
        className={
          page === "goalies" ? "hl-report-head hl-net" : "hl-report-head"
        }
      >
        {heading}
        <div className="hp-fields hl-filters">
          {picker ||
            (subject.subject.kind !== "personal" && (
              <strong>{subject.label}</strong>
            ))}
          {dates.length > 0 && (
            <Field label="Footage">
              <Options
                disabled={busy}
                options={footageOptions(dates)}
                value={date?.id ?? ""}
                empty="All dates"
                onChange={(e) =>
                  change({
                    subject: profileKey(subject),
                    game: e.currentTarget.value || undefined,
                  })
                }
              />
            </Field>
          )}
        </div>
      </div>
      {(filters.game && !date) || (filters.topic && !findings.length) ? (
        <Empty
          action={
            <Button
              disabled={busy}
              onClick={() => change({ subject: profileKey(subject) })}
            >
              All dates
            </Button>
          }
        >
          Film not found
        </Empty>
      ) : session && recap ? (
        <Recordings
          props={props}
          session={session}
          reviews={date ? [recap] : subject.reviews}
          history={
            !date && archive
              ? subject.reviews
                  .flatMap((r) => linkedSession(props, r) ?? [])
                  .sort((a, b) => b.startsAt - a.startsAt)
              : undefined
          }
          review={<ReviewLink {...selection} date={date} />}
          fallback={<RecapFocus recap={recap} selection={selection} />}
        />
      ) : !findings.length && !recap ? (
        <Empty>{date ? "Nothing from this game yet" : "Nothing yet"}</Empty>
      ) : (
        <Readings selection={selection} />
      )}
    </>
  );
}
