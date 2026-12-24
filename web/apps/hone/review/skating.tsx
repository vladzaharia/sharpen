import { ChevronDown } from "lucide-react";
import {
  Button,
  IconButton,
  Menu,
  MenuItem,
  Panel,
} from "../../../../packages/ui/src";
import { counted } from "../../../../src/copy";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import {
  type SkatingExample,
  skatingCues,
  type skatingReview,
} from "../../../../src/team/coaching/skating-review";
import { filmClock } from "../../../../src/team/film-facts";
import { dayLabel } from "../../../team/format";
import { replayClock } from "../replay/clock";
import { SkateFilm, skatingVisit } from "../skating";
import { Drill } from "./findings";
import type { Surface } from "./model";

type Skating = NonNullable<ReturnType<typeof skatingReview>>;

export function skatingChoice(review: Skating | undefined, surface: Surface) {
  const current = review?.patterns.find(
    (p) => p.move === surface.skating?.move,
  );
  return review && { ...review, ...current };
}

export function SkatingAdvice({
  skating,
  surface,
  dated,
}: {
  skating: Skating;
  surface: Surface;
  dated?: boolean;
}) {
  const { cue, summary, first } = skating;
  return (
    <Panel className="hr-advice">
      <div className="hr-tight">
        <div className="hr-read-heading">
          <h2>{cue.title}</h2>
          {surface.skating && skating.patterns.length > 1 && (
            <Menu
              label="Skating reads"
              disabled={surface.busy}
              trigger={
                <IconButton
                  label="Choose a skating read"
                  variant="quiet"
                  disabled={surface.busy}
                >
                  <ChevronDown aria-hidden size={20} />
                </IconButton>
              }
            >
              {skating.patterns.map((p) => (
                <MenuItem
                  key={p.move}
                  disabled={p.move === skating.move}
                  onClick={() => surface.skating?.choose(p.move)}
                >
                  {p.cue.title} · {counted(p.matches.length, "shift")}
                </MenuItem>
              ))}
            </Menu>
          )}
        </div>
        <p aria-live="polite">{summary}</p>
      </div>
      <SkateFilm
        example={first}
        visit={surface.visit}
        busy={surface.busy}
        dated={dated}
      />
      <div className="hr-tight">
        <h3>What to watch</h3>
        <p>{cue.question}</p>
      </div>
      <div className="hr-tight hr-rule">
        <h2>Next shift</h2>
        <p>{cue.next}</p>
        <Drill drill={cue.drill} practice={surface.practice} />
      </div>
    </Panel>
  );
}

export function CompareShifts({
  skating,
  surface,
}: {
  skating: Skating;
  surface: Surface;
}) {
  const { matches, first } = skating;
  if (matches.length < 2 || !surface.visit) return null;
  const perDate = new Map<string, SkatingExample[]>();
  for (const example of matches) {
    const day = example.session.date;
    const items = perDate.get(day) ?? [];
    items.push(example);
    perDate.set(day, items);
  }
  return (
    <section className="hr-tight">
      <h2>Compare shifts</h2>
      <div className="hr-shift-list">
        {[...perDate].map(([day, items]) => (
          <div className="hr-shift-row" key={day}>
            <strong>
              {dayLabel(
                (items[0] ?? first).session.startsAt,
                Date.now() / 1000,
              )}
            </strong>
            <div className="hr-shift-actions">
              {items.map((e) => (
                <Button
                  key={e.route.shift}
                  disabled={surface.busy}
                  aria-label={`Watch ${dayLabel(e.session.startsAt, Date.now() / 1000)} · Shift ${e.route.shift} · ${replayClock(e.route.at)}`}
                  onClick={() => surface.visit?.(skatingVisit(e))}
                >
                  {replayClock(e.route.at)}
                </Button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function ReviewShifts({
  session,
  number,
  examples,
  surface,
}: {
  session: Scrimmage;
  number: number;
  examples: SkatingExample[];
  surface: Surface;
}) {
  const skater = session.skaters.find((s) => s.number === number);
  if (!skater?.shiftStarts.length || !surface.visit) return null;
  const game = session.date;
  return (
    <section className="hr-tight">
      <h2>Shifts</h2>
      <div className="hr-shift-list">
        {skater.shiftStarts.map((at, i) => {
          const length = skater.shiftSeconds[i];
          const moves = examples.filter((e) => e.route.shift === i + 1);
          return (
            <div className="hr-shift-row" key={at}>
              <div>
                <strong>Shift {i + 1}</strong>
                <span className="hr-meta">
                  {replayClock(at)}
                  {length && ` · ${filmClock(length)} long`}
                </span>
              </div>
              <Button
                aria-label={`Watch shift ${i + 1}`}
                disabled={surface.busy}
                onClick={() =>
                  surface.visit?.({
                    page: "scrimmages",
                    game,
                    detail: String(number),
                    at,
                    playerView: true,
                    bookmark: { game, at, shift: i },
                  })
                }
              >
                Watch
              </Button>
              {moves.length > 0 && (
                <div className="hr-shift-moves">
                  {moves.map((e) => (
                    <Button
                      variant="quiet"
                      key={e.route.move}
                      disabled={surface.busy}
                      onClick={() => surface.visit?.(skatingVisit(e))}
                    >
                      {replayClock(e.route.at)} ·{" "}
                      {skatingCues[e.route.move].label}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
