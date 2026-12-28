import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { FullScreenButton } from "../full-screen";
import { replayClock } from "./clock";
import { OnWhom } from "./ice-row";
import type { Opened } from "./keys";
import type { Desk } from "./use-desk";

export function angleName({ net, view, fixed, index }: Desk) {
  if (net && net.selected !== "rink")
    return net.selected === "net" ? "Goalie view" : "Both angles";
  return fixed || view === "pano" || !index.lens ? "Pano" : "Auto";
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
  draw,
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
  /** A Captain's Draw, beside full screen. */
  draw?: ReactNode;
  children?: ReactNode;
}) {
  const { wide } = desk;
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
      {draw}
      <FullScreenButton
        wide={wide}
        className="hone-room__pictures-full"
        onClick={desk.fullscreen}
      />
    </div>
  );
}
