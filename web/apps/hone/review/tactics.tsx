import { ChevronDown, Play } from "lucide-react";
import { type KeyboardEvent, useId, useLayoutEffect, useRef } from "react";
import { Button, RowList } from "../../../../packages/ui/src";
import { decisionExample } from "../../../../src/team/coaching/practice-reads";
import { goalieCounters } from "../../../../src/team/coaching/reads";
import {
  type Finding,
  type Metric,
  topics,
} from "../../../../src/team/coaching/topics";
import { motion } from "../../../../src/training/motion";
import { dayLabel } from "../../../team/format";
import { scrollerOf, viewOf } from "../../scroller";
import { sampleScope } from "../card";
import { opportunityFor } from "../learning";
import { DrillPreview } from "../lesson/preview";
import { drillFor } from "../training-choice";
import { count, observationTime, type Subject, type Surface } from "./model";
import styles from "./scouting.css?url";

export function ScoutStyles() {
  return styles ? (
    <link rel="stylesheet" href={styles} precedence="hone-scouting" />
  ) : null;
}

export type Read = { finding: Finding; subject: Subject; game?: string };

export function role(key: Metric) {
  return motion[topics[key].scheme]?.show.role.replace(/^[A-Z0-9]+ · /, "");
}

export function DrillLink({
  surface,
  metric,
  goalie = false,
  target = false,
}: {
  surface: Surface;
  metric: Metric;
  goalie?: boolean;
  target?: boolean;
}) {
  const drill = drillFor(metric, goalie);
  if (!drill) return null;
  const { i, x, detail } = drill;
  return (
    <>
      <Button
        variant="quiet"
        className="hs-drill"
        onClick={() => surface.practice(i, detail)}
      >
        <DrillPreview x={x} />
        <span>
          {x.title}
          <span className="hr-meta">
            {x.players} · {x.minutes} min
          </span>
        </span>
      </Button>
      {target && (
        <p>
          <strong>Target</strong> · {x.target}
        </p>
      )}
    </>
  );
}

export function Sample({ finding, game }: Pick<Read, "finding" | "game">) {
  const scope = sampleScope(finding, !game);
  return (
    <p className="hr-meta">
      <strong className="hr-count">{count(finding)}</strong> ·{" "}
      {topics[finding.key].denom}
      {scope && <span className="hr-meta">{scope}</span>}
    </p>
  );
}

// The tap target for playback carries the precise game and a matching marker.
// Expired examples can count toward history without offering a video.
function Response({
  surface,
  read,
  label,
}: {
  surface: Surface;
  read: Read;
  label: string;
}) {
  const { finding, game, subject } = read;
  const { key } = finding;
  const topic = topics[key];
  const scout = subject.kind === "scout";
  const keeper = scout && goalieCounters[key];
  const example = decisionExample(finding, game);
  const card = opportunityFor(surface.data, subject, key, game);
  const source = { name: "film", subject, key } as const;
  if (scout && !finding.hits)
    return (
      <>
        <p>
          {game
            ? "No matching plays in this game."
            : "No matching plays in these games."}
        </p>
        <Button
          onClick={() => surface.open({ ...source, game })}
          aria-label={`History and examples · ${topic.name} · ${label}`}
        >
          History and examples
        </Button>
      </>
    );
  return (
    <>
      {finding.hits > 0 && <p>{topic.observed}</p>}
      <div className="hs-reply hr-tight">
        <h3>{role(key)}</h3>
        <p>{topic.action}</p>
        {topic.more && <p className="hr-meta">{topic.more}</p>}
      </div>
      <div className="hs-links hs-evidence">
        {example && (
          <Button
            variant="primary"
            aria-label={`Watch ${observationTime(example.clip.at)} · ${topic.name} · ${label}`}
            onClick={() =>
              surface.open({
                ...source,
                game: example.row.id,
                watch: example.clip.id,
              })
            }
          >
            <Play size={16} aria-hidden />
            Watch {observationTime(example.clip.at)}
          </Button>
        )}
        <Button
          aria-label={`History and examples · ${topic.name} · ${label}`}
          onClick={() => surface.open({ ...source, game })}
        >
          History and examples
        </Button>
      </div>
      {example && !game && (
        <p className="hr-meta">
          {dayLabel(example.row.at, Date.now() / 1000)} · vs {example.row.title}
        </p>
      )}
      <div className="hs-practice hr-rule">
        <DrillLink surface={surface} metric={key} target />
        {card && surface.learn && (
          <Button onClick={() => surface.learn?.(card.id)}>Game focus</Button>
        )}
      </div>
      {keeper && (
        <div className="hs-reply hr-rule hr-tight">
          <h3>Goalie</h3>
          <p>{keeper.action}</p>
          <DrillLink surface={surface} metric={key} goalie />
        </div>
      )}
    </>
  );
}

type PlaysProps = {
  surface: Surface;
  label: string;
  items: Read[];
  selected?: Metric | null;
  choose: (metric: Metric | null) => void;
};

export function Plays({ surface, label, items, selected, choose }: PlaysProps) {
  const prefix = useId();
  const active =
    selected === null
      ? null
      : (items.find((r) => r.finding.key === selected) ?? items[0]);
  const requested = useRef<HTMLButtonElement | null>(null);

  // Keep the expanded play under the reader's thumb as the previous row closes.
  useLayoutEffect(() => {
    const trigger = requested.current;
    requested.current = null;
    if (!trigger || !active) return;
    const pane = scrollerOf(trigger);
    if (!pane) return;
    const bounds = viewOf(pane);
    const top = trigger.getBoundingClientRect().top;
    if (top < bounds.top || bounds.bottom - top < Math.min(420, bounds.height))
      pane.scrollTop += top - bounds.top - 8;
  }, [active]);

  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const n = items.length;
    const to: Record<string, number> = {
      ArrowUp: (index + n - 1) % n,
      ArrowDown: (index + 1) % n,
      Home: 0,
      End: n - 1,
    };
    const target = to[event.key];
    if (target === undefined) return;
    event.preventDefault();
    document.getElementById(`${prefix}-${target}-toggle`)?.focus();
  }

  if (!items.length) return null;
  return (
    <>
      <ScoutStyles />
      <RowList label={label} className="hr-dates hs-plays">
        {items.map((read, index) => {
          const { finding, subject, game } = read;
          const { key } = finding;
          const topic = topics[key];
          const id = `${prefix}-${index}`;
          const open = active === read;
          const scope = sampleScope(finding, !game);
          const mixed = items.some((r) => r.subject.kind !== subject.kind);
          return (
            <li key={`${subject.kind}-${key}`}>
              <h3>
                <button
                  type="button"
                  id={`${id}-toggle`}
                  aria-expanded={open}
                  aria-controls={id}
                  onKeyDown={(event) => move(event, index)}
                  onClick={(e) => {
                    requested.current = e.currentTarget;
                    choose(open ? null : key);
                  }}
                >
                  <span>
                    <span className="hr-spread hr-title">
                      <strong>{topic.name}</strong>
                      <strong className="hr-count">{count(finding)}</strong>
                    </span>
                    <span className="hr-meta">
                      {mixed &&
                        (subject.kind === "scout"
                          ? "Opponent · "
                          : "Our team · ")}
                      {topic.denom}
                      {scope && ` · ${scope}`}
                    </span>
                  </span>
                  <ChevronDown size={18} aria-hidden />
                </button>
              </h3>
              <section
                className="hs-body"
                id={id}
                hidden={!open}
                aria-labelledby={`${id}-toggle`}
              >
                <Response surface={surface} read={read} label={label} />
              </section>
            </li>
          );
        })}
      </RowList>
    </>
  );
}
