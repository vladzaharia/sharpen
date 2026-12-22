import { useLayoutEffect, useRef } from "react";
import { type Playhead, useFilm } from "../film";
import type { Moment } from "./moments";
import type { Desk } from "./use-desk";

/** One moment's stretch of the open film, as the film parts read it. */
export function usePlayhead(desk: Desk, moment: Moment): Playhead {
  const { state } = desk;
  const now = useRef(desk);
  const film = useFilm({ id: desk.id, start: moment.start, end: moment.end });
  useLayoutEffect(() => {
    now.current = desk;
  });
  useLayoutEffect(() => {
    // The film already stands where the page put it.
    let joining = true;
    film.report(now.current.state);
    film.attach({
      play: () => {
        if (!now.current.state.playing) now.current.toggle();
      },
      pause: () => now.current.deck.current?.pause(),
      seek: (seconds) => {
        if (!joining) now.current.freeze(seconds);
      },
      near: () => true,
      speed: () => {},
    });
    joining = false;
    return () => film.detach();
  }, [film]);
  useLayoutEffect(() => film.report(state), [film, state]);
  return film;
}
