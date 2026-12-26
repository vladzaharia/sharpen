import { ArrowRight, Play } from "lucide-react";
import { Button, ListRow, RowList } from "../../../../packages/ui/src";
import { unitOf } from "../../../../src/team/coaching/reads";
import { type Finding, topics } from "../../../../src/team/coaching/topics";
import { summaries } from "../../../../src/training/summary";
import { stopPlayback } from "../lesson";
import { coachingSetup, type drillFor } from "../training-choice";
import { count, counter, type Subject, type Surface } from "./model";

type Read = { finding: Finding; subject: Subject; game?: string };
type Open = Surface["open"];
type Practice = Surface["practice"];

export function FindingTitle({ finding }: { finding: Finding }) {
  return (
    <div className="hr-spread hr-title">
      <h2>{topics[finding.key].name}</h2>
      <strong className="hr-count">{count(finding)}</strong>
    </div>
  );
}

export function Drill({
  drill,
  practice,
  setup,
  group,
}: {
  drill: number;
  group?: string;
  setup?: ReturnType<typeof drillFor>;
  practice: Practice;
}) {
  const info = setup?.x ?? summaries[drill];
  if (!info) return null;
  return (
    <Button
      variant="primary"
      onClick={() => {
        stopPlayback();
        practice(drill, setup?.detail ?? coachingSetup(drill));
      }}
    >
      {info.title}
      {group && ` · ${group}`}
      <ArrowRight size={17} aria-hidden />
    </Button>
  );
}

export function Examples({
  subject,
  finding,
  game,
  open,
}: Read & { open: Open }) {
  return (
    <Button
      variant="quiet"
      className="hr-link"
      onClick={() => open({ name: "film", subject, key: finding.key, game })}
    >
      <Play size={16} aria-hidden />
      Examples
    </Button>
  );
}

function ReadRows({
  items,
  label,
  open,
}: {
  items: Read[];
  label: string;
  open: Open;
}) {
  return (
    <RowList label={label} cells={{ last: true }}>
      {items.map(({ finding, subject, game }) => {
        const topic = topics[finding.key];
        const answer = counter(finding.key, subject) ?? topic;
        return (
          <ListRow
            key={`${subject.kind}-${finding.key}`}
            item={`${subject.kind}-${finding.key}`}
            name={
              <span className="hr-spread">
                <strong>{topic.name}</strong>
                <span className="hr-count">{count(finding)}</span>
              </span>
            }
            meta={
              <>
                <span className="hr-meta">
                  {unitOf(finding.key, finding.seen)}
                </span>
                <span className="hr-body">{answer.action}</span>
              </>
            }
            open={
              <button
                type="button"
                onClick={() =>
                  open({ name: "film", subject, key: finding.key, game })
                }
              />
            }
          />
        );
      })}
    </RowList>
  );
}

export function Findings({
  title,
  subject,
  findings,
  game,
  open,
}: {
  title: string;
  subject: Subject;
  findings: Finding[];
  game?: string;
  open: Open;
}) {
  if (!findings.length) return null;
  return (
    <section className="hr-tight">
      <h2>{title}</h2>
      <ReadRows
        items={findings.map((finding) => ({ finding, subject, game }))}
        label={title}
        open={open}
      />
    </section>
  );
}
