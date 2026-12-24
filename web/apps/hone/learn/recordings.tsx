import type { ReactNode } from "react";
import { Button, ListRow, RowList } from "../../../../packages/ui/src";
import {
  spacingLesson,
  spacingReview,
} from "../../../../src/team/coaching/position-review";
import { recordingDates } from "../../../../src/team/coaching/practice-reads";
import type { ReplayListing } from "../../../../src/team/coaching/replay-format";
import {
  chapterCount,
  type ScrimmageResource,
  scrimmageResources,
} from "../../../../src/team/coaching/scrimmage-resources";
import {
  comparePlays,
  teamExamples,
} from "../../../../src/team/coaching/scrimmage-review";
import {
  type Scrimmage,
  scrimmageKey,
  sessionJersey,
} from "../../../../src/team/coaching/scrimmage-types";
import type { Recap } from "../../../../src/team/coaching/view";
import { exerciseIds } from "../../../../src/training/away/catalog";
import { exercise } from "../../../../src/training/away/session";
import { previewDrill } from "../../../../src/training/practice";
import { dayLabel, plural } from "../../../team/format";
import { Figure } from "../away/figure";
import { clock, iceTime } from "../data";
import { DrillPreview } from "../lesson/preview";
import {
  CompareObservations,
  Observation,
  positionMoments,
  teamMoments,
} from "../observations";
import { replayClock } from "../replay/clock";
import { scoring } from "../scrimmages/score";
import styles from "./recordings.css?url";
import { Example, suggested } from "./team-film";
import type { Props } from "./types";

type FilmProps = Pick<
  Props,
  | "data"
  | "staff"
  | "go"
  | "jump"
  | "busy"
  | "page"
  | "visit"
  | "filters"
  | "change"
>;

function sessionInfo(session: Scrimmage, staff: boolean) {
  const skater =
    !staff &&
    session.myNumber !== undefined &&
    session.skaters.find((p) => p.number === session.myNumber);
  const counts = [
    session.observations?.length
      ? plural(session.observations.length, "observation")
      : undefined,
    chapterCount(session.study),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <>
      {skater && (
        <strong className="hl-shifts">
          {sessionJersey(session, skater.number)} · {iceTime(skater)} ·{" "}
          {plural(skater.shifts, "shift")}
        </strong>
      )}
      {counts || (!skater && clock(session.endsAt - session.startsAt))}
    </>
  );
}

function Dates({
  sessions,
  props: { data, go, jump, busy, staff, page },
  watch,
}: {
  sessions: Scrimmage[];
  props: FilmProps;
  watch: boolean;
}) {
  return (
    <RowList
      label="Scrimmages"
      className="hl-dates"
      cells={{ lead: true, last: true }}
    >
      {sessions.map((s) => {
        const name = `${dayLabel(s.startsAt, Date.now() / 1000)} · vs ${s.opponent}`;
        const score = scoring(s).score;
        const example =
          watch &&
          jump &&
          (page === "findings"
            ? teamExamples(s, data.learning).lead
            : scrimmageResources(s, data.learning)[0]);
        const label = example
          ? `Watch ${replayClock(example.jump.at)}`
          : "Replay";
        return (
          <ListRow
            key={s.date}
            item={s.date}
            lead={<strong className="hone-score">{score}</strong>}
            name={name}
            meta={sessionInfo(s, staff)}
            open={
              <button
                type="button"
                aria-label={`Scrimmage · ${name} · ${score}`}
                disabled={busy}
                onClick={() =>
                  page === "findings"
                    ? go("team", scrimmageKey(s.date))
                    : go("scrimmages", s.date)
                }
              />
            }
            menu={
              watch && jump ? (
                <Button
                  variant="quiet"
                  aria-label={`${label} · ${name}${example ? ` · ${example.card.title}` : ""}`}
                  disabled={busy}
                  onClick={() =>
                    example
                      ? jump(example.jump, example.card.id)
                      : jump({
                          kind: "replay",
                          id: scrimmageKey(s.date),
                          at: 0,
                        })
                  }
                >
                  {label}
                </Button>
              ) : undefined
            }
          />
        );
      })}
    </RowList>
  );
}

function Practice({
  lesson,
  props: { go, busy, staff },
}: {
  lesson: ScrimmageResource["card"]["lesson"];
  props: FilmProps;
}) {
  const { ice, check, away, awayFocus } = lesson;
  const drill = previewDrill(ice.i, ice);
  const id = exerciseIds[away];
  const move = !staff && id && exercise(id);
  return (
    <section className="hp-stack hp-sessions hl-try">
      <h2>What to try</h2>
      <RowList
        label="Related training"
        className="hone-picks hl-training"
        cells={{ lead: true, last: true }}
      >
        {drill && (
          <ListRow
            name={`OnIce · ${drill.title}`}
            meta={check}
            lead={<DrillPreview x={drill} />}
            open={
              <button
                type="button"
                disabled={busy}
                onClick={() => go(ice.i, ice.detail)}
              />
            }
          />
        )}
        {move && (
          <ListRow
            name={`TrainAway · ${move.title}`}
            meta={awayFocus}
            lead={<Figure id={move.id} time={50} />}
            open={
              <button
                type="button"
                disabled={busy}
                onClick={() => go("away", move.id)}
              />
            }
          />
        )}
      </RowList>
    </section>
  );
}

function Replays({
  games,
  busy,
  go,
}: Pick<FilmProps, "busy" | "go"> & { games: ReplayListing[] }) {
  if (!games.length) return null;
  const when = recordingDates(games.map((g) => g.startsAt));
  return (
    <section className="hp-stack hp-sessions">
      <h2>Game replays</h2>
      <RowList label="Game replays" cells={{ last: true }}>
        {games.map((game) => {
          const name = `${when(game.startsAt)} · ${game.kind === "scrimmage" ? "Scrimmage" : game.opponent}`;
          return (
            <ListRow
              key={game.id}
              item={game.id}
              name={name}
              meta={clock(game.seconds)}
              open={
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Watch replay · ${name}`}
                  onClick={() => go("replays", game.id)}
                />
              }
            />
          );
        })}
      </RowList>
    </section>
  );
}

export function Recordings({
  props,
  session,
  history,
  reviews,
  review,
  fallback,
}: {
  props: FilmProps;
  session?: Scrimmage;
  history?: Scrimmage[];
  reviews?: Recap[];
  review?: ReactNode;
  fallback?: ReactNode;
}) {
  const { data, page } = props;
  if (!data.hone || !data.plus) return null;
  const coaching = page === "coaching";
  const sessions = session
    ? [session]
    : [...(data.scrimmages?.sessions ?? [])].sort(
        (a, b) => b.startsAt - a.startsAt,
      );
  const initial =
    session || coaching ? suggested(props, sessions, !!session) : undefined;
  const listing = history?.length
    ? history
    : initial?.session
      ? [initial.session]
      : sessions;
  const latest = !coaching && !session && listing[0];
  const summary = latest && teamExamples(latest, data.learning);
  const comparison =
    latest && props.jump && comparePlays(listing, data.learning);
  const personal = positionMoments(
    coaching && reviews ? spacingReview(props, reviews) : undefined,
  );
  const source = initial?.session ?? (!initial?.game && sessions[0]);
  const linked = reviews?.find(
    (r) => source && r.gameId === scrimmageKey(source.date),
  );
  const moments = personal.length
    ? personal
    : coaching && source
      ? teamMoments(source, linked?.number)
      : [];
  const current = props.filters.spacing;
  const moment = moments.find((m) => m.id === current) ?? moments[0];
  const lesson = moment && spacingLesson(moment.kind);
  // On an all-dates report, an earlier example belongs with that day's
  // footage, including after a switch back from its drill or replay.
  const related = moment && listing.find((s) => s.date === moment.visit.game);
  const selected =
    related && related !== initial?.session
      ? suggested(props, [related], true)
      : initial;
  const date = listing.length > 1 ? selected?.session?.startsAt : undefined;
  const replays = [...(data.replays ?? [])].sort(
    (a, b) => b.startsAt - a.startsAt,
  );
  const dates = selected?.game ? (
    <Replays {...props} games={[selected.game]} />
  ) : (
    listing.length > 0 && (
      <section className="hp-stack hp-sessions">
        <div className={review ? "hp-line" : undefined}>
          <h2>{listing.length === 1 ? "Scrimmage" : "Scrimmages"}</h2>
          {review}
        </div>
        <Dates sessions={listing} props={props} watch={!selected} />
      </section>
    )
  );
  return (
    <>
      {styles && (
        <link rel="stylesheet" href={styles} precedence="hone-recordings" />
      )}
      {moment && lesson ? (
        <div className="hp-columns hl-recordings hl-with-reads">
          <Observation
            moments={moments}
            current={current}
            choose={(spacing) => props.change({ ...props.filters, spacing })}
            title={
              personal.length
                ? props.staff
                  ? "Skater positioning"
                  : "Your positioning"
                : "Team observations"
            }
            actions={props}
            dated={!!props.filters.game}
            showMap
          />
          <div className="hp-stack">
            <Practice lesson={lesson} props={props} />
            {selected && (
              <Example
                item={selected.item}
                staff={props.staff}
                jump={props.jump}
                busy={props.busy}
                practice={(id) => props.go("focus", id)}
                date={date}
              />
            )}
          </div>
          {dates}
        </div>
      ) : coaching && selected ? (
        <div className="hp-columns hl-recordings hl-coaching">
          <Example
            item={selected.item}
            staff={props.staff}
            jump={props.jump}
            busy={props.busy}
            practice={(id) => props.go("focus", id)}
            date={date}
          />
          <Practice lesson={selected.item.card.lesson} props={props} />
          {dates}
        </div>
      ) : (
        <div className="hp-columns hl-recordings">
          {summary && latest && (
            <section className="hp-stack hp-sessions">
              <h2>
                {dayLabel(latest.startsAt, Date.now() / 1000)} ·{" "}
                {summary.story.score} vs {latest.opponent}
              </h2>
              <p>{summary.story.text}</p>
              {summary.lead && (
                <Example
                  item={summary.lead}
                  title="Play to watch"
                  staff
                  jump={props.jump}
                  busy={props.busy}
                  practice={(id) => props.go("focus", id)}
                />
              )}
              <Button
                disabled={props.busy}
                onClick={() => props.go("team", scrimmageKey(latest.date))}
              >
                Team review
              </Button>
              <CompareObservations sessions={listing} actions={props} />
            </section>
          )}
          <div className="hp-stack">
            {dates}
            {comparison && (
              <section className="hp-stack hp-sessions">
                <div className="hl-heading">
                  <h2>{comparison.focus}</h2>
                  <span className="hp-meta">
                    {plural(comparison.matches.length, "scrimmage")}
                  </span>
                </div>
                <RowList
                  label={`Compare ${comparison.focus}`}
                  cells={{ last: true }}
                >
                  {comparison.matches.map(
                    ({ session, item: { jump, card } }) => (
                      <ListRow
                        key={card.id}
                        item={card.id}
                        name={`${dayLabel(session.startsAt, Date.now() / 1000)} · ${replayClock(jump.at)}`}
                        meta={card.title}
                        open={
                          <button
                            type="button"
                            disabled={props.busy}
                            onClick={() => props.jump?.(jump, card.id)}
                          />
                        }
                      />
                    ),
                  )}
                </RowList>
              </section>
            )}
          </div>
          {selected ? (
            <Example
              item={selected.item}
              staff={props.staff}
              jump={props.jump}
              busy={props.busy}
              practice={(id) => props.go("focus", id)}
              date={date}
            />
          ) : !session ? (
            <Replays {...props} games={replays} />
          ) : null}
        </div>
      )}
      {coaching && !selected && !moment && fallback}
    </>
  );
}
