import { FilmStill } from "../film";
import { clipStill, highlightStill, useStills } from "../film/stills";
import { atEvent, jumpId } from "./game-log";
import { eventSign } from "./signs";
import { type Jump, replayClock } from "./timeline";
import type { Desk } from "./use-desk";

/** The stops of this film worth opening, each with its picture. */
export function ClipsList({
  desk,
  pick = desk.pick,
}: {
  desk: Desk;
  pick?: (entry: Jump) => void;
}) {
  const { log, current, id, highlights } = desk;
  const list = log.entries.filter(
    (entry) => entry.moment || entry.play || entry.highlight || entry.goal,
  );
  if (!list.length) return null;
  return (
    <section aria-label="Clips">
      <h3 className="hone-room__panel-head">
        Clips <span>{list.length}</span>
      </h3>
      <ol className="hone-room__rows">
        {list.map((entry) => (
          <li key={jumpId(entry)}>
            <button
              type="button"
              className="hone-room__row"
              aria-current={current === jumpId(entry) || undefined}
              onClick={() => pick(entry)}
            >
              <Still
                film={{ id }}
                at={atEvent(entry)}
                name={picture(entry, id, highlights)}
                sign={eventSign(entry)}
              />
              <span className="hone-room__row-words">
                <b>{entry.name}</b>
                {entry.detail && <small>{entry.detail}</small>}
              </span>
              <time>{replayClock(atEvent(entry))}</time>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function picture(
  entry: Jump,
  id: string,
  highlights: Desk["highlights"],
) {
  if (entry.moment) {
    const { clip, stills } = entry.moment;
    return clip ? clipStill({ id: clip, stills }).picture : undefined;
  }
  const at = entry.highlight ? highlights?.indexOf(entry.highlight) : -1;
  return at !== undefined && at >= 0
    ? highlightStill(id, at).picture
    : undefined;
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
