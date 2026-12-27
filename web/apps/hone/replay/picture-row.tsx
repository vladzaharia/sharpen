import { ChevronDown, Maximize, Minimize } from "lucide-react";
import type { ReactNode } from "react";
import { replayClock } from "./clock";
import { OnWhom } from "./ice-row";
import type { Opened } from "./keys";
import type { Desk } from "./use-desk";

export function angleName({ net, view, fixed }: Desk) {
  if (net && net.selected !== "rink")
    return net.selected === "net" ? "Goalie view" : "Both angles";
  return fixed || view === "pano" ? "Pano" : "Auto";
}

/** Which picture one sees, from which angle, and how large. The row stands with or
 * without the choice of pictures, so nothing moves when that arrives. */
export function PictureRow({
  desk,
  open,
  set,
  covered,
  camera,
  on,
  children,
}: {
  desk: Desk;
  open?: Opened;
  set(open?: Opened): void;
  /** Another picture stands over the film: it has no angle. */
  covered?: boolean;
  camera?(element: HTMLSpanElement | null): void;
  /** Whom the picture stays on. */
  on?: { number: number | null };
  children?: ReactNode;
}) {
  const { wide } = desk;
  const full = wide ? "Exit full screen" : "Full screen";
  const name = angleName(desk);
  const whom = !covered && name === "Auto" ? on : undefined;
  return (
    <div className="hone-room__pictures">
      {children}
      {covered && (
        <time
          className="hone-room__pictures-clock"
          dateTime={`PT${desk.state.seconds.toFixed(3)}S`}
        >
          {replayClock(desk.state.seconds)}
        </time>
      )}
      {camera ? (
        <span className="hone-room__camera" ref={camera} />
      ) : (
        (desk.index.lens || desk.net || desk.fixed) && (
          <button
            type="button"
            className="hone-room__pictures-angle"
            data-angle
            disabled={covered}
            aria-expanded={open === "angle"}
            aria-label={
              whom
                ? `Angle, on ${whom.number ?? "a skater without a number"}`
                : `Angle, ${name}`
            }
            onClick={() => set(open === "angle" ? undefined : "angle")}
          >
            {whom ? <OnWhom number={whom.number} /> : name}
            <ChevronDown aria-hidden />
          </button>
        )
      )}
      <button
        type="button"
        className="hone-room__pictures-full"
        aria-label={full}
        title={full}
        onClick={desk.fullscreen}
      >
        {wide ? <Minimize aria-hidden /> : <Maximize aria-hidden />}
      </button>
    </div>
  );
}
