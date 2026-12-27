import { ChevronLeft, ChevronRight, Film, Play, Timer } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  Action,
  Actions,
  Block,
  Button,
  Climb,
  IconButton,
  Poster,
} from "../../../packages/ui/src";
import { paintProps } from "../../../packages/ui/src/paint";
import type { Learning } from "../../../src/team/coaching/learning-types";
import type { ScrimmageResource } from "../../../src/team/coaching/scrimmage-resources";
import { teamExamples } from "../../../src/team/coaching/scrimmage-review";
import type { Scrimmage } from "../../../src/team/coaching/scrimmage-types";
import { useRemembered } from "../../shell/memory";
import { Styles } from "../../shell/styles";
import { FilmRuler, FilmStill, plusPaint, Reel, useFilm } from "./film";
import { posterLines } from "./library-words";
import { PlusMark } from "./mark";
import { BareIce } from "./prep-rink";
import { replayClock } from "./replay/clock";
import { useWide } from "./replay/use-wide";
import styles from "./team-lesson.css?url";

type Props = {
  session: Scrimmage;
  guide?: Learning;
  /** The line of the page: what it is and when. */
  name: string;
  fact?: ReactNode;
  /** What picks the team or the player. */
  head?: ReactNode;
  /** What picks the game, under the play. */
  games?: ReactNode;
  /** Whose shifts the plays were on, for a linked skater. */
  whose?: string;
  busy?: boolean;
  learn?(card: string): void;
  watch?(item: ScrimmageResource): void;
  /** The whole game on film. */
  replay?(): void;
  actions?: ReactNode;
};

/** One scrimmage as a lesson: a play on film, what to do next time, and the
 * other plays of that game under it. */
export function TeamLesson(props: Props) {
  const { session, guide, name, fact, games, whose } = props;
  const linked = whose === undefined ? undefined : session.myNumber;
  const { story, lead } = teamExamples(session, guide);
  const { items } = teamExamples(session, guide, linked);
  const plays = [...items].sort((a, b) => a.jump.at - b.jump.at);
  // Held for the way back from the film or the practice.
  const [id, setId] = useRemembered<string | undefined>(
    `hone.lesson.${session.date}`,
    undefined,
  );
  const item =
    plays.find((p) => p.card.id === (id ?? lead?.card.id)) ?? plays[0];
  const wide = useWide();
  const board = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  // The picture that was pressed is the film now: go on from the words.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new play
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    board.current?.scrollIntoView({ block: "start" });
    board.current
      ?.querySelector<HTMLElement>(".hone-prep__words")
      ?.focus({ preventScroll: true });
  }, [id]);
  const head = props.head && (
    <div className="hone-prep__pick">{props.head}</div>
  );
  return (
    <div className="hone-prep__board" ref={board}>
      <Styles href={styles} />
      <Block
        id="lesson"
        paint={plusPaint}
        shut={{ sign: <PlusMark label="Hone+" />, name, fact }}
      >
        {!(wide && item) && head}
        {item ? (
          <Lesson
            {...props}
            head={wide && head}
            wide={wide}
            item={item}
            plays={plays}
            story={story}
            turn={setId}
            choose={(next) => {
              pressed.current = true;
              setId(next);
            }}
          />
        ) : (
          <BareIce lines={[story.score, `vs ${session.opponent}`]}>
            <p className="hone-prep__say">{story.text}</p>
            {props.replay && (
              <div className="hone-prep__duo">
                <Button
                  variant="primary"
                  size="big"
                  disabled={props.busy}
                  onClick={props.replay}
                >
                  <Play aria-hidden /> Watch replay
                </Button>
              </div>
            )}
            {games}
            {props.actions && <Actions>{props.actions}</Actions>}
          </BareIce>
        )}
      </Block>
    </div>
  );
}

function Lesson({
  session,
  item,
  plays,
  story,
  head,
  games,
  whose,
  wide,
  busy,
  learn,
  watch,
  replay,
  actions,
  turn,
  choose,
}: Props & {
  item: ScrimmageResource;
  plays: ScrimmageResource[];
  story: ReturnType<typeof teamExamples>["story"];
  wide: boolean;
  turn(id: string): void;
  choose(id: string): void;
}) {
  const { card, jump, shift } = item;
  const at = plays.indexOf(item);
  const step = (by: number) => {
    const next = plays[(at + by + plays.length) % plays.length];
    if (next) turn(next.card.id);
  };
  const others = plays.filter((p) => p !== item);
  const line = (
    <p className="hone-prep__sample">
      <strong>{story.score}</strong> <b>vs {session.opponent}</b>
    </p>
  );
  return (
    <div className="hone-prep__habit">
      {!wide && line}
      <Picture key={card.id} item={item} />
      <div className="hone-prep__words" tabIndex={-1}>
        {head}
        {wide && line}
        <Poster
          as="h2"
          lines={
            card.title.length < 18 ? [card.title] : posterLines(card.title)
          }
        />
        <div className="hone-team-lesson__turn">
          <span>
            {replayClock(jump.at)}
            {whose && shift !== undefined && (
              <>
                {" · "}
                <span className="hone-team-lesson__shift">
                  {`During ${whose} shift ${shift}`}
                </span>
              </>
            )}
          </span>
          {plays.length > 1 && (
            <span className="hone-team-lesson__step">
              <span role="status">
                {at + 1} of {plays.length}
              </span>
              <IconButton
                label="Previous example"
                variant="quiet"
                onClick={() => step(-1)}
              >
                <ChevronLeft aria-hidden />
              </IconButton>
              <IconButton
                label="Next example"
                variant="quiet"
                onClick={() => step(1)}
              >
                <ChevronRight aria-hidden />
              </IconButton>
            </span>
          )}
        </div>
        {card.scene && <p className="hone-prep__say">{card.scene.read}</p>}
        <dl className="hone-prep__does">
          <div>
            <dt>Next time</dt>
            <dd>{card.lesson.cue}</dd>
          </div>
          <div>
            <dt>The game</dt>
            <dd>{story.text}</dd>
          </div>
        </dl>
        {card.scene?.limit && (
          <p className="hone-team-lesson__limit">{card.scene.limit}</p>
        )}
        <div className="hone-prep__duo">
          {learn && (
            <Button
              variant="primary"
              size="big"
              disabled={busy}
              onClick={() => learn(card.id)}
            >
              <Timer aria-hidden /> Practice from film
            </Button>
          )}
          {watch && (
            <Button size="big" disabled={busy} onClick={() => watch(item)}>
              <Play aria-hidden /> Watch {replayClock(jump.at)}
            </Button>
          )}
        </div>
        {games}
        {(replay || actions) && (
          <Actions>
            {replay && <WholeGame busy={busy} replay={replay} />}
            {actions}
          </Actions>
        )}
      </div>
      {others.length > 0 && (
        <div
          {...(wide ? paintProps("black") : undefined)}
          className="hone-prep__below"
        >
          <Others plays={others} whose={whose} choose={choose} />
        </div>
      )}
    </div>
  );
}

function WholeGame({ busy, replay }: { busy?: boolean; replay(): void }) {
  return (
    <Action sign={<Film />} disabled={busy} onClick={replay}>
      Watch replay
    </Action>
  );
}

/** The seconds around the play, to the edge, with its controls below. */
export function Picture({ item: { card, jump } }: { item: ScrimmageResource }) {
  const film = useFilm(
    {
      id: jump.id,
      start: jump.start ?? Math.max(0, jump.at - 4),
      end: jump.at + 4,
    },
    jump.at,
  );
  return (
    <div {...paintProps("black")} className="hone-prep__picture">
      <div className="hone-prep__film">
        <Reel film={film} label={card.title} draws bleed />
      </div>
      <FilmRuler film={film} label="Time of the clip" bleed />
    </div>
  );
}

export const SHOWN = 8;

function Others({
  plays,
  whose,
  choose,
}: {
  plays: ScrimmageResource[];
  whose?: string;
  choose(id: string): void;
}) {
  const [all, setAll] = useState(false);
  const title = plays.every((p) => p.card.source === "highlight")
    ? "Highlights"
    : "More team plays";
  return (
    <section className="hone-prep__clips">
      <Climb as="h2">{title}</Climb>
      <ul className="hone-prep__seen hone-team-lesson__more" aria-label={title}>
        {(all ? plays : plays.slice(0, SHOWN)).map(({ card, jump, shift }) => (
          <li key={card.id}>
            <button
              type="button"
              className="hone-prep__other"
              onClick={() => choose(card.id)}
            >
              <span className="hone-prep__still">
                <FilmStill film={{ id: jump.id }} at={jump.at} draws follows>
                  {replayClock(jump.at)}
                </FilmStill>
              </span>
              <b>{card.title}</b>
              {whose && shift !== undefined && <small>Shift {shift}</small>}
            </button>
          </li>
        ))}
      </ul>
      {!all && plays.length > SHOWN && (
        <Button onClick={() => setAll(true)}>
          All {plays.length + 1} plays
        </Button>
      )}
    </section>
  );
}
