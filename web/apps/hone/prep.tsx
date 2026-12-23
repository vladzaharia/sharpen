import {
  ClipboardList,
  Crosshair,
  Film,
  ListChecks,
  Shield,
  Swords,
} from "lucide-react";
import { useState } from "react";
import {
  Action,
  Actions,
  Block,
  Button,
  Climb,
  Empty,
  Poster,
  SegmentTime,
  Strip,
} from "../../../packages/ui/src";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { Slab } from "../../../packages/ui/src/slab";
import {
  benchCall,
  benchReads,
  directGames,
  forGame,
  goalieCounters,
  sharedCounters,
} from "../../../src/team/coaching/reads";
import { type Metric, topics } from "../../../src/team/coaching/topics";
import type { HoneGame } from "../../../src/team/coaching/view";
import { useTop } from "../../shell/stage";
import { clock, dayLabel, plural } from "../../team/format";
import { DrillPreview } from "./lesson/preview";
import { posterLines } from "./library-words";
import { PlusMark } from "./mark";
import { Board } from "./prep-board";
import { chosen, type Read, result, role } from "./prep-words";
import { Control } from "./review/control";
import { GameCues } from "./review/focus";
import { matchup, type Surface, scout } from "./review/model";
import { GameRink } from "./review/personal";
import { drillFor } from "./training-choice";

/** A club without a color of its own stands on plain steel. */
export const paintOf = (color?: string): Paint =>
  color ? { team: color } : "steel";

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
        choose={choose}
        surface={surface}
        leave={() => go(0)}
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
  const direct = against ? matchup(data, against) : undefined;
  const met = direct
    ? directGames(direct).filter((g) => !after || g.id === game.id)
    : [];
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
            dayLabel(game.startsAt)
          )
        ) : (
          <SegmentTime time={clock(game.startsAt)} />
        )
      }
      items={items}
      selected={selected}
      choose={choose}
      label={after ? "In this game" : "Their other habits"}
      empty={<Empty>No team cues yet.</Empty>}
      main={
        !after &&
        items.length > 0 && (
          <Button variant="primary" size="big" onClick={() => go(1)}>
            <ListChecks aria-hidden /> Bench cues
          </Button>
        )
      }
    >
      <section {...paintProps("snow")} className="hone-prep__list">
        {after && <Control times={data.evidence?.times} game={game.id} />}
        <GameRink data={data} game={game.id} />
        <GameCues surface={surface} game={game.id} />
        <Actions>
          <Action
            sign={<ClipboardList />}
            onClick={() =>
              open({ name: "team", game: after ? game.id : undefined })
            }
          >
            Team findings
          </Action>
          {surface.visit && (
            <Action
              sign={<Film />}
              onClick={() => surface.visit?.({ page: "replays" })}
            >
              Game replays
            </Action>
          )}
        </Actions>
      </section>
      {side && (
        <Strip
          paint="black"
          sign={<Crosshair />}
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
              name="Before the game"
              fact={data.next.title}
              onPress={() => go(0)}
            />
          )
        : data.last && (
            <Strip
              paint="snow"
              name="After the game"
              fact={data.last.title}
              onPress={() => go(2)}
            />
          )}
    </Board>
  );
}

/** One call at a time in letters that are read from the bench. */
function Bench({
  surface,
  items,
  selected,
  choose,
  leave,
}: {
  surface: Surface;
  items: Read[];
  selected?: Metric | null;
  choose(key: Metric): void;
  leave(): void;
}) {
  useTop("danger");
  const read = chosen(items, selected);
  if (!read) return null;
  const at = items.indexOf(read);
  const { finding, subject } = read;
  const { key } = finding;
  const topic = topics[key];
  const keeper = subject.kind === "scout" ? goalieCounters[key] : undefined;
  const drill = drillFor(key);
  // The first sentence is the call, the rest is read under it.
  const short = benchCall(key);
  const [first = short] = short.split(/(?<=\.) /);
  const call = first.replace(/\.$/, "");
  const more =
    short.slice(first.length).trim() ||
    (short === topic.action ? "" : topic.action);
  return (
    <section
      {...paintProps("danger")}
      className="hone-prep__bench"
      aria-label="Bench cues"
    >
      <Climb wide>
        <span className="hone-prep__club">
          {role(key)}
          <small>
            {subject.kind === "scout" ? "Their" : "Our"}{" "}
            {topic.name.toLowerCase()}
          </small>
        </span>
      </Climb>
      <div className="hone-prep__call" key={key} aria-live="polite">
        <Poster as="h2" lines={posterLines(call)} />
        {more && <p>{more}</p>}
        {keeper && (
          <button
            type="button"
            className="hone-prep__keeper"
            onClick={() =>
              subject.kind === "scout" &&
              surface.open({
                name: "film",
                subject: { ...subject, goalie: true },
                key,
              })
            }
          >
            <Shield aria-hidden />
            <span>
              <strong>Goalie</strong> {keeper.action}
            </span>
          </button>
        )}
      </div>
      {drill && (
        <div className="hone-prep__board-ice">
          <DrillPreview x={drill.x} className="hp-route" />
        </div>
      )}
      <div className="hone-prep__jobs">
        {items.length > 1 && (
          <Slab
            label="Cues"
            value={String(at)}
            options={items.map((item, i) => ({
              value: String(i),
              label: String(i + 1),
              say: `${i + 1}, ${benchCall(item.finding.key)}`,
            }))}
            onChange={(to) => {
              const next = items[Number(to)];
              if (next) choose(next.finding.key);
            }}
          />
        )}
        <Button onClick={leave}>Close</Button>
      </div>
    </section>
  );
}

function NoGame({ surface, after }: { surface: Surface; after: boolean }) {
  useTop("black");
  const [ice] = useState(() => drillFor("press2"));
  return (
    <div className="hone-prep__board" data-bare="">
      <Block
        id="none"
        paint="black"
        shut={{
          sign: <PlusMark label="Hone+" />,
          name: after ? "After the game" : "Before the game",
        }}
      >
        <div className="hone-prep__bare">
          {ice && <DrillPreview x={ice.x} className="hp-route" />}
        </div>
        <div className="hone-prep__words">
          <Poster
            as="h2"
            lines={after ? ["No previous", "game."] : ["No upcoming", "game."]}
          />
          <div className="hone-prep__duo">
            {after && surface.data.next && (
              <Button
                variant="primary"
                size="big"
                onClick={() => surface.open({ name: "prep", phase: 0 })}
              >
                Open prep
              </Button>
            )}
            <Button
              size="big"
              onClick={() => surface.open({ name: "scouting" })}
            >
              Opponents
            </Button>
          </div>
        </div>
      </Block>
    </div>
  );
}
