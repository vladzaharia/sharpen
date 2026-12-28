import { Crosshair, Focus } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { ReplaySurfaceHandle } from "../surface";
import type { SpaceProps as FloorProps, PuckSeen, Stage, Tag } from "./floor";
import { step } from "./move";
import { PuckMark } from "./puck";
import { nextSeen, note, said, scene, toNet, who } from "./seen";

export type RinkControls = Pick<ReplaySurfaceHandle, "zoom" | "reset">;
export type SpaceProps = FloorProps & {
  slot?: HTMLElement | null;
  controls?: RefObject<RinkControls | null>;
};

/** Fetches the 3D view's own code, once. */
export const load3d = () => import("./floor");

export function Tags({ tags }: { tags: Tag[] }): ReactNode {
  return tags.map((tag) => (
    <span
      key={tag.key}
      className={`hone-space__tag hone-space__tag--${tag.kind}`}
      data-focus={tag.focus || undefined}
      data-mine={tag.mine}
      style={{
        left: tag.x,
        top: tag.y,
        backgroundColor: tag.fill,
        color: tag.ink,
      }}
      title={tag.kind === "net" ? toNet : undefined}
    >
      {tag.kind === "net" && (
        <svg viewBox="0 0 16 12" aria-hidden="true">
          <path d="M1 11V3l3-2h8l3 2v8M1 3h14M5 1v10M11 1v10M1 7h14" />
        </svg>
      )}
      {tag.unit ? (
        <>
          {tag.text.slice(0, -tag.unit.length - 1)}
          <small> {tag.unit}</small>
        </>
      ) : (
        tag.text
      )}
    </span>
  ));
}

/** Whether nothing else in the picture changes what was found. */
function useFound(props: SpaceProps) {
  const { record, head, now, playing, chosen } = props;
  const { look, figures, moved, ours, mine, found } = props;
  return useMemo(
    () =>
      found ??
      scene({
        record,
        head,
        now,
        playing,
        chosen,
        look,
        figures,
        moved,
        ours,
        mine,
      }),
    [
      record,
      head,
      now,
      playing,
      chosen,
      look,
      figures,
      moved,
      ours,
      mine,
      found,
    ],
  );
}

type Place = { id: number; x: number; y: number };

/** What the drawing cannot say: the count of the hidden, a button for each
 * player for the keyboard, and the last move in words. */
export function Words({
  props,
  places,
  nudge,
}: {
  props: SpaceProps;
  places: Place[];
  nudge(id: number, by: [number, number]): void;
}) {
  const found = useFound(props);
  const { record, now, say, ours, chosen, moved } = props;
  const gap = found.skaters.length === 0;
  const line = note(found, gap ? nextSeen(record, now) : undefined);
  const told = useRef("");
  useEffect(() => {
    const next = `${gap}${line}`;
    if (next === told.current) return;
    told.current = next;
    say?.(line, gap);
  }, [say, line, gap]);
  const last = found.skaters.find((one) => one.id === moved.at(-1)?.id);
  return (
    <>
      {!!found.hidden && (
        <div className="hone-space__hidden">{found.hidden} hidden</div>
      )}
      {!props.playing &&
        !props.high &&
        !props.readOnly &&
        // Listed by player, so the tab order holds.
        found.skaters.map((one) => {
          const at = places.find((place) => place.id === one.id);
          if (!at) return null;
          const speed = found.tags.find(
            (tag) => tag.id === one.id && tag.unit === "mph",
          );
          return (
            <button
              key={one.id}
              type="button"
              data-id={one.id}
              className="hone-space__grab"
              style={{ left: at.x, top: at.y }}
              aria-label={`${who(one, ours)}${one.known === "hollow" ? ", not seen" : ""}${speed ? `, ${speed.text} mph` : ""}. Move`}
              aria-pressed={one.chosen}
              onClick={() =>
                props.choose(one.id === chosen ? undefined : one.id)
              }
              onKeyDown={(event) => {
                const by = step(event.key, event.shiftKey);
                if (!by) return;
                event.preventDefault();
                nudge(one.id, by);
              }}
            />
          );
        })}
      <p className="hone-space__said" role="status">
        {said(found, ours, last)}
      </p>
    </>
  );
}

function sameLabels(a: Tag[], b: Tag[]) {
  return (
    a.length === b.length &&
    a.every((p, i) => {
      const q = b[i];
      return (
        q &&
        p.key === q.key &&
        p.kind === q.kind &&
        p.text === q.text &&
        p.fill === q.fill &&
        p.focus === q.focus &&
        p.mine === q.mine &&
        p.x === q.x &&
        p.y === q.y
      );
    })
  );
}
function samePlaces(a: Place[], b: Place[]) {
  return (
    a.length === b.length &&
    a.every((p, i) => {
      const q = b[i];
      return q && p.id === q.id && p.x === q.x && p.y === q.y;
    })
  );
}
function samePuck(a: PuckSeen | null, b: PuckSeen | null) {
  if (!a || !b) return a === b;
  return (
    a.r === b.r &&
    a.flat === b.flat &&
    a.puck.at[0] === b.puck.at[0] &&
    a.puck.at[1] === b.puck.at[1] &&
    a.puck.solid === b.puck.solid &&
    a.puck.tail.length === b.puck.tail.length &&
    a.puck.tail.every(
      ([x, y], i) => x === b.puck.tail[i]?.[0] && y === b.puck.tail[i]?.[1],
    )
  );
}

export function Space(props: SpaceProps) {
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const latest = useRef(props);
  const [tags, setTags] = useState<Tag[]>([]);
  const [places, setPlaces] = useState<Place[]>([]);
  const [turned, setTurned] = useState(false);
  const [puck, setPuck] = useState<PuckSeen | null>(null);
  latest.current = props;

  // A stage lives as long as the view of one game: a new minute of the record
  // only changes what it reads, through update.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the game's head is why it is opened anew.
  useEffect(() => {
    const holder = box.current;
    const controls = props.controls;
    if (!holder) return;
    let gone = false;
    // A canvas of its own each time: a freed context is never given out again.
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-label", "3D rink camera");
    canvas.setAttribute("role", "application");
    canvas.tabIndex = 0;
    holder.insertBefore(canvas, holder.firstChild);
    load3d().then(
      ({ open3d }) => {
        if (gone) return;
        stage.current = open3d(holder, canvas, latest.current, {
          tags: (next) =>
            setTags((now) => (sameLabels(now, next) ? now : next)),
          places: (next) =>
            setPlaces((now) => (samePlaces(now, next) ? now : next)),
          turned: setTurned,
          puck: (next) => setPuck((now) => (samePuck(now, next) ? now : next)),
          settled: (high) => latest.current.settled?.(high),
          fail: () => {
            canvas.hidden = true;
            setTags([]);
            setPuck(null);
            setPlaces([]);
            setTurned(false);
            latest.current.failed?.();
          },
        });
        if (controls && stage.current)
          controls.current = {
            zoom: (by) => stage.current?.turn(0, 0, 1.2 ** by),
            reset: () => stage.current?.home(),
          };
      },
      () => {
        if (!gone) latest.current.failed?.();
      },
    );
    return () => {
      gone = true;
      if (controls) controls.current = null;
      stage.current?.close();
      stage.current = null;
      canvas.remove();
    };
  }, [props.head, props.controls]);

  useEffect(() => {
    stage.current?.update(props);
  });

  const person =
    !props.high &&
    !props.review &&
    !props.comparing &&
    props.chosen !== undefined
      ? props.found?.skaters.find(
          (s) =>
            s.id === props.chosen &&
            s.known !== "hollow" &&
            (s.look.kind === "skater" || s.look.kind === "goalie"),
        )
      : undefined;
  const label = turned
    ? "Rink camera"
    : person?.look.number == null
      ? "Follow"
      : `Follow ${person.look.number}`;
  return (
    <section
      className="hone-space"
      aria-label="3D rink"
      ref={box}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (
          (event.target !== event.currentTarget &&
            !(event.target instanceof HTMLCanvasElement)) ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey
        )
          return;
        const stageNow = stage.current;
        if (!stageNow) return;
        const step = event.shiftKey ? 80 : 28;
        const actions: Record<string, () => void> = {
          ArrowLeft: () => stageNow.turn(-step, 0),
          ArrowRight: () => stageNow.turn(step, 0),
          ArrowUp: () => stageNow.turn(0, step),
          ArrowDown: () => stageNow.turn(0, -step),
          "+": () => stageNow.turn(0, 0, 1.2),
          "=": () => stageNow.turn(0, 0, 1.2),
          "-": () => stageNow.turn(0, 0, 1 / 1.2),
          "0": () => stageNow.home(),
        };
        if (!Object.hasOwn(actions, event.key)) return;
        event.preventDefault();
        actions[event.key]?.();
      }}
    >
      <div className="hone-space__safe" />
      <div className="hone-space__tags">
        <Tags tags={tags} />
      </div>
      {puck && (
        <svg className="hone-space__puck" aria-hidden="true">
          <PuckMark {...puck} />
        </svg>
      )}
      <Words
        props={props}
        places={places}
        nudge={(id, by) => stage.current?.nudge(id, by)}
      />
      {props.slot &&
        !props.high &&
        (turned || person) &&
        createPortal(
          <button
            type="button"
            className="hone-space__home"
            title={label}
            aria-label={label}
            onClick={() =>
              turned
                ? stage.current?.home()
                : person && stage.current?.follow(person.id)
            }
          >
            {turned ? <Crosshair aria-hidden /> : <Focus aria-hidden />}
            <span>{label}</span>
          </button>,
          props.slot,
        )}
    </section>
  );
}
