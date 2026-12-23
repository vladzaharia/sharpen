import { type RefObject, useEffect } from "react";
import { topLayer, watchLayers } from "../../../../packages/ui/src/layer-stack";

/** What plays stops once it cannot be seen: scrolled away, the page hidden, or
 * a layer open over it. It does not start again by itself. */
export function useStops(
  ref: RefObject<HTMLElement | null>,
  playing: boolean,
  pause: () => void,
) {
  useEffect(() => {
    const element = ref.current;
    if (!playing || !element) return;
    const look = () => {
      const top = topLayer();
      if (document.hidden || (top && !top.contains(element))) pause();
    };
    const observer = new IntersectionObserver((entries) => {
      if (!entries.at(-1)?.isIntersecting) pause();
    });
    observer.observe(element);
    document.addEventListener("visibilitychange", look);
    const unwatch = watchLayers(look);
    look();
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", look);
      unwatch();
    };
  }, [ref, playing, pause]);
}
