import {
  Binoculars,
  Film,
  Flag,
  ListChecks,
  Swords,
  TrafficCone,
  Tv,
} from "lucide-react";
import {
  Action,
  Actions,
  Button,
  ListRow,
  RowList,
  SegmentTime,
  Strip,
} from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import {
  benchReads,
  directGames,
  forGame,
  sharedCounters,
} from "../../../src/team/coaching/reads";
import type { Metric } from "../../../src/team/coaching/topics";
import type { HoneGame } from "../../../src/team/coaching/view";
import { useTop } from "../../shell/stage";
import { clock, dayLabel, plural } from "../../team/format";
import { HowTheyPlay } from "./how-they-play";
import { Bench } from "./prep-bench";
import { Board } from "./prep-board";
import { paintOf } from "./prep-paint";
import { Nothing } from "./prep-rink";
import { Counted, Cues } from "./prep-verdict";
import {
  chosen,
  gameDay,
  jobs,
  type Read,
  result,
  verdicts,
} from "./prep-words";
import { toWorkOn, workOn } from "./prep-work";
import { Control } from "./review/control";
import { GameCues } from "./review/focus";
import { matchup, type Surface, scout, strengthOf } from "./review/model";
import { GameRink } from "./review/personal";
import { Strength } from "./strength";

/** Only a league game is played against a club that can be scouted. */
const opponentOf = ({ kind, opponent }: HoneGame) =>
  kind === "game" || kind === "playoff" ? opponent : undefined;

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
  const go = (to: number) =>
    surface.open({ name: "prep", phase: to, key: undefined });
  const choose = (key: Metric) =>
    surface.select({ name: "prep", phase: at, key });
  if (at === 1 && items.length)
    return (
      <Bench
        items={items}
        selected={selected}
        theirs={game.color}
        choose={choose}
        surface={surface}
        leave={() =>
          surface.stepOut ? surface.stepOut({ name: "prep", phase: 0 }) : go(0)
        }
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
      go={go}
    />
  );
}

function Sheet({
  surface,
  game,
  after,
  items,
  selected,
  choose,
  go,
}: {
  surface: Surface;
  game: HoneGame;
  after: boolean;
  items: Read[];
  selected?: Metric | null;
  choose(key: Metric): void;
  go(phase: number): void;
}) {
  const { data, open } = surface;
  const paint = after ? "snow" : paintOf(game.color);
  useTop(paint);
  const against = opponentOf(game);
  const side = against ? scout(data, against) : undefined;
  const theirs = against ? strengthOf(data, against) : undefined;
  const direct = against ? matchup(data, against) : undefined;
  const met = direct
    ? directGames(direct).filter((g) => !after || g.id === game.id)
    : [];
  const played = after ? verdicts(data, side, game, items) : [];
  const shown = chosen(items, selected);
  const counted = played.find((v) => v.finding.key === shown?.finding.key);
  const target = after ? toWorkOn(items, selected) : undefined;
  const job = target && workOn(surface, target);
  return (
    <Board
      surface={surface}
      paint={paint}
      name={game.title}
      fact={
        after ? (
          game.score ? (
            result(game.score)
          ) : (
            dayLabel(game.startsAt, Date.now() / 1000, data.timeZone)
          )
        ) : (
          <>
            {gameDay(game.startsAt, data.now, data.timeZone)}{" "}
            <SegmentTime time={clock(game.startsAt, data.timeZone)} />
          </>
        )
      }
      items={items}
      selected={selected}
      choose={choose}
      head={counted && <Counted of={counted} zone={data.timeZone} />}
      counted={Boolean(counted)}
      under={
        played.length > 0 && (
          <Cues verdicts={played} opponent={side?.name} choose={choose} />
        )
      }
      jobs={after ? undefined : jobs(data, game.unit, items, shown)}
      label={after ? "In this game" : "Their other habits"}
      pictures
      actions={
        <>
          <Action
            sign={<Film />}
            onClick={() =>
              open({ name: "team", game: after ? game.id : undefined })
            }
          >
            Reviews
          </Action>
          {surface.visit && (
            <Action
              sign={<Tv />}
              onClick={() => surface.visit?.({ page: "replays" })}
            >
              Game replays
            </Action>
          )}
        </>
      }
      empty={["No team", "cues yet"]}
      main={
        job ? (
          <Button
            variant="primary"
            size="big"
            disabled={job.disabled}
            onClick={job.press}
          >
            <TrafficCone aria-hidden /> {job.words}
          </Button>
        ) : (
          !after &&
          items.length > 0 && (
            <Button variant="primary" size="big" onClick={() => go(1)}>
              <ListChecks aria-hidden /> Bench cues
            </Button>
          )
        )
      }
    >
      <section {...paintProps(paint)} className="hone-prep__list">
        {!after && theirs && <Strength block={theirs} />}
        {!after && against && <HowTheyPlay surface={surface} id={against} />}
        {after && <Control times={data.evidence?.times} game={game.id} />}
        <GameRink data={data} game={game.id} />
        <GameCues surface={surface} game={game.id} />
      </section>
      {side && (
        <Strip
          paint="black"
          sign={<Binoculars />}
          name="Scouting"
          fact={plural(side.findings.length, "habit")}
          onPress={() =>
            open({
              name: "opponent",
              id: side.id,
              game: after ? game.id : undefined,
            })
          }
        />
      )}
      {met.length > 0 && direct && (
        <Strip
          paint="steel"
          sign={<Swords />}
          name="Head to head"
          fact={plural(met.length, "meeting")}
          onPress={() =>
            open({
              name: "match",
              id: direct.id,
              game: after ? game.id : undefined,
            })
          }
        />
      )}
      {after
        ? data.next && (
            <Strip
              paint={paintOf(data.next.color)}
              sign={<ListChecks />}
              name="Before the game"
              fact={data.next.title}
              onPress={() => go(0)}
            />
          )
        : data.last && (
            <Strip
              paint="snow"
              sign={<Flag />}
              name="After the game"
              fact={data.last.title}
              onPress={() => go(2)}
            />
          )}
    </Board>
  );
}

function NoGame({ surface, after }: { surface: Surface; after: boolean }) {
  const { data, open, visit } = surface;
  const other = after ? data.next : data.last;
  return (
    <Nothing
      name={after ? "After the game" : "Before the game"}
      lines={after ? ["No previous", "game"] : ["No upcoming", "game"]}
    >
      {other && <h2>{after ? "Next game" : "Last game"}</h2>}
      {other && (
        <RowList label={after ? "Next game" : "Last game"}>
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
                onClick={() => open({ name: "prep", phase: after ? 0 : 2 })}
              />
            }
          />
        </RowList>
      )}
      <Actions>
        <Action
          sign={<Binoculars />}
          onClick={() => open({ name: "scouting" })}
        >
          Opponents
        </Action>
        {visit && (
          <Action sign={<Tv />} onClick={() => visit({ page: "replays" })}>
            Game replays
          </Action>
        )}
      </Actions>
    </Nothing>
  );
}
