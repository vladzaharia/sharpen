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
import { clubDay } from "../club-zone";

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
                  {p.cue.title}, {counted(p.matches.length, "shift")}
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
            <strong>{clubDay((items[0] ?? first).session.startsAt)}</strong>
            <div className="hr-shift-actions">
              {items.map((e) => (
                <Button
                  key={e.route.shift}
                  disabled={surface.busy}
                  aria-label={`Watch ${clubDay(e.session.startsAt)}, shift ${e.route.shift}, ${replayClock(e.route.at)}`}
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
