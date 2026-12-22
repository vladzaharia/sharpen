import { useLayoutEffect, useRef } from "react";
import { type Playhead, useFilm } from "../film";
import type { Window } from "./timeline";
import type { Desk } from "./use-desk";

/** One moment's stretch of the open film, as the film parts read it. */
export function usePlayhead(desk: Desk, { start, end }: Window): Playhead {
  const { state } = desk;
  const now = useRef(desk);
  const film = useFilm({ id: desk.id, start, end });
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
