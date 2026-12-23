import { useLayoutEffect, useRef } from "react";
import { type Playhead, useFilm } from "../film";
import type { Window } from "./timeline";
import type { Desk } from "./use-desk";

/** One moment's stretch of the open film, as the film parts read it. */
export function usePlayhead(desk: Desk, { start, end }: Window): Playhead {
  const { state, drawn, trouble } = desk;
  const now = useRef(desk);
  const film = useFilm({ id: desk.id, start, end });
  useLayoutEffect(() => {
    now.current = desk;
  });
  useLayoutEffect(() => {
    if (trouble) return film.fail(trouble);
    // The signal is back.
    if (film.state.trouble) film.open();
    // The film already stands where the page put it.
    let joining = true;
    film.report(now.current.state);
    film.attach({
      play: () => {
        if (!now.current.state.playing) now.current.toggle();
      },
      pause: () => now.current.deck.current?.pause(),
      seek: (seconds) => {
        if (joining) return;
        // A scrub leaves the page where the reader has it.
        if (film.scrubbing) now.current.go(seconds, true);
        else now.current.freeze(seconds);
      },
      near: () => true,
      speed: () => {},
    });
    joining = false;
    return () => film.detach();
  }, [film, trouble]);
  useLayoutEffect(() => {
    if (drawn && !trouble) film.drawn();
  }, [film, drawn, trouble]);
  useLayoutEffect(() => film.report(state), [film, state]);
  return film;
}
