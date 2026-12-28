import { Button, ListRow, Panel, RowList } from "../../../../packages/ui/src";
import { spacingReview } from "../../../../src/team/coaching/position-review";
import { exampleFor } from "../../../../src/team/coaching/practice-reads";
import { reviewKey } from "../../../../src/team/coaching/rating-types";
import {
  count,
  type DateRow,
  forGame,
} from "../../../../src/team/coaching/reads";
import {
  printKey,
  printLabel,
} from "../../../../src/team/coaching/replay-print";
import { overallReview } from "../../../../src/team/coaching/review-coach";
import {
  linkedSession,
  reviewColor,
} from "../../../../src/team/coaching/skating-review";
import {
  type Finding,
  type Metric,
  topics,
} from "../../../../src/team/coaching/topics";
import type { Recap } from "../../../../src/team/coaching/view";
import { filmFacts } from "../../../../src/team/film-facts";
import { GameFigures } from "../../../brand/game-figures";
import { plural } from "../../../team/format";
import { sampleScope } from "../card";
import { clubDates } from "../club-zone";
import { personalIce } from "../ice/model";
import { PlayerSpacing } from "../observations";
import { Rated } from "../rated";
import { scoring } from "../scrimmages/score";
import { drillFor } from "../training-choice";
import { Drill } from "./findings";
import type { Subject, Surface } from "./model";
import { CompareShifts, SkatingAdvice, skatingChoice } from "./skating";

function Trend({
  finding,
  subject,
  open,
}: {
  finding: Finding;
  subject: Subject;
  open: Surface["open"];
}) {
  const { key } = finding;
  const topic = topics[key];
  const clip = exampleFor(finding);
  const source = { name: "film", subject, key } as const;
  return (
    <div className="hr-trend">
      <div>
        <strong>
          <span>{topic.name}</span>{" "}
          <span className="hr-count">{count(finding)}</span>
        </strong>
        <span className="hr-meta">{sampleScope(finding)}</span>
      </div>
      <div className="hr-trend-actions">
        {clip && (
          <Button
            aria-label={`Watch clip · ${topic.name}`}
            onClick={() => open({ ...source, ...clip })}
          >
            Watch clip
          </Button>
        )}
        <Button
          variant="quiet"
          aria-label={`History · ${topic.name}`}
          onClick={() => open(source)}
        >
          History
        </Button>
      </div>
    </div>
  );
}

type Props = {
  reviews: Recap[];
  findings: Finding[];
  dates: DateRow[];
  subject: Subject;
  surface: Surface;
};

function ByGame({
  dates,
  reviews,
  findings,
  subject,
  surface,
  topic,
}: Props & { topic?: Metric }) {
  const when = clubDates(dates.map((d) => d.at));
  const allSessions = dates.every((d) => d.id.startsWith("scrimmage-"));
  const title = allSessions ? "Recent scrimmages" : "By game";
  const player = subject.kind === "player" ? subject.id : undefined;
  const row = (date: DateRow) => {
    const review = reviews.find((r) => r.gameId === date.id);
    const session = review && linkedSession(surface, review);
    const jersey =
      review &&
      printLabel(
        printKey(
          review.number,
          session && reviewColor(surface, session, review),
        ),
      );
    const facts = review && filmFacts(review);
    const samples = forGame(findings, date.id);
    const focus = samples.find((f) => f.key === topic) ?? samples[0];
    const decision = focus && `${topics[focus.key].name} · ${count(focus)}`;
    const meta =
      review && facts
        ? [
            jersey,
            decision,
            review.role === "goalie"
              ? `${facts.ice} in net`
              : `${facts.ice} on ice`,
            !decision &&
              review.role === "skater" &&
              plural(review.shifts, "shift"),
            !session &&
              !decision &&
              review.role === "skater" &&
              review.shifts > 1 &&
              facts.longest &&
              `${facts.longest} longest`,
          ]
            .filter(Boolean)
            .join(" · ")
        : decision;
    const name = [
      when(date.at),
      session
        ? `vs ${session.opponent} · ${scoring(session).score}`
        : !allSessions && date.title,
    ]
      .filter(Boolean)
      .join(" · ");
    const open = () => surface.open({ name: "review", game: date.id, player });
    return dates.length === 1 ? (
      <div key={date.id} className="hr-tight">
        <Button onClick={open}>{name}</Button>
        {meta && <span className="hr-meta">{meta}</span>}
      </div>
    ) : (
      <ListRow
        key={date.id}
        item={date.id}
        name={name}
        meta={meta}
        open={<button type="button" onClick={open} />}
      />
    );
  };
  return (
    <section className="hr-tight">
      <h2>{dates.length === 1 ? "Game review" : title}</h2>
      {dates.length === 1 ? (
        dates.map(row)
      ) : (
        <RowList label={title} cells={{ last: true }}>
          {dates.map(row)}
        </RowList>
      )}
    </section>
  );
}

// Both a linked jersey and a private Going choice open the session.
// Neither the session nor its status changes the game and shift totals.
export function myOpenIce({ data, visit, staff, reports }: Surface) {
  if (staff || reports?.goalies || !data.hone || !data.plus || !visit)
    return null;
  const sessions = personalIce(data.replays);
  if (!sessions.length) return null;
  const open = (detail: string) => visit({ page: "ice", detail });
  const [one] = sessions;
  return (
    <section className="hr-tight">
      {one && sessions.length === 1 ? (
        <>
          <Button onClick={() => open(one.sessionId)}>{one.name}</Button>
          <span className="hr-meta">{one.meta}</span>
        </>
      ) : (
        <RowList label="My open ice" cells={{ last: true }}>
          {sessions.map(({ sessionId, name, meta }) => (
            <ListRow
              key={sessionId}
              item={sessionId}
              name={name}
              meta={meta}
              open={<button type="button" onClick={() => open(sessionId)} />}
            />
          ))}
        </RowList>
      )}
    </section>
  );
}

/** What the review of all games says beside its result: the skating, the numbers and what to
 * do next. A part with nothing to say is null. */
export function overallParts(props: Props) {
  const { findings, subject, surface, reviews } = props;
  const {
    advice,
    groups,
    skating: review,
  } = overallReview(findings, reviews, surface);
  const skating = skatingChoice(review, surface);
  const spacing = spacingReview(surface, reviews);
  return {
    skating: (skating || spacing) && (
      <>
        {skating && <SkatingAdvice skating={skating} surface={surface} />}
        {spacing && <PlayerSpacing report={spacing} surface={surface} />}
        {skating && <CompareShifts skating={skating} surface={surface} />}
      </>
    ),
    shifts: skating?.matches.length,
    numbers: (
      <section className="hr-grid hr-overall" aria-label="Overall review">
        {groups
          .filter((g) => g.games > 1 || props.dates.length === 1)
          .map(({ unit, games, goalie, ice, shifts, average }) => (
            <GameFigures
              key={unit + goalie}
              items={[
                {
                  label:
                    unit.charAt(0).toUpperCase() +
                    unit.slice(1) +
                    (games === 1 ? "" : "s") +
                    (games < props.dates.length ? " timed" : ""),
                  value: games,
                },
                { label: goalie ? "In net" : "Total ice", value: ice },
                ...(!goalie
                  ? [
                      {
                        label: shifts === 1 ? "Shift" : "Shifts",
                        value: shifts,
                      },
                    ]
                  : []),
                ...(average
                  ? [
                      {
                        label: goalie ? "Avg time" : "Avg shift",
                        value: average,
                      },
                    ]
                  : []),
              ]}
            />
          ))}
        <ByGame {...props} topic={advice?.topic} />
      </section>
    ),
    next: ((advice && !skating) || findings.length > 0) && (
      <>
        {advice && !skating && (
          <Panel className="hr-advice" data-rated>
            {advice.notes.map((note) => (
              <div key={note.heading} className="hr-tight">
                <h2>{note.heading}</h2>
                <p>{note.text}</p>
              </div>
            ))}
            <div className="hr-tight hr-rule">
              <h2>{advice.goalie ? "Next shot" : "Next shift"}</h2>
              <p>{advice.next}</p>
              <Drill
                drill={advice.drill}
                practice={surface.practice}
                setup={advice.topic && drillFor(advice.topic)}
              />
            </div>
            {/* The written review is rated by its reader alone. */}
            {subject.kind === "personal" && !surface.staff && (
              <Rated
                kind="review"
                subject={reviewKey("all", "me", advice.topic ?? "film")}
                own
              />
            )}
          </Panel>
        )}
        {findings.length > 0 && (
          <section className="hr-tight">
            <h2>
              {surface.reports?.goalies &&
              !advice?.notes.some((n) => n.heading === "In net")
                ? "In net"
                : "Reviewed plays"}
            </h2>
            {findings.map((f) => (
              <Trend
                key={f.key}
                finding={f}
                subject={subject}
                open={surface.open}
              />
            ))}
          </section>
        )}
      </>
    ),
  };
}
