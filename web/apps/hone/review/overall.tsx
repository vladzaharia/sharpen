import { Button, ListRow, Panel, RowList } from "../../../../packages/ui/src";
import {
  exampleFor,
  recordingDates,
} from "../../../../src/team/coaching/practice-reads";
import {
  count,
  type DateRow,
  forGame,
} from "../../../../src/team/coaching/reads";
import { overallReview } from "../../../../src/team/coaching/review-coach";
import { personalSession } from "../../../../src/team/coaching/review-summary";
import { sessionJersey } from "../../../../src/team/coaching/scrimmage-types";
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
import { drillFor } from "../training-choice";
import { Drill } from "./findings";
import type { Subject, Surface } from "./model";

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
  const when = recordingDates(dates.map((d) => d.at));
  const allSessions = dates.every((d) => d.id.startsWith("scrimmage-"));
  const title = allSessions ? "Recent scrimmages" : "By game";
  const player = subject.kind === "player" ? subject.id : undefined;
  const row = (date: DateRow) => {
    const review = reviews.find((r) => r.gameId === date.id);
    const session = review && personalSession(surface, review);
    const jersey =
      review &&
      (session ? sessionJersey(session, review.number) : `#${review.number}`);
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
            !decision &&
              review.role === "skater" &&
              review.shifts > 1 &&
              facts.longest &&
              `${facts.longest} longest`,
          ]
            .filter(Boolean)
            .join(" · ")
        : decision;
    const name = [when(date.at), !allSessions && date.title]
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

export function Overall(props: Props) {
  const { findings, subject, surface, reviews } = props;
  const { advice, groups } = overallReview(findings, reviews);
  return (
    <section className="hr-grid hr-overall" aria-label="Overall review">
      <div className="hr-stack">
        {advice && (
          <Panel className="hr-advice">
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
      </div>
      <div className="hr-stack">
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
      </div>
    </section>
  );
}
