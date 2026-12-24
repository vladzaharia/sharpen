import { Disclosure, ListRow, RowList } from "../../../../packages/ui/src";
import { teamExamples } from "../../../../src/team/coaching/scrimmage-review";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import { plural } from "../../../team/format";
import { Example } from "../learn/team-film";
import { learningVisit } from "../learning";
import { TeamObservations } from "../observations";
import { replayClock } from "../replay/clock";
import type { Surface } from "./model";

/** The scrimmage behind a player's review: the story, one play and the others. */
export function ScrimmageFilm({
  surface,
  session,
  linkedNumber,
}: {
  session: Scrimmage;
  surface: Surface;
  linkedNumber: number;
}) {
  const { staff, busy, data, visit, learn } = surface;
  const {
    story,
    items,
    during,
    lead: item,
  } = teamExamples(session, data.learning, linkedNumber);
  const more = (during.length ? during : items)
    .filter((i) => i !== item)
    .sort((a, b) => a.jump.at - b.jump.at);
  const label = during.length
    ? staff
      ? `More from #${linkedNumber}’s shifts`
      : "More from your shifts"
    : more.every((i) => i.card.source === "highlight")
      ? "Highlights"
      : "More team plays";
  const list = visit && more.length > 0 && (
    <RowList label={label} cells={{ last: true }}>
      {more.map(({ card, jump, shift }) => (
        <ListRow
          key={card.id}
          item={card.id}
          name={card.title}
          meta={[replayClock(jump.at), shift && `Shift ${shift}`]
            .filter(Boolean)
            .join(" · ")}
          open={
            <button
              type="button"
              disabled={busy}
              onClick={() => visit(learningVisit(jump, card.id))}
            />
          }
        />
      ))}
    </RowList>
  );
  return (
    <div className="hr-tight">
      <h2>
        {story.score} · vs {session.opponent}
      </h2>
      <p>{story.text}</p>
      {item && learn && (
        <Example
          item={item}
          staff={staff}
          playerNumber={staff ? linkedNumber : undefined}
          practice={learn}
          busy={busy}
          jump={
            visit
              ? (source, study) => visit(learningVisit(source, study))
              : undefined
          }
        />
      )}
      <TeamObservations
        session={session}
        surface={surface}
        number={linkedNumber}
      />
      {list &&
        (more.length > 3 ? (
          <Disclosure summary={`${label} · ${plural(more.length, "clip")}`}>
            {list}
          </Disclosure>
        ) : (
          <section className="hr-tight">
            <h3>{label}</h3>
            {list}
          </section>
        ))}
    </div>
  );
}
