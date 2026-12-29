import { ChevronRight, Film, ListPlus, Maximize, Tv } from "lucide-react";
import { Button, Crest } from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import {
  benchReads,
  forGame,
  sharedCounters,
} from "../../../src/team/coaching/reads";
import type { Metric } from "../../../src/team/coaching/topics";
import type { HoneGame } from "../../../src/team/coaching/view";
import { dayLabel } from "../../team/format";
import { ALL_FILM } from "./one/names";
import { Row, Rows } from "./one/row";
import { Bench } from "./prep-bench";
import { Board, Jobs } from "./prep-board";
import { paintOf } from "./prep-paint";
import { Bare, idOf, opponentOf, Part, Strengths } from "./prep-place";
import { ScoutGames, scoutGames } from "./prep-scout";
import { Counted, Cues } from "./prep-verdict";
import { chosen, jobs, type Read, result, verdicts } from "./prep-words";
import { toWorkOn, workOn } from "./prep-work";
import { Control } from "./review/control";
import { GameCues } from "./review/focus";
import { type Surface, scout, strengthOf } from "./review/model";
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
  const begun = next ? (next.startsAt <= now ? 1 : 0) : last ? 2 : 0;
  // The bench's cues stand in the brief, and so does their old address.
  const at = phase === 3 ? 0 : (phase ?? begun);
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
              ? surface.stepOut({ name: "prep", phase: 0, key: selected })
              : surface.open({ name: "prep", phase: 0, key: selected })
          }
        />
      </>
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
  const theirs = against ? strengthOf(data, against) : undefined;
  const played = after ? verdicts(data, side, game, items) : [];
  const shown = chosen(items, selected);
  const counted = played.find((v) => v.finding.key === shown?.finding.key);
  const target = after ? toWorkOn(items, selected) : undefined;
  const job = target && workOn(surface, target);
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
      under={
        played.length > 0 && (
          <Cues verdicts={played} opponent={side?.name} choose={choose} />
        )
      }
      pictures={after ? "In this game" : undefined}
      counted={!after || Boolean(counted)}
      empty={["No team", "cues yet"]}
      main={
        job && (
          <Button
            variant="ink"
            size="big"
            wide
            disabled={job.disabled}
            onClick={job.press}
          >
            <ListPlus aria-hidden /> {job.words}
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
                  wide
                  onClick={() =>
                    open({ name: "prep", phase: 1, key: shown.finding.key })
                  }
                >
                  <Maximize aria-hidden /> Full screen
                </Button>
              </Part>
            )}
            {!after && theirs && <Strengths block={theirs} />}
            <After surface={surface} game={after ? game.id : undefined} />
          </>
        ),
      }}
    >
      <section {...paintProps("black")} className="hone-prep__list">
        {after && <Control times={data.evidence?.times} game={game.id} />}
        <GameRink data={data} game={game.id} />
        <GameCues surface={surface} game={game.id} />
      </section>
    </Board>
  );
}

/** Where the played games are looked at: the last one first, with what held. */
export function After({ surface, game }: { surface: Surface; game?: string }) {
  const { data, open, visit } = surface;
  const played = data.last?.id !== game && data.last;
  // Only another club's game has a page of its own after it.
  const last =
    played && played.kind !== "practice" && played.kind !== "scrimmage"
      ? played
      : undefined;
  const to = <ChevronRight aria-hidden />;
  return (
    <Part name="After the game">
      <Rows label="After the game" small>
        {last && (
          <Row
            item={last.id}
            still={
              <Crest
                team={{ name: last.title, colour: last.color ?? null }}
                size={28}
                decorative
              />
            }
            name={last.title}
            end={last.score ? result(last.score) : to}
            onOpen={() => open({ name: "prep", phase: 2 })}
          />
        )}
        <Row
          still={<Film aria-hidden />}
          name="Reviews"
          end={to}
          onOpen={() => open({ name: "team", game })}
        />
        {visit && (
          <Row
            still={<Tv aria-hidden />}
            name={ALL_FILM}
            end={to}
            onOpen={() => visit({ page: "replays" })}
          />
        )}
      </Rows>
    </Part>
  );
}

function NoGame({ surface, after }: { surface: Surface; after: boolean }) {
  const { data, open, visit } = surface;
  const other = after ? data.next : undefined;
  return (
    <Bare
      surface={surface}
      tab={after ? "after" : "brief"}
      lines={after ? ["No previous", "game"] : ["No upcoming", "game"]}
      aside={
        <>
          {other && (
            <Part name="Next game">
              <Rows label="Next game" plain small>
                <Row
                  name={other.title}
                  fact={dayLabel(
                    other.startsAt,
                    Date.now() / 1000,
                    data.timeZone,
                  )}
                  end={<ChevronRight aria-hidden />}
                  onOpen={() => open({ name: "prep", phase: 0 })}
                />
              </Rows>
            </Part>
          )}
          <After surface={surface} />
        </>
      }
    >
      <ScoutGames visit={visit} />
    </Bare>
  );
}
