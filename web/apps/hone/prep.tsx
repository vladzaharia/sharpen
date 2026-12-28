import { Maximize, TrafficCone } from "lucide-react";
import { Button, ListRow, RowList } from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import {
  benchReads,
  forGame,
  sharedCounters,
} from "../../../src/team/coaching/reads";
import type { Metric } from "../../../src/team/coaching/topics";
import type { HoneGame } from "../../../src/team/coaching/view";
import { dayLabel } from "../../team/format";
import { HowTheyPlay } from "./how-they-play";
import { Bench } from "./prep-bench";
import { Board, Habits, Jobs } from "./prep-board";
import { paintOf } from "./prep-paint";
import { Bare, idOf, opponentOf, Part, Place } from "./prep-place";
import { BareIce } from "./prep-rink";
import { scoutGames } from "./prep-scout";
import { Counted, Cues } from "./prep-verdict";
import { chosen, jobs, type Read, result, verdicts } from "./prep-words";
import { toWorkOn, workOn } from "./prep-work";
import { Control } from "./review/control";
import { GameCues } from "./review/focus";
import { type Surface, scout } from "./review/model";
import { GameRink } from "./review/personal";

/** The cues of one game: what our team works on and what the opponent does. */
function cuesOf({ data }: Surface, game: HoneGame, after: boolean): Read[] {
  const filter = after ? game.id : undefined;
  const against = opponentOf(game);
  const opponent = against ? scout(data, against) : undefined;
  const cues = benchReads(
    data.evidence,
    opponent && {
      ...opponent,
      group: forGame(sharedCounters(opponent), filter),
    },
    filter,
  ).map(
    ({ finding, subject }): Read => ({
      finding,
      game: filter,
      subject: { ...subject, group: true },
    }),
  );
  const ours = (read: Read) => (read.subject.kind === "scout" ? 1 : 0);
  return after ? cues.toSorted((a, b) => ours(a) - ours(b)) : cues;
}

export function Prep({
  surface,
  phase,
  selected,
}: {
  surface: Surface;
  phase?: number;
  selected?: Metric | null;
}) {
  const { data } = surface;
  const { next, last, now } = data;
  const at = phase ?? (!next ? 2 : next.startsAt <= now ? 1 : 0);
  const game = at === 2 ? last : next;
  if (!game) return <NoGame surface={surface} after={at === 2} />;
  const items = cuesOf(surface, game, at === 2);
  const choose = (key: Metric) =>
    surface.select({ name: "prep", phase: at, key });
  if (at === 1 && items.length)
    return (
      <>
        <h1 className="sr-only">Bench cues</h1>
        <Bench
          items={items}
          selected={selected}
          theirs={game.color}
          choose={choose}
          surface={surface}
          leave={() =>
            surface.stepOut
              ? surface.stepOut({ name: "prep", phase: 3 })
              : surface.open({ name: "prep", phase: 3 })
          }
        />
      </>
    );
  if (at === 1 || at === 3)
    return (
      <BenchCues
        surface={surface}
        game={game}
        items={items}
        selected={selected}
      />
    );
  return (
    <Sheet
      surface={surface}
      game={game}
      after={at === 2}
      items={items}
      selected={selected}
      choose={choose}
    />
  );
}

/** The calls for the bench: whom each is for, and the way to the whole screen. */
function BenchCues({
  surface,
  game,
  items,
  selected,
}: {
  surface: Surface;
  game: HoneGame;
  items: Read[];
  selected?: Metric | null;
}) {
  const { data, open, select } = surface;
  const read = chosen(items, selected);
  return (
    <Place
      surface={surface}
      tab="bench"
      id={idOf(game)}
      aside={
        read && (
          <Part name="Who does what">
            <Jobs jobs={jobs(data, game.unit, items, read)} />
          </Part>
        )
      }
    >
      {read ? (
        <>
          <div>
            <Habits
              items={items}
              read={read}
              choose={(key) => select({ name: "prep", phase: 3, key })}
              label="Bench cues"
            />
          </div>
          <Button
            variant="ink"
            size="big"
            wide
            onClick={() =>
              open({ name: "prep", phase: 1, key: read.finding.key })
            }
          >
            <Maximize aria-hidden /> Full screen
          </Button>
        </>
      ) : (
        <BareIce lines={["No team", "cues yet"]} />
      )}
    </Place>
  );
}

/** The one thing for the next game, or what came of it in the last. */
function Sheet({
  surface,
  game,
  after,
  items,
  selected,
  choose,
}: {
  surface: Surface;
  game: HoneGame;
  after: boolean;
  items: Read[];
  selected?: Metric | null;
  choose(key: Metric): void;
}) {
  const { data, open } = surface;
  const against = opponentOf(game);
  const side = against ? scout(data, against) : undefined;
  const played = after ? verdicts(data, side, game, items) : [];
  const shown = chosen(items, selected);
  const counted = played.find((v) => v.finding.key === shown?.finding.key);
  const target = after ? toWorkOn(items, selected) : undefined;
  const job = target && workOn(surface, target);
  const film = (
    <RowList label="After the game">
      <ListRow
        name="Reviews"
        open={
          <button
            type="button"
            onClick={() =>
              open({ name: "team", game: after ? game.id : undefined })
            }
          />
        }
      />
      {surface.visit && (
        <ListRow
          name="Game replays"
          open={
            <button
              type="button"
              onClick={() => surface.visit?.({ page: "replays" })}
            />
          }
        />
      )}
    </RowList>
  );
  return (
    <Board
      surface={surface}
      paint={paintOf(game.color)}
      name={game.title}
      items={items}
      selected={selected}
      choose={choose}
      head={
        after && (
          <>
            {game.score && (
              <p className="hone-scout__score">{result(game.score)}</p>
            )}
            {counted && <Counted of={counted} zone={data.timeZone} />}
          </>
        )
      }
      counted={Boolean(counted)}
      under={
        played.length > 0 && (
          <Cues verdicts={played} opponent={side?.name} choose={choose} />
        )
      }
      label={after ? "In this game" : "Their other habits"}
      pictures
      empty={["No team", "cues yet"]}
      main={
        job && (
          <Button size="big" disabled={job.disabled} onClick={job.press}>
            <TrafficCone aria-hidden /> {job.words}
          </Button>
        )
      }
      actions={!after && scoutGames(surface)}
      place={{
        tab: after ? "after" : "brief",
        id: idOf(game),
        aside: (
          <>
            {!after && shown && (
              <Part name="Bench cues">
                <Jobs jobs={jobs(data, game.unit, items, shown)} />
                <Button
                  onClick={() =>
                    open({ name: "prep", phase: 1, key: shown.finding.key })
                  }
                >
                  <Maximize aria-hidden /> Full screen
                </Button>
              </Part>
            )}
            <Part name={after ? "Film" : "After the game"}>{film}</Part>
          </>
        ),
      }}
    >
      <section {...paintProps("black")} className="hone-prep__list">
        {!after && against && <HowTheyPlay surface={surface} id={against} />}
        {after && <Control times={data.evidence?.times} game={game.id} />}
        <GameRink data={data} game={game.id} />
        <GameCues surface={surface} game={game.id} />
      </section>
    </Board>
  );
}

function NoGame({ surface, after }: { surface: Surface; after: boolean }) {
  const { data, open, visit } = surface;
  const other = after ? data.next : data.last;
  return (
    <Bare
      surface={surface}
      tab={after ? "after" : "brief"}
      lines={after ? ["No previous", "game"] : ["No upcoming", "game"]}
      aside={
        (other || visit) && (
          <Part name={after ? "Next game" : "After the game"}>
            <RowList label={after ? "Next game" : "After the game"}>
              {other && (
                <ListRow
                  name={other.title}
                  meta={[
                    dayLabel(other.startsAt, Date.now() / 1000, data.timeZone),
                    other.score ? result(other.score) : "",
                  ]
                    .filter(Boolean)
                    .join(", ")}
                  open={
                    <button
                      type="button"
                      onClick={() =>
                        open({ name: "prep", phase: after ? 0 : 2 })
                      }
                    />
                  }
                />
              )}
              {visit && (
                <ListRow
                  name="Game replays"
                  open={
                    <button
                      type="button"
                      onClick={() => visit({ page: "replays" })}
                    />
                  }
                />
              )}
            </RowList>
          </Part>
        )
      }
    />
  );
}
