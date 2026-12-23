import { Eye, Film, Target, Timer, Tv } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import type { BlockProps } from "../../../../packages/ui/src";
import {
  Action,
  Actions,
  Button,
  Climb,
  Foot,
} from "../../../../packages/ui/src";
import { goalieCounters } from "../../../../src/team/coaching/reads";
import type { ReplayListing } from "../../../../src/team/coaching/replay-format";
import { topics } from "../../../../src/team/coaching/topics";
import { plural } from "../../../team/format";
import type { HubData } from "../data";
import {
  DrillRow,
  FilmRuler,
  momentStills,
  plusPaint,
  Reel,
  useFilm,
  useStills,
} from "../film";
import type { HomeProps } from "../hub";
import { dayName } from "../jobs";
import { PlusMark } from "../mark";
import { Answer, answered } from "../replay/answer";
import { type Moment, moments } from "../replay/moments";
import { drillFor, setupCode } from "../training-choice";

export type Clips = { game: ReplayListing; list: Moment[] };

/** The latest game with plays that were looked at. */
export function latestClips(data: HubData, staff: boolean): Clips | undefined {
  for (const game of data.replays ?? []) {
    // A goalie is shown what a goalie answers, never a skater's play.
    const list = moments(data, game, staff).flatMap(({ moment }) =>
      moment && (!moment.goalie || inNet(moment.key)) ? [moment] : [],
    );
    // A clip with something to do next time comes before one to repeat.
    const asks = (moment: Moment) => (answered(moment, moment.goalie) ? 0 : 1);
    if (list.length)
      return { game, list: list.toSorted((a, b) => asks(a) - asks(b)) };
  }
}

const inNet = (key: Moment["key"]) =>
  topics[key].kind === "goalie" || !!goalieCounters[key];

export type Shown = { index: number; side: "film" | "do" };

export function clipsBlock(
  props: HomeProps,
  { game, list }: Clips,
  shown: Shown,
  show: (next: Shown) => void,
): Omit<BlockProps, "id"> {
  const { data } = props;
  const line = {
    sign: <PlusMark label="Hone+" />,
    name: `${dayName(game.startsAt, data.now)}, ${game.opponent}`,
    fact: list.length === 1 ? "1 clip" : `${list.length} clips`,
  };
  const index = Math.min(shown.index, list.length - 1);
  const moment = list[index];
  return {
    paint: plusPaint,
    quiet: shown.side === "film",
    shut: line,
    opened: line,
    children: moment && (
      <Body
        key={moment.id}
        {...props}
        game={game}
        list={list}
        moment={moment}
        index={index}
        side={shown.side}
        show={show}
      />
    ),
  };
}

function Body({
  data,
  staff,
  go,
  jump,
  game,
  list,
  moment,
  index,
  side,
  show,
}: HomeProps & {
  game: ReplayListing;
  list: Moment[];
  moment: Moment;
  index: number;
  side: Shown["side"];
  show(next: Shown): void;
}) {
  const film = useFilm(
    { id: game.id, start: moment.start, end: moment.end },
    moment.decision,
  );
  const { near, pictures } = useStills(
    moment.clip ? momentStills({ id: moment.clip, stills: moment.stills }) : {},
  );
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const [strip, setStrip] = useState<HTMLElement | null>(null);
  const own = drillFor(moment.key, moment.goalie);
  return (
    <>
      <div className="hone-home__film" ref={near}>
        <Reel
          film={film}
          label={`${dayName(game.startsAt, data.now)}, ${game.opponent}`}
          picture={pictures.decision ?? pictures.before}
          bleed
        />
        <div
          className="hone-home__stage"
          data-side={side}
          ref={setStage}
          aria-hidden={side === "film" || undefined}
        />
      </div>
      <div className="hone-home__strip" ref={setStrip} />
      {side === "film" && (
        <FilmRuler film={film} label="Time of the clip" bleed />
      )}
      <div className="hone-home__say">
        <Answer
          moment={moment}
          film={film}
          goalie={moment.goalie}
          side={side}
          onSide={(next) => show({ index, side: next })}
          stage={stage}
          strip={strip}
          under
          self={staff ? undefined : (data.practice?.self?.number ?? "You")}
        />
      </div>
      <div className="hone-home__duo">
        {own ? (
          <Button
            variant="primary"
            size="big"
            onClick={() => go(own.i, own.detail)}
          >
            <Timer aria-hidden /> Start drill
          </Button>
        ) : null}
        {list.length > 1 && (
          <Button
            size="big"
            onClick={() =>
              show({ index: (index + 1) % list.length, side: "film" })
            }
          >
            Next clip
          </Button>
        )}
      </div>
      <Fixes data={data} game={game} list={list} go={go} narrow />
      <Foot>
        <Actions>
          {jump && (
            <Action
              sign={<Tv />}
              onClick={() =>
                jump({ kind: "replay", id: game.id, at: moment.decision })
              }
            >
              Full replay
            </Action>
          )}
          <Action
            sign={<Eye />}
            onClick={() => go(staff ? "team" : "findings")}
          >
            {staff ? "Team findings" : "My review"}
          </Action>
          {data.learning?.cards[0] && (
            <Action
              sign={<Target />}
              onClick={() =>
                go(
                  "focus",
                  (staff ? data.learning?.team : data.learning?.personal)?.id ??
                    data.learning?.cards[0]?.id,
                )
              }
            >
              {staff ? "Game focus" : "My focus"}
            </Action>
          )}
          <Action sign={<Film />} onClick={() => go("replays")}>
            Game replays
          </Action>
        </Actions>
      </Foot>
    </>
  );
}

/** The drills for what the film showed. A desktop has them beside the film. */
export function Fixes({
  data,
  game,
  list,
  go,
  narrow,
}: Pick<HomeProps, "data" | "go"> & Clips & { narrow?: boolean }) {
  const fixes = useMemo(() => fixesOf(list), [list]);
  if (!fixes.length) return null;
  const done = (i: number) =>
    data.practice.log.some(
      (log) => log.at > game.startsAt + game.seconds && log.drills.includes(i),
    );
  const count = fixes.filter(({ i }) => done(i)).length;
  return (
    <section
      className="hone-home__row hone-home__fix"
      data-narrow={narrow || undefined}
    >
      <Heading
        fact={count > 0 && `${count} of ${plural(fixes.length, "drill")}`}
      >
        The fix
      </Heading>
      <DrillRow
        label="The fix"
        across={3}
        drills={fixes.map(({ i, x }) => ({
          id: String(i),
          drill: x,
          name: x.title,
          note: `${x.minutes} min`,
          done: done(i),
        }))}
        onPick={(id) => {
          const fix = fixes.find(({ i }) => String(i) === id);
          if (fix) go(fix.i, setupCode(fix.x));
        }}
      />
    </section>
  );
}

/** A large line on the slope with its figure right behind it. */
export function Heading({
  children,
  fact,
}: {
  children: ReactNode;
  fact?: ReactNode;
}) {
  return (
    <div className="hone-home__head">
      <Climb as="h3">
        {children}
        {fact && <small>{fact}</small>}
      </Climb>
    </div>
  );
}

/** One drill for each kind of play on the film, three at most. */
export function fixesOf(list: readonly Pick<Moment, "key" | "goalie">[]) {
  const fixes = new Map<number, NonNullable<ReturnType<typeof drillFor>>>();
  for (const { key, goalie } of list) {
    const fix = drillFor(key, goalie);
    if (fix && !fixes.has(fix.i)) fixes.set(fix.i, fix);
    if (fixes.size === 3) break;
  }
  return [...fixes.values()];
}
