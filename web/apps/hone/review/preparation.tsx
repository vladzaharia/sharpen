import { Play } from "lucide-react";
import { Button, ListRow, Panel, RowList } from "../../../../packages/ui/src";
import { decisionExample } from "../../../../src/team/coaching/practice-reads";
import type { briefing } from "../../../../src/team/coaching/reads";
import { unitOf } from "../../../../src/team/coaching/reads";
import { type Finding, topics } from "../../../../src/team/coaching/topics";
import { sampleScope } from "../card";
import { gameFocus, opportunityFor } from "../learning";
import { coachingSetup, drillFor } from "../training-choice";
import { Drill } from "./findings";
import {
  count,
  counter,
  observationTime,
  type Subject,
  type Surface,
} from "./model";

type Props = {
  surface: Surface;
  name: string;
  subject: Extract<Subject, { kind: "scout" }> & { group: true };
  brief: NonNullable<ReturnType<typeof briefing>>;
};

export function opponentCues({ surface, name, subject, brief }: Props) {
  const { data, open, learn } = surface;
  const { counter: lead, focus, recap } = brief;
  if (!lead) return null;
  const topic = topics[lead.key];
  const response = counter(lead.key, subject) ?? topic;
  const setup = drillFor(lead.key, subject.goalie);
  const card = opportunityFor(data, subject, lead.key);
  const more = brief.against.filter((f) => f.key !== lead.key);
  // A pinned game cue already gives the response. Keep the evidence and
  // practice links beside the trigger without repeating that instruction.
  const shown =
    learn && data.next
      ? gameFocus(data, false, data.next.id).map((c) => c.cue)
      : [];
  const previous =
    focus && brief.source !== "scout" ? drillFor(focus.key) : undefined;
  const repeated =
    setup &&
    ((previous?.i === setup.i && previous.detail === setup.detail) ||
      (recap?.drill === setup.i &&
        coachingSetup(recap.drill) === setup.detail));

  function history({ key }: Finding) {
    return {
      "aria-label": `Examples · ${topics[key].name}`,
      onClick: () => open({ name: "film", subject, key }),
    };
  }
  function watch(finding: Finding) {
    const example = decisionExample(finding);
    if (!example) return null;
    const { row, clip } = example;
    const { key } = finding;
    const label = `Watch ${observationTime(clip.at)}`;
    return (
      <Button
        aria-label={`${label} · ${topics[key].name}`}
        onClick={() =>
          open({ name: "film", subject, key, game: row.id, watch: clip.id })
        }
      >
        {label}
      </Button>
    );
  }

  const first = (
    <section className="hr-tight">
      <h2>Against {name}</h2>
      <Panel className="hr-lead">
        <div className="hr-tight">
          <div className="hr-spread hr-title">
            <h3>{topic.name}</h3>
            <span>
              <strong className="hr-count">{count(lead)}</strong>{" "}
              {unitOf(lead.key, lead.seen)}
            </span>
          </div>
          <p className="hr-meta">{sampleScope(lead)}</p>
          <p>
            <strong>Look for · </strong>
            {topic.observed}
          </p>
          {!shown.includes(response.action) && (
            <p className="hr-cue">
              <strong>{subject.goalie ? "In net" : "How to counter"} · </strong>
              {response.action}
            </p>
          )}
          {!subject.goalie && topic.more && (
            <p className="hr-meta">{topic.more}</p>
          )}
        </div>
        <div className="hr-lesson-actions">
          {watch(lead)}
          {card && learn && (
            <Button
              aria-label={`Practice from film · ${topic.name}`}
              onClick={() => learn(card.id)}
            >
              Practice from film
            </Button>
          )}
          {setup && !repeated && (
            <Drill
              practice={surface.practice}
              drill={setup.i}
              setup={setup}
              group={
                previous?.i === setup.i || recap?.drill === setup.i
                  ? setup.x.players
                  : undefined
              }
            />
          )}
        </div>
        <Button variant="quiet" className="hr-link" {...history(lead)}>
          <Play size={16} aria-hidden />
          Examples
        </Button>
      </Panel>
    </section>
  );
  const rest = more.length > 0 && (
    <section className="hr-tight">
      <h2>More counters</h2>
      <RowList
        label={`More against ${name}`}
        cells={{ action: true, last: true }}
      >
        {more.map((finding) => {
          const { key } = finding;
          const t = topics[key];
          const { action } = counter(key, subject) ?? t;
          return (
            <ListRow
              key={key}
              name={t.name}
              meta={
                <>
                  <span className="hr-meta">
                    <strong className="hr-count">{count(finding)}</strong>{" "}
                    {[unitOf(finding.key, finding.seen), sampleScope(finding)]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {!shown.includes(action) && (
                    <span className="hr-body">{action}</span>
                  )}
                </>
              }
              action={watch(finding)}
              open={<button type="button" {...history(finding)} />}
            />
          );
        })}
      </RowList>
    </section>
  );
  return { first, rest };
}
