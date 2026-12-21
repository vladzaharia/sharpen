import { ArrowRight, Play } from "lucide-react";
import type { ReactNode } from "react";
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
import { MANAGE_FILM, UPLOAD_GOALIE_CLIP } from "../../../../src/copy";
import {
  exampleFor,
  lessons,
  type PracticeSubject,
  profileKey,
  profiles,
  recordingDates,
  sample,
} from "../../../../src/team/coaching/practice-reads";
import { count, roleOf } from "../../../../src/team/coaching/reads";
import { reviewHistory } from "../../../../src/team/coaching/review-summary";
import { scrimmageKey } from "../../../../src/team/coaching/scrimmage-types";
import { linkedSession } from "../../../../src/team/coaching/skating-review";
import { type Finding, topics } from "../../../../src/team/coaching/topics";
import type { Recap } from "../../../../src/team/coaching/view";
import { previewDrill } from "../../../../src/training/practice";
import { relatedSkill } from "../../../../src/training/skills";
import { goaliePace } from "../../../../src/training/summary";
import { dayLabel, plural } from "../../../team/format";
import { sampleScope } from "../card";
import { iceTime } from "../data";
import { Development } from "../development";
import { personalIce } from "../ice/model";
import { opportunityFor } from "../learning";
import { DrillPreview } from "../lesson/preview";
import { coachingSetup } from "../training-choice";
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
        Team findings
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
      {player ? "Player review" : "My review"}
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
        {[sampleScope(f, !date), topic.denom].filter(Boolean).join(" · ")}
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
  const when = recordingDates(games.map((g) => g.at));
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
                  lead={<strong className="hl-timestamp">{count(g)}</strong>}
                  name={g.title}
                  meta={[when(g.at), g.unclear ? `${g.unclear} unclear` : ""]
                    .filter(Boolean)
                    .join(" · ")}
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
  f,
}: {
  i: number;
  detail: string;
  title: ReactNode;
  cue: string;
  caption: string;
  measure?: string;
  selection: Selection;
  f?: Finding;
}) {
  const {
    subject,
    date,
    props: { go, examples, data },
  } = selection;
  const net = detail.endsWith("g");
  const x = previewDrill(i, { count: Number(detail[0]), net });
  const path = relatedSkill(i, net);
  const moment = f && exampleFor(f);
  const card = f
    ? opportunityFor(data, subject, f.key, date?.id)
    : subject.kind === "personal" &&
      data.learning?.cards.find(
        (c) =>
          c.source === "report" &&
          c.samples[0]?.game === selection.recap?.gameId,
      );
  if (!x) return null;
  return (
    <div className="hp-columns">
      <Panel className="hl-session">
        <div className="hl-heading">
          <div>
            {typeof title === "string" ? <h2>{title}</h2> : title}
            {caption && <span className="hone-meta">{caption}</span>}
          </div>
          {f && <strong>{count(f)}</strong>}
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
          {f && (
            <Button
              onClick={() =>
                examples({
                  name: "film",
                  subject,
                  key: f.key,
                  game: date?.id,
                  ...moment,
                })
              }
            >
              {moment ? "Watch clip" : "History"}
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
      caption={`${dayLabel(r.startsAt)} · ${iceTime(r)}`}
    />
  );
}
function Coaching({ selection }: { selection: Selection }) {
  const {
    findings,
    recap,
    date,
    props: { change, filters },
  } = selection;
  const picks = lessons(findings);
  const pick = picks.find(({ f }) => f.key === filters.topic) ?? picks[0];
  if (!pick)
    return (
      recap && (
        <>
          <div className="hp-line">
            <h2>From game film</h2>
            <ReviewLink {...selection} />
          </div>
          <RecapFocus selection={selection} recap={recap} />
        </>
      )
    );
  const { f, setup, missed } = pick;
  const topic = topics[f.key];
  return (
    <>
      <div className="hp-line">
        <h2>{missed > 0 ? "Next adjustment" : "Repeat"}</h2>
        <ReviewLink {...selection} />
      </div>
      <Lesson
        i={setup.i}
        detail={setup.detail}
        selection={selection}
        title={
          picks.length > 1 ? (
            <Field label="Focus">
              <Options
                options={picks.map((item) => ({
                  id: item.f.key,
                  name: topics[item.f.key].name,
                }))}
                value={f.key}
                onChange={(e) =>
                  change({ ...filters, topic: e.currentTarget.value })
                }
              />
            </Field>
          ) : (
            topic.name
          )
        }
        cue={topic.action}
        caption={sampleScope(f, !date)}
        f={f}
      />
    </>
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
    (staff && page !== "coaching" ? (
      <SelectField
        label="Team or player"
        disabled={busy}
        value={key ?? ""}
        options={options.map((o) => ({ value: o.id, label: o.name }))}
        onValueChange={(subject) => change({ subject })}
      />
    ) : (
      <Field label={staff ? "Team or player" : "Review"}>
        <Options
          options={options}
          disabled={busy}
          value={key}
          onChange={(e) => change({ subject: e.currentTarget.value })}
        />
      </Field>
    ));
  return { key, archive, subject, goalies, picker, team };
}

// Don't truncate the date picker with the same opponent on every row.
function footageOptions(dates: { id: string; at: number; title: string }[]) {
  const when = recordingDates(dates.map((d) => d.at));
  const compact =
    dates.length > 1 && dates.every((d) => d.title === dates[0]?.title);
  return dates.map((d) => ({
    id: d.id,
    name: compact ? when(d.at) : `${when(d.at)} · ${d.title}`,
  }));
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
  const sessions = data.scrimmages?.sessions ?? [];
  const coaching = page === "coaching";
  const dated =
    coaching && sessions.find((s) => scrimmageKey(s.date) === filters.game);
  if (
    archive &&
    key === "recordings" &&
    (!filters.game || dated) &&
    !filters.topic
  ) {
    return (
      <>
        <div className="hl-report-head">
          {heading}
          <div className="hp-fields hl-filters">
            {picker}
            {coaching && sessions.length > 1 && (
              <Field label="Footage">
                <Options
                  disabled={busy}
                  value={filters.game ?? ""}
                  empty="Suggested"
                  options={footageOptions(
                    sessions.map((s) => ({
                      id: scrimmageKey(s.date),
                      at: s.startsAt,
                      title: s.opponent,
                    })),
                  )}
                  onChange={(e) =>
                    change({
                      subject: key,
                      game: e.currentTarget.value || undefined,
                    })
                  }
                />
              </Field>
            )}
          </div>
        </div>
        <Recordings props={props} session={dated || undefined} />
      </>
    );
  }
  if (!subject) {
    const stale = filters.subject || filters.game || filters.topic;
    if (!stale && !staff) {
      const training = (
        <div className="hone-column">
          <Development {...props} />
        </div>
      );
      return (
        <>
          {heading}
          <div className="hp-columns">
            {coaching && training}
            <section className="hone-stack">
              <Empty
                action={
                  goalies ? (
                    <Button onClick={() => go("camera")}>
                      {UPLOAD_GOALIE_CLIP}
                    </Button>
                  ) : (
                    <Button onClick={() => go("onice")}>OnIce sessions</Button>
                  )
                }
              >
                {goalies
                  ? "No goalie footage reviewed."
                  : "No observations yet."}
              </Empty>
              {coaching && (
                <Button onClick={() => go("onice", "skills")}>
                  All skills
                </Button>
              )}
              {data.replays?.length ? (
                <Button onClick={() => go("replays")}>Game replays</Button>
              ) : null}
            </section>
            {!coaching && training}
          </div>
        </>
      );
    }
    return (
      <>
        {heading}
        <Empty
          action={
            stale ? (
              <Button disabled={busy} onClick={() => change({})}>
                Show reports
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
            ? "Recording unavailable."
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
          Recording unavailable.
        </Empty>
      ) : session && recap ? (
        <Recordings
          props={props}
          session={session}
          reviews={date ? [recap] : subject.reviews}
          history={
            !date && (archive || page === "coaching")
              ? subject.reviews
                  .flatMap((r) => linkedSession(props, r) ?? [])
                  .sort((a, b) => b.startsAt - a.startsAt)
              : undefined
          }
          review={<ReviewLink {...selection} date={date} />}
          fallback={<RecapFocus recap={recap} selection={selection} />}
        />
      ) : !findings.length && !recap ? (
        <Empty>No clear observations.</Empty>
      ) : page === "coaching" ? (
        <Coaching selection={selection} />
      ) : (
        <Readings selection={selection} />
      )}
    </>
  );
}
