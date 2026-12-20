import { Play } from "lucide-react";
import type { ReactNode } from "react";
import { Button, ListRow, Panel, RowList } from "../../../../packages/ui/src";
import {
  recordingDates,
  trainingPosition,
} from "../../../../src/team/coaching/practice-reads";
import type { ReplayListing } from "../../../../src/team/coaching/replay-format";
import {
  chapterCount,
  type ScrimmageResource,
  scrimmageResources,
} from "../../../../src/team/coaching/scrimmage-resources";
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
import { currentFocus } from "../learning";
import { DrillPreview } from "../lesson/preview";
import { replayClock } from "../replay/clock";
import { scoring } from "../scrimmages/score";
import styles from "./recordings.css?url";
import type { Props } from "./types";

type FilmProps = Pick<
  Props,
  "data" | "staff" | "go" | "jump" | "busy" | "page"
>;

// Only the viewer's confirmed assignment on this recording supplies shift
// context. A roster number or a matching number on another date cannot.
export function personalSession({ data, staff }: FilmProps, recap: Recap) {
  if (
    staff ||
    recap.role !== "skater" ||
    recap.personId !== data.practice.self?.id
  )
    return;
  return data.scrimmages?.sessions.find(
    (s) =>
      scrimmageKey(s.date) === recap.gameId &&
      s.startsAt === recap.startsAt &&
      s.myNumber === recap.number &&
      s.skaters.some((p) => p.number === s.myNumber),
  );
}

type ExampleSource = {
  item: ScrimmageResource;
} & (
  | { session: Scrimmage; game?: never }
  | { game: ReplayListing; session?: never }
);

// A selected report never borrows the example from a different recording.
// Otherwise respect the viewer's focus and the guide's ordering across dates.
function suggested(
  { data, staff }: FilmProps,
  sessions: Scrimmage[],
  dated: boolean,
): ExampleSource | undefined {
  const guide = data.learning;
  if (!guide) return;
  const role = dated ? "skater" : trainingPosition(data, staff);
  const focus = currentFocus(data, staff)?.card;
  const archive = new Map(
    sessions.flatMap((session) =>
      scrimmageResources(session, guide).map(
        (item) => [item.card, { session, item }] as const,
      ),
    ),
  );
  for (const card of focus ? [focus, ...guide.cards] : guide.cards) {
    if (card.role !== role) continue;
    const entry = archive.get(card);
    if (entry) return entry;
    if (dated || (card.source !== "play" && card.source !== "highlight"))
      continue;
    const sample = card.samples[0];
    const jump = sample?.jump;
    if (!sample || card.samples.length !== 1 || jump?.kind !== "replay")
      continue;
    const game = data.replays?.find(
      (g) =>
        g.game === sample.game &&
        g.id === jump.id &&
        g.startsAt === sample.startsAt &&
        jump.at >= 0 &&
        jump.at < g.seconds &&
        (g.kind !== "scrimmage" || role === "skater"),
    );
    if (game) return { game, item: { card, jump } };
  }
}

function sessionInfo(session: Scrimmage, staff: boolean) {
  const skater =
    !staff &&
    session.myNumber !== undefined &&
    session.skaters.find((p) => p.number === session.myNumber);
  const counts = chapterCount(session.study);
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
  props: { data, go, jump, busy, staff },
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
        const name = `${dayLabel(s.startsAt)} · vs ${s.opponent}`;
        const score = scoring(s).score;
        const example =
          watch && jump && scrimmageResources(s, data.learning)[0];
        const label = example
          ? `Watch ${replayClock(example.jump.at)}`
          : "Replay";
        return (
          <ListRow
            key={s.date}
            lead={<strong className="hone-score">{score}</strong>}
            name={name}
            meta={sessionInfo(s, staff)}
            open={
              <button
                type="button"
                aria-label={`Scrimmage · ${name} · ${score}`}
                disabled={busy}
                onClick={() => go("scrimmages", s.date)}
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
  card,
  props: { go, busy, staff },
}: {
  card: ScrimmageResource["card"];
  props: FilmProps;
}) {
  const { ice, check, away, awayFocus } = card.lesson;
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

function Example({
  item,
  props,
  date,
}: {
  date?: number;
  item: ScrimmageResource;
  props: FilmProps;
}) {
  const { card, jump: moment, shift } = item;
  const { jump, staff, busy, go } = props;
  return (
    <section className="hp-stack hp-sessions">
      <div className="hl-heading">
        <h2>Team film</h2>
        {!staff && shift !== undefined && (
          <span className="hp-meta">During your shift {shift}</span>
        )}
      </div>
      <Panel className="hl-session">
        <h3>
          {date !== undefined && <>{dayLabel(date)} · </>}
          {card.title}
        </h3>
        <p>{card.lesson.cue}</p>
        <div className="hp-actions">
          {jump && (
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => jump(moment, card.id)}
            >
              <Play size={16} aria-hidden /> Watch {replayClock(moment.at)}
            </Button>
          )}
          <Button disabled={busy} onClick={() => go("focus", card.id)}>
            Practice from film
          </Button>
        </div>
      </Panel>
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
  review,
  fallback,
}: {
  props: FilmProps;
  session?: Scrimmage;
  history?: Scrimmage[];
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
  const selected =
    session || coaching ? suggested(props, sessions, !!session) : undefined;
  const listing = history?.length
    ? history
    : selected?.session
      ? [selected.session]
      : sessions;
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
      {coaching && selected ? (
        <div className="hp-columns hl-recordings hl-coaching">
          <Example item={selected.item} props={props} date={date} />
          <Practice card={selected.item.card} props={props} />
          {dates}
        </div>
      ) : (
        <div className="hp-columns hl-recordings">
          {dates}
          {selected ? (
            <Example item={selected.item} props={props} date={date} />
          ) : !session ? (
            <Replays {...props} games={replays} />
          ) : null}
        </div>
      )}
      {coaching && !selected && fallback}
    </>
  );
}
