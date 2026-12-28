import { type ReactNode, useContext } from "react";
import { Block } from "../../../../packages/ui/src";
import { RinkLines } from "../../../../packages/ui/src/rink-lines";
import { REVIEWED_CLIPS, REVIEWS } from "../../../../src/copy";
import { useArrival } from "../../../shell/place";
import { StageContext, useTop } from "../../../shell/stage";
import { FilmStyles } from "../film/styles";
import { iceStyle } from "../lesson/ice";
import { PlusMark } from "../mark";
import css from "./frame.css?url";

export type Paint = "plus" | "steel" | "accent";

/** Which of the two pages of findings this is. */
export type Head = { id: string; title: string };
export const MINE: Head = { id: "hone.reviews", title: REVIEWS };
export const TEAM: Head = { id: "hone.team", title: "Reviews" };
export const CLIPS: Head = { id: "hone.watch", title: REVIEWED_CLIPS };

/** The shell learns the page's name and the color under its header. */
function Told({ head: { id, title }, paint }: { head: Head; paint: Paint }) {
  useTop(paint);
  const heading = useArrival(id, title);
  return (
    <h1 className="sr-only" data-spoken ref={heading}>
      {title}
    </h1>
  );
}

function Topped({ paint }: { paint: Paint }) {
  useTop(paint);
  return null;
}

/** The one band every state of the page stands in. Its name is spoken on arrival, so not
 * while the page is still on its way. */
export function Band({
  head,
  name = head.title,
  paint,
  fact,
  waiting = false,
  children,
}: {
  head: Head;
  /** Stands in the line in place of the page's own name. */
  name?: ReactNode;
  paint: Paint;
  fact?: ReactNode;
  waiting?: boolean;
  children: ReactNode;
}) {
  const staged = !!useContext(StageContext);
  return (
    <>
      <FilmStyles href={css} />
      {waiting ? (
        staged && <Topped paint={paint} />
      ) : staged ? (
        <Told head={head} paint={paint} />
      ) : (
        <h1 className="sr-only">{head.title}</h1>
      )}
      <Block
        id="reviews"
        paint={paint}
        dress={paint === "steel"}
        shut={{
          sign: <PlusMark label="Hone+" tag />,
          name: typeof name === "string" ? name : head.title,
          fact,
        }}
        opened={{
          sign: <PlusMark label="Hone+" tag />,
          name,
          fact,
        }}
      >
        {children}
      </Block>
    </>
  );
}

/** The five circles, the dots between them and the two creases. */
function Marks() {
  const ends = [31, 169].flatMap((x) => [20.5, 64.5].map((y) => [x, y]));
  const dots = [80, 120].flatMap((x) => [20.5, 64.5].map((y) => [x, y]));
  return (
    <g className="hone-frame__ice-marks">
      <circle cx="100" cy="42.5" r="15" data-blue="" />
      {ends.map(([x, y]) => (
        <circle key={`${x}-${y}`} cx={x} cy={y} r="15" />
      ))}
      {[...ends, ...dots].map(([x, y]) => (
        <circle key={`dot-${x}-${y}`} cx={x} cy={y} r="1" data-dot="" />
      ))}
      <path d="M11 38.5h4.5a6 6 0 0 1 0 8H11zM189 38.5h-4.5a6 6 0 0 0 0 8h4.5z" />
    </g>
  );
}

/** The empty ice. While the page is on its way a line runs along its boards. */
export function Rink({ waiting = false }: { waiting?: boolean }) {
  return (
    <div className="hone-frame__ice" style={iceStyle} aria-hidden>
      <svg viewBox="0 0 200 85" focusable="false">
        <title>Rink</title>
        <rect x="0.5" y="0.5" width="199" height="84" rx="28" />
        <RinkLines px={0.2} />
        <Marks />
        {waiting && (
          <rect
            className="hone-frame__ice-pulse"
            x="0.5"
            y="0.5"
            width="199"
            height="84"
            rx="28"
          />
        )}
      </svg>
    </div>
  );
}
