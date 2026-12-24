import {
  Button,
  Disclosure,
  ListRow,
  RowList,
} from "../../../../packages/ui/src";
import { teamExamples } from "../../../../src/team/coaching/scrimmage-review";
import type { Scrimmage } from "../../../../src/team/coaching/scrimmage-types";
import { filmClock } from "../../../../src/team/film-facts";
import { GameFigures } from "../../../brand/game-figures";
import { dayLabel, plural } from "../../../team/format";
import { Example } from "../learn/team-film";
import { learningVisit } from "../learning";
import { TeamObservations } from "../observations";
import { replayClock } from "../replay/clock";
import type { Surface } from "./model";

export function ReviewedPlays({
  session,
  surface,
}: {
  session: Scrimmage;
  surface: Surface;
}) {
  const { data, visit, busy } = surface;
  const { items, lead } = teamExamples(session, data.learning);
  const rest = items
    .filter((i) => i.card.scene && i !== lead)
    .sort((a, b) => a.jump.at - b.jump.at);
  return (
    <>
      <GameFigures
        items={[
          {
            label: "Length",
            value: filmClock(session.endsAt - session.startsAt),
          },
          { label: "Skaters", value: session.skaters.length },
          {
            label: "In their zone",
            full: "Share of team skater time in the offensive zone",
            value: `${session.offensive}%`,
          },
        ]}
      />
      <TeamObservations session={session} surface={surface} />
      {rest.length > 0 && (
        <section className="hr-tight">
          <h2>Reviewed plays</h2>
          <RowList label="Reviewed plays" cells={{ last: true }}>
            {rest.map(({ card, jump }) => (
              <ListRow
                key={card.id}
                item={card.id}
                name={`${replayClock(jump.at)} · ${card.title}`}
                meta={<span className="hr-body">{card.scene?.read}</span>}
                open={
                  visit ? (
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Watch ${replayClock(jump.at)} · ${card.title}`}
                      onClick={() => visit(learningVisit(jump, card.id))}
                    />
                  ) : undefined
                }
              />
            ))}
          </RowList>
        </section>
      )}
    </>
  );
}

export function ScrimmageFilm({
  surface,
  session,
  linkedNumber,
  showDate,
}: {
  session: Scrimmage;
  surface: Surface;
  linkedNumber?: number;
  showDate?: boolean;
}) {
  const { staff, busy, data, visit, learn } = surface;
  const individual = linkedNumber !== undefined;
  const {
    story,
    items,
    during,
    lead: item,
  } = teamExamples(session, data.learning, linkedNumber);
  const more = (during.length ? during : items)
    .filter((i) => i !== item && (individual || showDate || !i.card.scene))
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
          meta={[replayClock(jump.at), individual && shift && `Shift ${shift}`]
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
      <div className="hr-spread">
        <h2>
          {story.score} · vs {session.opponent}
        </h2>
        {showDate && (
          <span className="hr-meta">
            {dayLabel(session.startsAt, Date.now() / 1000)}
          </span>
        )}
      </div>
      <p>{story.text}</p>
      {item && learn && (
        <Example
          item={item}
          staff={staff || !individual}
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
      {individual && (
        <TeamObservations
          session={session}
          surface={surface}
          number={linkedNumber}
        />
      )}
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
      {!individual && visit && (
        <div className="hr-lesson-actions">
          <Button
            disabled={busy}
            onClick={() =>
              visit({ page: "scrimmages", game: session.date, at: 0 })
            }
          >
            Watch replay
          </Button>
          <Button
            disabled={busy}
            onClick={() =>
              visit({ page: "scrimmages", game: session.date, detail: "" })
            }
          >
            Skaters and goals
          </Button>
        </div>
      )}
    </div>
  );
}
