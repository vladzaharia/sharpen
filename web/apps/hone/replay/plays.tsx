import { ArrowRight, ChevronLeft, Play } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  IconButton,
  ListRow,
  Panel,
  RowList,
  Segmented,
} from "../../../../packages/ui/src";
import type { ReplayPlay } from "../../../../src/team/coaching/replay-plays";
import { summaries, validSetup } from "../../../../src/training/summary";
import type { events, Jump } from "./timeline";
import { replayClock } from "./timeline";

export type Study = { play: ReplayPlay; step?: number };

export function Chapters({
  groups,
  select,
  current,
}: {
  groups: ReturnType<typeof events>;
  select: (jump: Jump) => void;
  current?: number | string;
}) {
  const [tab, setTab] = useState<string>();
  const active =
    groups.find((row) => row.id === tab) ??
    groups.find((row) =>
      row.items.some((j) => (j.moment?.id ?? j.at) === current),
    ) ??
    groups[0];
  if (!active) return null;
  return (
    <section className="rp-stack">
      {groups.length > 1 ? (
        <Segmented
          label="Jump to"
          hideLabel
          value={active.id}
          onValueChange={setTab}
          options={groups.map((row) => ({ value: row.id, label: row.name }))}
        />
      ) : (
        <h2>{active.name}</h2>
      )}
      {!!active.estimated && (
        <span className="replay-meta">
          {active.estimated === 1
            ? "1 estimated start or end"
            : `${active.estimated} estimated starts or ends`}
        </span>
      )}
      <RowList label={active.name} cells={{ last: true, badge: true }}>
        {active.items.map((item) => (
          <ListRow
            key={
              item.moment?.id ??
              `${active.id}/${item.name}/${item.stamp ?? item.at}`
            }
            name={item.name}
            meta={item.detail}
            badge={
              <span className="rp-time">
                {replayClock(item.stamp ?? item.at)}
              </span>
            }
            open={
              <button
                type="button"
                aria-current={
                  current === (item.moment?.id ?? item.at) ? "true" : undefined
                }
                onClick={() => select(item)}
              />
            }
          />
        ))}
      </RowList>
    </section>
  );
}

export function Breakdown({
  study,
  onStep,
  run,
  back,
  practice,
}: {
  study: Study;
  onStep: (n: number) => void;
  run: () => void;
  back: () => void;
  practice?: (i: number, setup: string) => void;
}) {
  const { step, play: p } = study;
  const at = step !== undefined ? p.steps[step] : undefined;
  const selected = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (step !== undefined)
      selected.current?.scrollIntoView({
        block: "nearest",
        behavior: "instant",
      });
  }, [step]);
  const drill = validSetup(p.drill, p.count, false)
    ? summaries[p.drill]
    : undefined;
  return (
    <section className="rp-stack">
      <header className="rp-line">
        <IconButton label="All plays" variant="quiet" onClick={back}>
          <ChevronLeft size={21} aria-hidden />
        </IconButton>
        <h2>{p.title}</h2>
      </header>
      <Panel className="rp-study">
        <p>{p.cue}</p>
        <Button variant="primary" onClick={run}>
          <Play size={17} aria-hidden />
          Watch play
        </Button>
        <ol className="rp-steps">
          {p.steps.map((s, i) => (
            <li key={s.seconds} ref={step === i ? selected : undefined}>
              <Button
                variant="quiet"
                aria-pressed={step === i}
                onClick={() => onStep(i)}
              >
                <span className="rp-time">{replayClock(s.seconds)}</span>
                {s.title}
              </Button>
              {s === at && (
                <>
                  {!!s.marks.length && (
                    <ol className="rp-marks">
                      {s.marks.map((m, j) => (
                        <li key={m.name + m.x}>
                          <span>{j + 1}</span>
                          {m.name}
                        </li>
                      ))}
                    </ol>
                  )}
                  <p>{s.read}</p>
                  <p>{s.action}</p>
                </>
              )}
            </li>
          ))}
        </ol>
        <p className="replay-meta">{p.limit}</p>
      </Panel>
      <h2>Next time</h2>
      <p>{p.counter}</p>
      {practice && drill && (
        <>
          <p>{p.rep}</p>
          <Button onClick={() => practice(p.drill, `${p.count}s`)}>
            {drill.title}
            <ArrowRight size={18} aria-hidden />
          </Button>
        </>
      )}
    </section>
  );
}
