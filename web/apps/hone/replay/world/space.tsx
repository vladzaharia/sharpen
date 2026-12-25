import { type ReactNode, useEffect, useRef, useState } from "react";
import type { SpaceProps, Stage, Tag } from "./floor";
import "./space.css";

export type { Around, SpaceProps } from "./floor";

/** Fetches the 3D view's own code, once. */
export const load3d = () => import("./floor");

export function Tags({ tags }: { tags: Tag[] }): ReactNode {
  return tags.map((tag) => (
    <span
      key={tag.key}
      className={`hone-space__tag hone-space__tag--${tag.kind}`}
      style={{ left: tag.x, top: tag.y }}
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

export function Space(props: SpaceProps) {
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const latest = useRef(props);
  const [tags, setTags] = useState<Tag[]>([]);
  const [turned, setTurned] = useState(false);
  latest.current = props;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a stage belongs to one record; later props reach it through update.
  useEffect(() => {
    const holder = box.current;
    if (!holder) return;
    let gone = false;
    // A canvas of its own each time: a freed context is never given out again.
    const canvas = document.createElement("canvas");
    canvas.tabIndex = 0;
    canvas.setAttribute("role", "application");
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
          turned: setTurned,
          settled: (high) => latest.current.settled?.(high),
          fail: () => {
            canvas.hidden = true;
            setTags([]);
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
  }, [props.record]);

  useEffect(() => {
    stage.current?.update(props);
  });

  return (
    <div className="hone-space" ref={box}>
      <div className="hone-space__tags">
        <Tags tags={tags} />
      </div>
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
