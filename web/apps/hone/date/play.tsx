import { type ReactNode, useLayoutEffect, useRef } from "react";
import type { Playhead } from "../film";
import { ClipIce } from "../replay/clip-ice";
import { replayClock } from "../replay/clock";
import type { DateClip } from "./model";

/** The play of the clip from above, on the line of the film: its edges go on
 * where the film's end at the cut. */
export function Play({
  film,
  clip: { moment },
  children,
}: {
  film: Playhead;
  clip: DateClip;
  /** What stands here when nobody was seen on the ice. */
  children?: ReactNode;
}) {
  const near = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const play = near.current;
    const page = play?.closest<HTMLElement>(".hone-date");
    const reel = page?.querySelector<HTMLElement>(".hone-date__reel");
    if (!play || !page || !reel) return;
    // Both edges at the end of the line, where the film meets the cut.
    const read = () => {
      const cut = reel.querySelector(".hone-reel__cut");
      const time = reel.querySelector<HTMLElement>(".hone-ruler__strip");
      if (!cut || !time) return;
      const { top } = page.getBoundingClientRect();
      const from = cut.getBoundingClientRect().top - top;
      const to = time.getBoundingClientRect().top + time.offsetHeight - top;
      play.style.setProperty("--from", `${from}px`);
      play.style.setProperty("--to", `${to}px`);
    };
    read();
    const watch = new ResizeObserver(read);
    watch.observe(reel);
    if (reel.parentElement) watch.observe(reel.parentElement);
    // What stands above the film moves it without changing its size.
    watch.observe(page);
    return () => watch.disconnect();
  }, []);
  return (
    <div className="hone-date__play" ref={near}>
      <ClipIce
        film={film}
        own={moment.print}
        label={`On the ice at ${replayClock(moment.decision)}`}
        whole
      >
        {children}
      </ClipIce>
    </div>
  );
}
