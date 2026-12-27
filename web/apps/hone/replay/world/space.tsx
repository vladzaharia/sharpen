import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { PuckSeen, SpaceProps, Stage, Tag } from "./floor";
import { step } from "./move";
import { PuckMark } from "./puck";
import { nextSeen, note, said, scene, toNet, who } from "./seen";

export type { SpaceProps } from "./floor";

/** Fetches the 3D view's own code, once. */
export const load3d = () => import("./floor");

export function Tags({ tags }: { tags: Tag[] }): ReactNode {
  return tags.map((tag) => (
    <span
      key={tag.key}
      className={`hone-space__tag hone-space__tag--${tag.kind}`}
      style={{ left: tag.x, top: tag.y }}
      title={tag.kind === "net" ? toNet : undefined}
    >
      {tag.kind === "net" && (
        <svg viewBox="0 0 16 12" aria-hidden="true">
          <path d="M1 11V3l3-2h8l3 2v8M1 3h14M5 1v10M11 1v10M1 7h14" />
        </svg>
      )}
      {tag.text}
    </span>
  ));
}

/** Whether nothing else in the picture changes what was found. */
function useFound(props: SpaceProps) {
  const { record, head, now, playing, chosen } = props;
  const { look, figures, moved, ours, mine } = props;
  return useMemo(
    () =>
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
    [record, head, now, playing, chosen, look, figures, moved, ours, mine],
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
    if (!holder) return;
    let gone = false;
    // A canvas of its own each time: a freed context is never given out again.
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-label", "3D");
    holder.insertBefore(canvas, holder.firstChild);
    load3d().then(
      ({ open3d }) => {
        if (gone) return;
        stage.current = open3d(holder, canvas, latest.current, {
          tags: (next) =>
            setTags((now) =>
              JSON.stringify(now) === JSON.stringify(next) ? now : next,
            ),
          places: (next) =>
            setPlaces((now) =>
              JSON.stringify(now) === JSON.stringify(next) ? now : next,
            ),
          turned: setTurned,
          puck: (next) =>
            setPuck((now) =>
              JSON.stringify(now) === JSON.stringify(next) ? now : next,
            ),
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
        if (stage.current) latest.current.ready?.();
      },
      () => {
        if (!gone) latest.current.failed?.();
      },
    );
    return () => {
      gone = true;
      stage.current?.close();
      stage.current = null;
      canvas.remove();
    };
  }, [props.head]);

  useEffect(() => {
    stage.current?.update(props);
  });

  return (
    <div className="hone-space" ref={box} tabIndex={-1}>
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
      {turned && !props.high && (
        <button
          type="button"
          className="hone-space__home"
          onClick={() => stage.current?.home()}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="5" />
            <path d="M8 0v4M8 12v4M0 8h4M12 8h4" />
          </svg>
          Rink camera
        </button>
      )}
    </div>
  );
}
