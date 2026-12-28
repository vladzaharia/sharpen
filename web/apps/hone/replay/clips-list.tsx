import { ArrowLeft, Check, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { FilmStill } from "../film";
import { useStills } from "../film/stills";
import { atEvent, jumpId } from "./game-log";
import { eventSign } from "./signs";
import { stillName } from "./still-name";
import { type Jump, replayClock } from "./timeline";
import type { Desk } from "./use-desk";

/** The stops of this film worth opening, each with its picture. */
export function ClipsList({
  desk,
  pick = desk.pick,
  narrowed,
}: {
  desk: Desk;
  pick?: (entry: Jump) => void;
  narrowed?: Narrowed;
}) {
  const { log, current, id, highlights } = desk;
  const list = log.entries.filter(
    (entry) => entry.moment || entry.play || entry.highlight || entry.goal,
  );
  if (narrowed) return <Moments id={id} narrowed={narrowed} pick={pick} />;
  if (!list.length) return null;
  return (
    <section aria-label="Clips">
      <h3 className="hone-room__panel-head" data-named>
        Clips <span>{list.length}</span>
      </h3>
      <ol className="hone-room__rows">
        {list.map((entry) => (
          <li key={jumpId(entry)}>
            <button
              type="button"
              className="hone-room__row"
              data-jump={jumpId(entry)}
              aria-current={current === jumpId(entry) || undefined}
              onClick={() => pick(entry)}
            >
              <Still
                film={{ id }}
                at={atEvent(entry)}
                name={stillName(entry, id, highlights)}
                sign={eventSign(entry)}
              />
              <span className="hone-room__row-words">
                <b>{entry.name}</b>
                {entry.detail && (
                  <small>
                    {entry.made === true && <Check size={14} aria-hidden />}
                    {entry.made === false && <X size={14} aria-hidden />}{" "}
                    {entry.detail}
                  </small>
                )}
              </span>
              <time>{replayClock(atEvent(entry))}</time>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** One number's moments, in place of the clips. */
export type Narrowed = {
  id: string;
  name: string;
  moments: [from: number, to: number][];
  /** True until the list has taken focus for this choice. */
  wanted: () => boolean;
  taken: () => void;
  back: () => void;
};

function Moments({
  id,
  narrowed,
  pick,
}: {
  id: string;
  narrowed: Narrowed;
  pick: (entry: Jump) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const { wanted, taken, id: chosen } = narrowed;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each number, however often the film redraws.
  useEffect(() => {
    if (!wanted()) return;
    // After the side or sheet has handed focus back, and again while the new
    // rows are not drawn yet.
    let tries = 10;
    const timer = setInterval(() => {
      const title = heading.current;
      title?.focus({ preventScroll: true });
      if (title && document.activeElement === title) {
        title.scrollIntoView({ block: "nearest" });
        taken();
      } else if (--tries) return;
      clearInterval(timer);
    }, 100);
    return () => clearInterval(timer);
  }, [chosen]);
  return (
    <section aria-label={narrowed.name}>
      <button
        type="button"
        className="hone-figures__back"
        onClick={narrowed.back}
      >
        <ArrowLeft size={16} aria-hidden />
        All clips
      </button>
      <h3 className="hone-room__panel-head" ref={heading} tabIndex={-1}>
        {narrowed.name} <span>{narrowed.moments.length}</span>
      </h3>
      <ol className="hone-room__rows">
        {narrowed.moments.map(([from, to]) => (
          <li key={`${from}-${to}`}>
            <button
              type="button"
              className="hone-room__row"
              onClick={() => pick({ at: from, end: to, name: narrowed.name })}
            >
              <Still film={{ id }} at={from} />
              <span className="hone-room__row-words">
                <b>{Math.max(1, Math.round(to - from))} s</b>
              </span>
              <time>{replayClock(from)}</time>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function Still({
  name,
  ...still
}: {
  film: React.ComponentProps<typeof FilmStill>["film"];
  at: number;
  name?: string;
} & Pick<
  React.ComponentProps<typeof FilmStill>,
  "sign" | "wide" | "children"
>) {
  const { near, pictures } = useStills({ still: name });
  return (
    <span className="hone-room__row-still" ref={near}>
      <FilmStill {...still} picture={pictures.still} follows />
    </span>
  );
}
