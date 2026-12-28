import {
  type CSSProperties,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { hang, ticksOf } from "./hour-model";

export type Flag = {
  key: string;
  words: string;
  ours: boolean;
  /** The open jersey was on the ice for it. */
  mine?: boolean;
  /** From the left end to the right one, 0 to 1. */
  at: number;
};
export type Tick = { words: string; at: number };

const share = (at: number) => `${at * 100}%`;
const placed = (style: Record<`--${string}`, string | number>) =>
  style as CSSProperties;

/** How much of the strip one flag and one time take, in the size they have. */
function useRoom(flags: number) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ flag: 0.12, times: 4 });
  // Its flags are other ones on another date: they are measured afresh.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useLayoutEffect(() => {
    const lane = box.current;
    if (!lane) return;
    const words = [...lane.querySelectorAll("b")];
    const measure = () => {
      const width = lane.offsetWidth;
      if (!width) return;
      const flag = Math.max(0, ...words.map((b) => b.offsetWidth)) / width;
      const letters = Number.parseFloat(getComputedStyle(lane).fontSize);
      const times = Math.floor(width / (letters * 4.5));
      setRoom((was) =>
        Math.abs(was.flag - flag) < 0.001 && was.times === times
          ? was
          : { flag, times },
      );
    };
    measure();
    const watch = new ResizeObserver(measure);
    for (const each of [lane, ...words]) watch.observe(each);
    return () => watch.disconnect();
  }, [flags]);
  return { box, room };
}

/** The goals where they fell. Ours are black and fly high, theirs gray and
 * lower. Two that would cover each other stand on rows of their own. */
export function Strip({
  flags,
  ticks,
  length,
  lane,
  large,
  children,
}: {
  flags: Flag[];
  /** Words under the flags where there is no clock to read. */
  ticks?: Tick[];
  /** The clock of the film, in seconds. */
  length?: number;
  /** What lies between the flags and the clock. */
  lane?: ReactNode;
  /** It is the picture of the page. */
  large?: boolean;
  children?: ReactNode;
}) {
  const { box, room } = useRoom(flags.length);
  const hung = hang(flags, room.flag);
  const times = ticks ?? (length ? ticksOf(length, room.times) : []);
  return (
    <div className="hone-date__strip" data-large={large ? "" : undefined}>
      <div>
        <div aria-hidden="true" className="hone-date__sky" ref={box}>
          <div
            className="hone-date__flags"
            style={placed({
              "--rows": Math.max(0, ...hung.map(({ row }) => row + 1)),
            })}
          >
            {flags.map(({ key, words, ours, mine }, n) => (
              <span
                key={key}
                className="hone-date__flag"
                data-ours={ours ? "" : undefined}
                data-on={mine ? "" : undefined}
                style={placed({
                  "--at": share(hung[n]?.at ?? 0),
                  "--row": hung[n]?.row ?? 0,
                  "--n": n,
                })}
              >
                <b>{words}</b>
              </span>
            ))}
          </div>
          {lane}
          {times.length > 0 && (
            <div className="hone-date__times">
              {times.map(({ words, at }) => (
                <small key={words} style={placed({ "--at": share(at) })}>
                  {words}
                </small>
              ))}
            </div>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

/** The shifts of one jersey on the clock of the film. */
export function Lane({
  shifts,
  length,
}: {
  shifts: { index: number; from: number; to: number }[];
  length: number;
}) {
  return (
    <div className="hone-date__lane">
      {shifts.map(({ index, from, to }) => (
        <i
          key={index}
          style={placed({
            "--at": share(from / length),
            "--wide": share((to - from) / length),
            "--n": index,
          })}
        />
      ))}
    </div>
  );
}
