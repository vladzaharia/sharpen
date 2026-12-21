import { ChevronLeft, ChevronRight, Play } from "lucide-react";
import { useState } from "react";
import {
  Button,
  Empty,
  IconButton,
  ListRow,
  RowList,
  SelectField,
} from "../../../../packages/ui/src";
import type { Learning } from "../../../../src/team/coaching/learning-types";
import {
  chapterCount,
  type ScrimmageResource,
} from "../../../../src/team/coaching/scrimmage-resources";
import { teamExamples } from "../../../../src/team/coaching/scrimmage-review";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import { exerciseIds } from "../../../../src/training/away/catalog";
import { exercise } from "../../../../src/training/away/session";
import { previewDrill } from "../../../../src/training/practice";
import { Figure } from "../away/figure";
import type { ScrimmageReturn, Visit } from "../data";
import { learningVisit } from "../learning";
import { DrillPreview } from "../lesson/preview";
import { replayClock } from "../replay/clock";

export type ResourceProps = {
  guide?: Learning;
  resource?: string;
  onChoose?: (selection: string) => void;
  openResource?: (from: ScrimmageReturn, destination: Visit) => void;
};
type ActionProps = {
  item: ScrimmageResource;
  busy: boolean;
  open: (destination: Visit) => void;
};

export function Resources({
  session,
  staff,
  number,
  busy,
  guide,
  resource,
  onChoose,
  openResource,
}: ResourceProps & {
  session: Scrimmage;
  staff: boolean;
  number: string;
  busy: boolean;
}) {
  const [selection, select] = useState(resource);
  function choose(id: string) {
    select(id);
    onChoose?.(id);
  }
  if (!openResource) return null;
  const { items, lead, story } = teamExamples(session, guide);
  // A jersey picker is only a filter. Respect the viewer's shift supplied
  // with the example, including when the team has no personal link.
  const showShift = !staff && (!number || number === String(session.myNumber));
  const recommended = showShift
    ? (items.find((item) => item.shift !== undefined) ?? lead)
    : lead;
  if (!recommended) {
    const count = chapterCount(session.study);
    return count ? <div className="hsc-meta">{count}</div> : null;
  }
  const plays = items.filter((item) => item.card.source === "play").length;
  const total = session.study ?? { plays, highlights: items.length - plays };
  // Lead with the player's suggested rep, then browse in game-clock order.
  items.sort((a, b) => a.jump.at - b.jump.at);
  const i = items.findIndex(
    (item) => item.card.id === (selection ?? recommended.card.id),
  );
  const item = items[i];
  const actions: ActionProps | undefined = item && {
    item,
    busy,
    open: (visit) =>
      openResource(
        { game: session.date, detail: number, resource: item.card.id },
        visit,
      ),
  };
  function adjacent(delta: number) {
    const next = items[i + delta];
    if (next) choose(next.card.id);
  }
  return (
    <section aria-label="Team film" className="hsc-stack hsc-film">
      <div className="hsc-line">
        <h2>Team film</h2>
        <span className="hsc-meta">
          {total.plays + total.highlights > items.length && "Full replay · "}
          {chapterCount(total)}
        </span>
      </div>
      <p>{story.text}</p>
      <div className="hsc-film-body">
        <div className="hsc-stack">
          {(items.length > 1 || !item) && (
            <div className="hsc-film-picker">
              <SelectField
                label="Team example"
                hideLabel
                disabled={busy}
                value={item?.card.id ?? ""}
                renderValue={() => (
                  <span>
                    {item
                      ? `Lesson ${i + 1} of ${items.length}`
                      : "Choose an example"}
                  </span>
                )}
                options={items.map(({ card, jump }) => ({
                  value: card.id,
                  label: `${replayClock(jump.at)} · ${card.title}`,
                }))}
                onValueChange={choose}
              />
              <IconButton
                disabled={busy || i <= 0}
                label="Previous example"
                onClick={() => adjacent(-1)}
              >
                <ChevronLeft size={19} aria-hidden />
              </IconButton>
              <IconButton
                disabled={busy || !item || i === items.length - 1}
                label="Next example"
                onClick={() => adjacent(1)}
              >
                <ChevronRight size={19} aria-hidden />
              </IconButton>
            </div>
          )}
          {actions ? (
            <Example {...actions} showShift={showShift} />
          ) : (
            <Empty>Example unavailable.</Empty>
          )}
        </div>
        {actions && <Training {...actions} staff={staff} />}
      </div>
    </section>
  );
}

function Example({
  item,
  busy,
  open,
  showShift,
}: ActionProps & { showShift: boolean }) {
  const { card, jump, shift } = item;
  return (
    <>
      <div className="hsc-film-read" aria-live="polite" aria-atomic="true">
        <h3>{card.title}</h3>
        {showShift && shift !== undefined && (
          <span className="hsc-meta">During your shift {shift}</span>
        )}
        {card.scene && <p>{card.scene.read}</p>}
        <p>
          {card.scene && <strong>Next time · </strong>}
          {card.lesson.cue}
        </p>
        {card.scene?.limit && <p className="hsc-meta">{card.scene.limit}</p>}
      </div>
      <div className="hsc-actions">
        <Button
          disabled={busy}
          onClick={() => open(learningVisit(jump, card.id))}
        >
          <Play size={17} aria-hidden /> Watch {replayClock(jump.at)}
        </Button>
        <Button
          disabled={busy}
          onClick={() =>
            open({
              page: "focus",
              detail: card.id,
              game: jump.id,
            })
          }
        >
          Practice from film
        </Button>
      </div>
    </>
  );
}

function Training({
  item,
  busy,
  open,
  staff,
}: ActionProps & { staff: boolean }) {
  const { ice, away } = item.card.lesson;
  const drill = previewDrill(ice.i, ice);
  const id = exerciseIds[away];
  const move = !staff && id && exercise(id);
  if (!drill) return null;
  return (
    <RowList label="Related training" cells={{ lead: true, last: true }}>
      <ListRow
        name={drill.title}
        meta={`OnIce · ${drill.minutes} min · ${drill.players}`}
        lead={<DrillPreview x={drill} />}
        open={
          <button
            type="button"
            aria-label={`OnIce · ${drill.title}`}
            disabled={busy}
            onClick={() => open({ page: ice.i, detail: ice.detail })}
          />
        }
      />
      {move && (
        <ListRow
          name={move.title}
          meta="TrainAway"
          lead={<Figure id={move.id} time={50} />}
          open={
            <button
              type="button"
              aria-label={`TrainAway · ${move.title}`}
              disabled={busy}
              onClick={() => open({ page: "away", detail: move.id })}
            />
          }
        />
      )}
    </RowList>
  );
}
