// The other picture, small beside the film: the rink from above, or the film
// itself while something lies over it. A press changes their places.
import { useCallback, useMemo } from "react";
import type { Shape } from "../../../../../src/team/coaching/clip-drawing";
import type { SentHead } from "../../../../../src/team/coaching/record/form";
import { InkPaths } from "../ink";
import type { Laid, Shown } from "../trails";
import { outlined, Rink, Shirt, units } from "./above";
import { stillness } from "./puck";
import { apart, scene } from "./seen";
import type { ViewProps } from "./view";

/** Feet across a sweater, and across the one the page follows. */
const small = 9;
const mine = 11;
/** Feet to a pixel, about: the box is 380 px wide. */
const fine = () => 0.54;

function People({
  record,
  head,
  now,
  playing,
  look,
  figures,
  trails,
}: ViewProps & { trails?: { laid: Laid; shown: Shown } }) {
  const { width } = head.rink;
  const skaters = useMemo(
    () =>
      scene({ record, head, now, playing, look, figures, moved: [] })
        .skaters.filter((one) => one.look.kind !== "official")
        .sort((a, b) => a.y - b.y),
    [record, head, now, playing, look, figures],
  );
  const spots = apart(skaters, small);
  const me = trails?.laid.me(now, true);
  const lines = trails?.laid.lay({
    at: now,
    shown: trails.shown,
    still: stillness(),
    fine,
    above: mine * 0.62,
  });
  const followed =
    me &&
    skaters.find((one) => Math.hypot(one.x - me[0], one.y - width + me[1]) < 2);
  return (
    <>
      {lines?.map((shape, i) => (
        <path
          // biome-ignore lint/suspicious/noArrayIndexKey: the pieces are laid out anew each moment
          key={i}
          className="hone-world__line"
          data-line={shape.paint}
          opacity={shape.alpha}
          d={outlined(shape, width)}
        />
      ))}
      {[...skaters.filter((one) => one !== followed), followed].map((one) => {
        if (!one) return null;
        const [x, y] =
          one === followed ? [one.x, one.y] : (spots.get(one.id) ?? []);
        const { look } = one;
        return (
          <g
            key={one.id}
            transform={`translate(${x} ${y}) scale(${(one === followed ? mine : small) / units})`}
          >
            <Shirt
              color={look.color}
              kit={look.kit}
              number={one === followed ? look.number : null}
              kind={look.kind}
              hollow={one.known === "hollow"}
              faded={one.known === "worked"}
              stripes=""
            />
          </g>
        );
      })}
      {me && (
        <g className="hone-world__me">
          {[0, 1].map((over) => (
            <circle key={over} cx={me[0]} cy={width - me[1]} r={mine * 0.62} />
          ))}
        </g>
      )}
    </>
  );
}

/** The whole rink, and what is drawn on it. */
export function SmallRink({
  head,
  view,
  trails,
  shapes,
}: {
  head: SentHead;
  view?: ViewProps;
  trails?: { laid: Laid; shown: Shown };
  shapes?: Shape[];
}) {
  const { length, width } = head.rink;
  return (
    <svg aria-hidden="true" viewBox={`-2 -2 ${length + 4} ${width + 4}`}>
      <Rink rink={head.rink} />
      {view && <People {...view} trails={trails} />}
      {!!shapes?.length && <InkPaths shapes={shapes} rink={head.rink} />}
    </svg>
  );
}

export function Beside({
  head,
  view,
  trails,
  film,
  press,
  shapes,
}: {
  head: SentHead;
  /** Who is on the ice; nothing while that is not known. */
  view?: ViewProps;
  trails?: { laid: Laid; shown: Shown };
  /** The film stands here: what draws it takes this canvas. */
  film?(canvas: HTMLCanvasElement | null): void;
  /** Nothing where there is nobody to see from above. */
  press?(): void;
  /** What is drawn on the ice. */
  shapes?: Shape[];
}) {
  const label = film ? "Enlarge the film" : "Enlarge the rink";
  // The column scrolls separately. Stop asking for pictures once the
  // small film leaves it, even when the main view keeps playing.
  const attach = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (!canvas || !film) return;
      if (typeof IntersectionObserver === "undefined") {
        film(canvas);
        return () => film(null);
      }
      const observer = new IntersectionObserver((entries) => {
        if (canvas.isConnected && entries.length)
          film(entries.at(-1)?.isIntersecting ? canvas : null);
      });
      observer.observe(canvas);
      return () => {
        observer.disconnect();
        film(null);
      };
    },
    [film],
  );
  return (
    <button
      type="button"
      className="hone-world__beside"
      data-film={!!film}
      aria-label={label}
      title={label}
      disabled={!press}
      onClick={press}
    >
      {film ? (
        <canvas ref={attach} width={856} height={374} />
      ) : (
        <SmallRink head={head} view={view} trails={trails} shapes={shapes} />
      )}
    </button>
  );
}

/** Copies the film's picture, cut to the small box. Only within the moment it
 * was drawn: afterwards the film's own canvas no longer holds it. */
export function copyFilm(
  from: HTMLCanvasElement | null | undefined,
  to: HTMLCanvasElement | null,
) {
  if (!to) return;
  if (!from) {
    to.getContext("2d", { alpha: false })?.clearRect(0, 0, to.width, to.height);
    return;
  }
  if (!from.width || !from.height) return;
  const by = Math.min(from.width / to.width, from.height / to.height);
  const [w, h] = [to.width * by, to.height * by];
  to.getContext("2d", { alpha: false })?.drawImage(
    from,
    (from.width - w) / 2,
    (from.height - h) / 2,
    w,
    h,
    0,
    0,
    to.width,
    to.height,
  );
}
