import { ChevronDown, Maximize, Minimize } from "lucide-react";
import type { ReactNode } from "react";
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
  children,
}: {
  desk: Desk;
  open?: Opened;
  set(open?: Opened): void;
  /** Another picture stands over the film: it has no angle. */
  covered?: boolean;
  children?: ReactNode;
}) {
  const { wide } = desk;
  const full = wide ? "Exit full screen" : "Full screen";
  const name = angleName(desk);
  return (
    <div className="hone-room__pictures">
      {children}
      {(desk.index.lens || desk.net || desk.fixed) && (
        <button
          type="button"
          className="hone-room__pictures-angle"
          data-angle
          disabled={covered}
          aria-expanded={open === "angle"}
          aria-label={`Angle, ${name}`}
          onClick={() => set(open === "angle" ? undefined : "angle")}
        >
          {name}
          <ChevronDown aria-hidden />
        </button>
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
