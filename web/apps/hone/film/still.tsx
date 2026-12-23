import { Play } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useReducedMotion } from "../../../../packages/ui/src";
import { useSignal } from "../../../offline/signal";
import {
  type FilmSource,
  type Playhead,
  useFilm,
  useFilmValue,
} from "./playhead";
import { Shot } from "./shot";
import href from "./still.css?url";
import { useStops } from "./stops";
import { FilmStyles } from "./styles";

type Common = {
  /** The film, and the second the picture shows. */
  film: Pick<FilmSource, "id" | "camera">;
  at: number;
  /** How long it plays, and how long before that second it begins. */
  seconds?: number;
  lead?: number;
  /** The address of a picture. Without one the field shows its sign. */
  picture?: string;
  /** What kind of thing it is, where there is no picture of it. */
  sign?: ReactNode;
  /** Takes the picture from the film itself once it is in view. */
  draws?: boolean;
  /** A time or a name on its lower edge. */
  children?: ReactNode;
  /** As wide as its place. `bleed` goes on to the edges of the page. */
  wide?: boolean;
  bleed?: boolean;
  /** Plays once by itself when most of it is in view. */
  plays?: boolean;
};
export type FilmStillProps = Common &
  (
    | {
        /** Named by what it shows: "Your goal". */
        label: string;
        follows?: undefined;
      }
    | {
        /** It stands in a link, a button or a row and plays with that. */
        follows: true;
        label?: undefined;
      }
  );

/** A frame of the film that plays a few seconds, silent, when it is pointed
 * at, focused or pressed. One at a time. */
export function FilmStill({
  film: { id, camera },
  at,
  seconds = 3.6,
  lead = 1.4,
  picture,
  sign,
  draws,
  children,
  wide,
  bleed,
  plays,
  label,
  follows,
}: FilmStillProps) {
  const start = Math.max(0, at - lead);
  const film = useFilm({ id, camera, start, end: start + seconds }, at);
  const box = useRef<HTMLElement>(null);
  const still = useReducedMotion();
  const online = useSignal().on;
  const playing = useFilmValue(film, (state) => state.playing);
  const shown = useFilmValue(film, (state) => state.shown);
  const paints = !!draws && !picture;
  const stop = useCallback(() => {
    if (!film.state.playing) return;
    film.pause();
    film.seek(at);
  }, [film, at]);
  const begin = useCallback(() => {
    if (!online || film.state.playing) return;
    if (film.state.seconds !== start) film.seek(start);
    film.play();
  }, [film, online, start]);
  useStops(box, playing, stop);
  const [seen, setSeen] = useState(false);
  const see = useCallback(() => setSeen(true), []);
  const lost = useFilmValue(film, (state) => state.trouble === "signal");
  // One that the signal cut short is seen afresh when that is back.
  useSeen(box, !!plays && !still && online, 0.6, begin, 500, film, lost);
  useSeen(box, paints && online, 0, see, 0, film);
  useProgress(box, film, start, seconds, playing);

  // It ran to its end: back to the frame it stands for.
  const ended = useFilmValue(film, (state) => state.ended);
  useEffect(() => {
    if (ended && paints) film.seek(at);
  }, [ended, paints, film, at]);

  useEffect(() => {
    const host = follows
      ? box.current?.closest<HTMLElement>(
          "a, button, [role=button], [data-plays], li",
        )
      : box.current;
    if (!host) return;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const enter = ({ pointerType }: PointerEvent) => {
      if (pointerType === "mouse" && !still) soon = setTimeout(begin, 140);
    };
    const leave = ({ pointerType }: PointerEvent) => {
      clearTimeout(soon);
      if (pointerType === "mouse") stop();
    };
    // A finger that moves on is scrolling: film waits to see which it is.
    let held: ReturnType<typeof setTimeout> | undefined;
    let from = { x: 0, y: 0 };
    const rest = () => {
      clearTimeout(held);
      held = undefined;
    };
    const down = ({ pointerType, clientX, clientY }: PointerEvent) => {
      if (!follows || pointerType === "mouse" || still) return;
      from = { x: clientX, y: clientY };
      held = setTimeout(() => {
        held = undefined;
        begin();
      }, 180);
    };
    const move = ({ clientX, clientY }: PointerEvent) => {
      if (held && Math.hypot(clientX - from.x, clientY - from.y) > 8) rest();
    };
    const up = () => {
      if (!held) return;
      rest();
      begin();
    };
    const scrolled = () => {
      rest();
      stop();
    };
    const focus = ({ target }: FocusEvent) => {
      if (!still && (target as Element).matches(":focus-visible")) begin();
    };
    const blur = ({ relatedTarget }: FocusEvent) => {
      if (!host.contains(relatedTarget as Node | null)) stop();
    };
    host.addEventListener("pointerenter", enter);
    host.addEventListener("pointerleave", leave);
    host.addEventListener("pointerdown", down);
    host.addEventListener("pointermove", move);
    host.addEventListener("pointerup", up);
    host.addEventListener("pointercancel", scrolled);
    host.addEventListener("focusin", focus);
    host.addEventListener("focusout", blur);
    return () => {
      clearTimeout(soon);
      rest();
      host.removeEventListener("pointerenter", enter);
      host.removeEventListener("pointerleave", leave);
      host.removeEventListener("pointerdown", down);
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerup", up);
      host.removeEventListener("pointercancel", scrolled);
      host.removeEventListener("focusin", focus);
      host.removeEventListener("focusout", blur);
    };
  }, [follows, still, begin, stop]);

  const className = [
    "hone-still",
    (wide || bleed) && "hone-still--wide",
    bleed && "hone-still--bleed",
  ]
    .filter(Boolean)
    .join(" ");
  const inner = (
    <>
      {picture && <img src={picture} alt="" loading="lazy" decoding="async" />}
      {!picture && sign && (
        <span className="hone-still__sign" aria-hidden>
          {sign}
        </span>
      )}
      {(playing || paints) && (
        <Shot film={film} takes={paints && seen} plays={playing} />
      )}
      {children !== undefined && (
        <b className="hone-still__name">
          {(wide || bleed) && <Play size={20} strokeWidth={2.6} aria-hidden />}
          {children}
        </b>
      )}
      {!follows && !(children !== undefined && (wide || bleed)) && (
        <i className="hone-still__go" aria-hidden>
          <Play size={18} strokeWidth={2.6} />
        </i>
      )}
    </>
  );
  const shows = playing && shown ? "" : undefined;
  return (
    <>
      <FilmStyles href={href} />
      {follows ? (
        <span ref={box} className={className} data-shown={shows} aria-hidden>
          {inner}
        </span>
      ) : (
        <button
          ref={box as RefObject<HTMLButtonElement | null>}
          type="button"
          className={className}
          data-shown={shows}
          aria-label={`Play ${label}`}
          aria-pressed={playing}
          onClick={(event) => {
            // A mouse already plays it by pointing; its press then stops it.
            if (film.state.playing) stop();
            else begin();
            event.stopPropagation();
          }}
        >
          {inner}
        </button>
      )}
    </>
  );
}

/** Calls once for each film, when so much of the element has come into view. */
function useSeen(
  ref: RefObject<HTMLElement | null>,
  on: boolean,
  share: number,
  seen: () => void,
  wait: number,
  film: Playhead,
  again = false,
) {
  const [done, setDone] = useState<Playhead>();
  useEffect(() => {
    const element = ref.current;
    if (!on || (done === film && !again) || !element) return;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        clearTimeout(soon);
        if (!entry?.isIntersecting || entry.intersectionRatio < share) return;
        soon = setTimeout(() => {
          setDone(film);
          seen();
        }, wait);
      },
      { threshold: share },
    );
    observer.observe(element);
    return () => {
      clearTimeout(soon);
      observer.disconnect();
    };
  }, [ref, on, done, share, seen, wait, film, again]);
}

/** The line along the lower edge, without drawing the part again. */
function useProgress(
  ref: RefObject<HTMLElement | null>,
  film: Playhead,
  start: number,
  seconds: number,
  playing: boolean,
) {
  useEffect(() => {
    const element = ref.current;
    if (!playing || !element) return;
    const tell = () =>
      element.style.setProperty(
        "--at",
        ((film.state.seconds - start) / seconds).toFixed(3),
      );
    const end = film.subscribe(tell);
    return () => {
      end();
      element.style.removeProperty("--at");
    };
  }, [ref, film, start, seconds, playing]);
}
