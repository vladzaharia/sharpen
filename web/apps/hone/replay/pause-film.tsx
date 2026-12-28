// A pause on the film: who can be pressed there, and the numbers on their lines.
// The surface draws the lines on the ice and says where a place of it lies; the
// buttons and the numbers stand over the picture.
import {
  type RefObject,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { XY } from "../../../../src/team/coaching/record/form";
import { NameOf } from "./names";
import {
  called,
  type Distance,
  mark,
  type Pause,
  plateWidth,
  type Stander,
  seat,
  tape,
  trimmed,
  under,
} from "./pause";
import type { FilmPause } from "./surface";
import { RING } from "./trails";
import type { Box } from "./world/seen";
import { type Line, whole } from "./world/visible";

type Plate = Pick<Distance, "to" | "feet"> & { box?: Box };

/** The feet, each on its own line. Read out once by the room. */
export function Plates({ plates }: { plates: Plate[] }) {
  return plates.map(
    ({ to, feet, box }) =>
      box && (
        <span
          key={to}
          aria-hidden
          className="hone-pause__plate"
          data-to={to}
          style={{
            width: box.w,
            height: box.h,
            transform: `translate(${box.x}px, ${box.y}px)`,
          }}
        >
          <span>
            {to === "net" && (
              // The same net as on the tags from above.
              <svg viewBox="4 5 14 12" aria-hidden="true">
                <path d="M5 6h12v10H5zM9 6v10M13 6v10M5 11h12" />
              </svg>
            )}
            {feet} <small>ft</small>
          </span>
        </span>
      ),
  );
}

type Body = Box & { one: Stander };
type Drawn = { bodies: Body[]; plates: Plate[] };
const none: Drawn = { bodies: [], plates: [] };

/** What was drawn last, for the buttons and numbers alone: the page around them
 * is not drawn anew with every picture. */
function keeper() {
  let now = none;
  const heard = new Set<() => void>();
  return {
    get: () => now,
    set(next: Drawn) {
      if (JSON.stringify(next) === JSON.stringify(now)) return;
      now = next;
      for (const tell of heard) tell();
    },
    hear(tell: () => void) {
      heard.add(tell);
      return () => void heard.delete(tell);
    },
  };
}

type Film = {
  surface?: FilmPause;
  /** Answers a press on the picture, if it is one for the pause. */
  press(event: { clientX: number; clientY: number }): boolean;
  pause?: Pause;
  over: RefObject<HTMLDivElement | null>;
  keep: ReturnType<typeof keeper>;
};

export function useOnFilm(pause: Pause | undefined, awake: boolean): Film {
  const over = useRef<HTMLDivElement>(null);
  const [keep] = useState(keeper);
  // Read when a press comes: waking the room draws nothing anew.
  const wakes = useRef(awake);
  wakes.current = awake;
  const find = useCallback(
    (event: { clientX: number; clientY: number }) => {
      const rect = over.current?.getBoundingClientRect();
      return (
        rect &&
        under(
          keep.get().bodies,
          event.clientX - rect.left,
          event.clientY - rect.top,
        )?.one
      );
    },
    [keep],
  );
  const surface = useMemo<FilmPause | undefined>(
    () =>
      pause && {
        lay: (fine) => [
          ...pause.all.flatMap((one) => mark(one, one === pause.one, fine)),
          ...pause.lines.flatMap((line) => tape(line, fine)),
        ],
        // A finger on a sleeping room only wakes it.
        hits: (event) =>
          (event.pointerType !== "touch" || wakes.current) &&
          (!!pause.one || !!find(event)),
        // Whoever holds the keyboard keeps their place until the next picture.
        waits: () => keep.set({ ...keep.get(), plates: [] }),
        seen(at, from) {
          const box = over.current;
          if (!at || !from || !box) return keep.set(none);
          const stage = box.getBoundingClientRect();
          // The slant over the picture, which is not there in full screen.
          const slant =
            box.querySelector<HTMLElement>(".hone-pause__slant")
              ?.offsetHeight ?? 0;
          const place = (spot: XY) => {
            const p = at(spot);
            return (
              p && { x: p[0] + from.x - stage.x, y: p[1] + from.y - stage.y }
            );
          };
          const size = { w: stage.width, h: stage.height };
          const safe = { x: 0, y: slant };
          const seam = box.querySelector<HTMLElement>(".hone-pause__seam");
          const free = {
            w: size.w - (seam?.offsetWidth ?? 0),
            h: size.h - (seam?.offsetHeight ?? 0),
          };
          const bodies = pause.all.flatMap((one): Body[] => {
            const [x, y] = one.at;
            const [feet, left, right] = [
              place([x, y]),
              place([x - RING, y]),
              place([x + RING, y]),
            ];
            if (!feet || !left || !right) return [];
            if (!whole({ ...feet, w: 0, h: 0 }, size, safe)) return [];
            const foot = Math.hypot(right.x - left.x, right.y - left.y) / 6;
            // As large as a skater there, and never less than a finger.
            const w = Math.max(44, foot * 5);
            const tall = Math.max(44, foot * 7.5);
            return [
              {
                x: Math.round(feet.x - w / 2),
                y: Math.round(feet.y + Math.max(8, foot * 1.2) - tall),
                w: Math.round(w),
                h: Math.round(tall),
                one,
              },
            ];
          });
          const lines = pause.lines.flatMap((line) => {
            const ends = trimmed(
              line.from,
              line.end,
              RING,
              line.to === "net" ? 0 : RING,
            );
            const [a, b] = ends ? ends.map(place) : [];
            return a && b
              ? [{ ...line, line: [a, b] as Line, w: plateWidth(line) }]
              : [];
          });
          const controls = [
            ...(box
              .closest(".hone-room__picture")
              ?.querySelectorAll(
                ".hone-glass__bug, .hone-glass__backto:not([hidden])",
              ) ?? []),
          ].map((element) => {
            const { x, y, width, height } = element.getBoundingClientRect();
            return { x: x - stage.x, y: y - stage.y, w: width, h: height };
          });
          const puck = pause.puck && place(pause.puck);
          const seats = seat(lines, free, safe, [
            ...bodies,
            ...controls,
            ...(puck ? [{ x: puck.x - 14, y: puck.y - 14, w: 28, h: 28 }] : []),
          ]);
          keep.set({
            bodies,
            plates: lines.map(({ to, feet }, i) => ({
              to,
              feet,
              box: seats[i],
            })),
          });
        },
      },
    [pause, find, keep],
  );
  return {
    surface,
    pause,
    over,
    keep,
    press(event) {
      const one = pause && find(event);
      if (one) pause.press(one.id);
      else if (pause?.one) pause.away();
      else return false;
      return true;
    },
  };
}

/** Over the film: a button for everybody who can be pressed, and the numbers. A
 * finger goes through to the picture, which can still be drawn along. */
export function OnFilm({ film: { pause, over, keep } }: { film: Film }) {
  const { bodies, plates } = useSyncExternalStore(
    keep.hear,
    keep.get,
    () => none,
  );
  const nameOf = useContext(NameOf);
  return (
    <div ref={over} className="hone-pause">
      <span className="hone-pause__slant" />
      <span className="hone-pause__seam" />
      {pause && (
        <>
          {bodies.map(({ one, x, y, w, h }) => (
            <button
              key={one.key ?? one.id}
              type="button"
              className="hone-pause__can"
              aria-pressed={one.id === pause.one?.id}
              aria-label={called(one, nameOf(one))}
              style={{
                width: w,
                height: h,
                transform: `translate(${x}px, ${y}px)`,
              }}
              // Not a tap on the picture too.
              onClick={(event) => {
                event.stopPropagation();
                pause.press(one.id);
              }}
            />
          ))}
          <Plates plates={plates} />
        </>
      )}
    </div>
  );
}
