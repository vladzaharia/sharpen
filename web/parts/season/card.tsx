import { ChevronRight, Repeat } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { Button, Crest, Sweater } from "../../../packages/ui/src";
import { feel } from "../../../packages/ui/src/feel";
import { move, prefersReducedMotion } from "../../../packages/ui/src/motion";
import { paintProps } from "../../../packages/ui/src/paint";
import { runOf } from "../../../packages/ui/src/poster-shape";
import { goalsOf } from "../../../src/copy";
import type { StatsLine } from "../../apps/player/api";
import { dateShort, myLineWords, plural } from "../../apps/player/shared";
import { useSeasonLinks } from "./links";
import { barsOf, bestAt, type SeasonGame, streakOf } from "./log";
import type { Look } from "./look";

/** The figure of the season and the sweater it was made in. */
export function Art({
  figure,
  person,
  colors,
  named,
}: {
  /** Nothing while it loads; no number where the sweater alone says it. */
  figure?: { number?: string; of: string };
  person: { name: string; numeral: string };
  colors?: { primary: string; secondary: string };
  /** The name over the figure, on another player's card. */
  named?: ReactNode;
}) {
  return (
    <div
      className="stride-season__card-art"
      data-who={named ? true : undefined}
      data-loading={!figure || undefined}
      style={
        figure &&
        ({
          "--run": Math.max(0.85, runOf(figure.number ?? "")),
        } as CSSProperties)
      }
    >
      {named}
      {figure && (
        <p className="stride-season__card-figure">
          {figure.number && <b>{figure.number}</b>} <span>{figure.of}</span>
        </p>
      )}
      <Sweater
        className="stride-season__card-sweater"
        number={figure ? person.numeral : ""}
        name={figure ? person.name : ""}
        colors={colors}
        // My own card names nobody else, so the sweater says whose it is.
        label={
          figure && !named
            ? [person.name, person.numeral].filter(Boolean).join(", ")
            : undefined
        }
      />
    </div>
  );
}

export function Sums({ line, goalie }: { line: StatsLine; goalie: boolean }) {
  return (
    <p className="stride-season__card-sums">
      {goalie ? (
        <>
          <span>{plural(line.goalieGames, "game")}</span>
          <span>{plural(line.saves, "save")}</span>
          <span>{plural(line.shutouts, "shutout")}</span>
        </>
      ) : (
        <>
          <span>{plural(line.games, "game")}</span>
          <span data-bar="goal">{goalsOf(line.goals)}</span>
          <span data-bar="assist">{plural(line.assists, "assist")}</span>
        </>
      )}
    </p>
  );
}

export const lineWords = (game: SeasonGame) =>
  myLineWords({ ...game, kind: "game" } as never) ?? "";
const whenWords = (game: SeasonGame) =>
  `${game.opponent.name}, ${dateShort(game.startsAt, game.zone)}`;

/** A season is at least this long: what is still to play keeps its place on the line. */
const SEASON_PLACES = 16;

/** The game it opens on. The best one stands in the side, so it is not told twice. */
function opensAt(games: SeasonGame[], told?: string) {
  if (!told) return Math.max(0, bestAt(games));
  const last = games.findLastIndex(({ id }) => id !== told);
  return Math.max(0, last);
}

/** The season under a thumb: one control, a game a step, and the game it stands on. */
export function Scrub({
  games,
  goalie,
  played,
  told,
  origin = "profile",
}: {
  played?: number;
  /** The game that stands beside the card already. */
  told?: string;
  games: SeasonGame[];
  goalie: boolean;
  origin?: "profile";
}) {
  const { Game } = useSeasonLinks();
  const [at, setAt] = useState(() => opensAt(games, told));
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const held = useRef(false);
  const game = games[Math.min(at, games.length - 1)];
  if (!game) return null;
  const { max, bars } = barsOf(games, goalie);
  const streak = streakOf(games, played);
  // Every bar is as wide in November as in March.
  const places = Math.max(games.length, played ?? 0, SEASON_PLACES);
  const choose = (next: number) => {
    const to = Math.min(games.length - 1, Math.max(0, next));
    if (to === at) return;
    feel("tick");
    setAt(to);
  };
  const point = (x: number) => {
    const row = box.current?.getBoundingClientRect();
    if (row) choose(Math.floor(((x - row.left) / row.width) * places));
  };
  return (
    <>
      <div
        ref={box}
        className="stride-season__card-scrub"
        data-streak={streak ? true : undefined}
        data-many={places > 24 || undefined}
        style={
          { "--max": max, "--n": places, "--g": games.length } as CSSProperties
        }
        onPointerDown={(event) => {
          held.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          point(event.clientX);
          // The keyboard goes on from where the finger was.
          event.preventDefault();
          input.current?.focus({ preventScroll: true });
        }}
        onPointerMove={(event) => held.current && point(event.clientX)}
        onPointerUp={() => {
          held.current = false;
        }}
        onPointerCancel={() => {
          held.current = false;
        }}
      >
        {streak && (
          <p
            className="stride-season__card-streak"
            data-early={games.length * 2 < places || undefined}
            style={{ "--k": streak.count } as CSSProperties}
          >
            <b>{streak.words}</b>
          </p>
        )}
        <ol aria-hidden className="stride-season__card-run">
          {bars.map((bar, index) => (
            <li
              key={games[index]?.id}
              data-on={games[index] === game || undefined}
              style={{ "--i": index } as CSSProperties}
            >
              <Blocks bar="assist" value={bar.assists} />
              <Blocks bar="goal" value={bar.goals} />
            </li>
          ))}
          {Array.from({ length: places - games.length }, (_, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: places with nothing in them.
            <li key={index} data-open />
          ))}
        </ol>
        <input
          ref={input}
          type="range"
          aria-label="Game"
          aria-valuetext={[whenWords(game), lineWords(game), game.score]
            .filter(Boolean)
            .join(", ")}
          min={0}
          max={games.length - 1}
          value={Math.min(at, games.length - 1)}
          onChange={(event) => choose(Number(event.target.value))}
        />
      </div>
      <Game
        className="stride-season__card-told"
        origin={origin}
        gameId={game.id}
      >
        <Crest team={game.opponent} size={32} decorative />
        <span>
          <b>{lineWords(game)}</b>
          <small>{whenWords(game)}</small>
        </span>
        <em>
          {game.score}
          <ChevronRight aria-hidden />
        </em>
      </Game>
    </>
  );
}

/** A block for every point; a goalie's saves are one tall one. */
function Blocks({ bar, value }: { bar: "goal" | "assist"; value: number }) {
  if (value <= 0) return null;
  const whole = Number.isInteger(value);
  return Array.from({ length: whole ? value : 1 }, (_, index) => (
    <i
      // biome-ignore lint/suspicious/noArrayIndexKey: equal blocks, one on the other.
      key={index}
      data-bar={bar}
      style={{ "--v": whole ? 1 : value } as CSSProperties}
    />
  ));
}

/** The dark block under the figure. */
export function Foot({ look, children }: { look: Look; children: ReactNode }) {
  const { style, ...paint } = paintProps(look.foot);
  return (
    <div
      className="stride-season__card-foot"
      {...paint}
      style={
        {
          ...style,
          "--goal": look.goal,
          "--assist": look.assist,
        } as CSSProperties
      }
    >
      {children}
    </div>
  );
}

/** The front and the back stand in one place; the card turns on its long axis. */
export function useTurn(card: RefObject<HTMLElement | null>) {
  const [back, setBack] = useState(false);
  const [turning, setTurning] = useState(false);
  const turn = async () => {
    const side = () =>
      card.current?.querySelector<HTMLElement>("[data-side]:not([hidden])");
    const now = side();
    const focus = () =>
      side()
        ?.querySelector<HTMLElement>("[data-turn]")
        ?.focus({ preventScroll: true });
    if (turning) return;
    feel("light");
    if (!now || prefersReducedMotion()) {
      flushSync(() => setBack(!back));
      focus();
      return;
    }
    const way = back ? -1 : 1;
    setTurning(true);
    await now
      .animate(
        [
          { transform: "none" },
          { transform: `rotateY(${88 * way}deg) scale(.94)` },
        ],
        { duration: 190, easing: "cubic-bezier(.5,0,.9,.6)" },
      )
      .finished.catch(() => {});
    flushSync(() => setBack(!back));
    const next = side();
    focus();
    if (next)
      await move(
        next,
        [
          { transform: `rotateY(${5 * way}deg)`, offset: 0.7 },
          { transform: "none" },
        ],
        { from: { transform: `rotateY(${-88 * way}deg) scale(.94)` }, ms: 340 },
      ).finished;
    setTurning(false);
  };
  return { back, turning, turn };
}

export function TurnButton({
  turn,
  disabled,
}: {
  turn: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      size="big"
      className="stride-season__card-turn"
      aria-label="Turn the card over"
      data-turn
      disabled={disabled}
      onClick={turn}
    >
      <Repeat aria-hidden />
    </Button>
  );
}

/** The ice of the bars while they are fetched, and where a team keeps none. */
export function ScrubWaits({ sums, busy }: { sums?: boolean; busy?: boolean }) {
  return (
    <>
      {sums && (
        <p className="stride-season__card-sums" aria-hidden>
          <span>{"\u00a0"}</span>
        </p>
      )}
      <div
        className="stride-season__card-scrub"
        data-empty
        aria-busy={busy}
        style={{ "--max": 1, "--n": 1 } as CSSProperties}
      />
      <p className="stride-season__card-told" data-empty aria-hidden>
        {"\u00a0"}
      </p>
    </>
  );
}
