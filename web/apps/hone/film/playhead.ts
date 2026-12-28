import { useEffect, useMemo, useSyncExternalStore } from "react";
import { playExclusively } from "../lesson/playback";
import type { DeckState } from "../replay/deck";

/** A stretch of one film, in seconds of its own clock. */
export type FilmSource = {
  id: string;
  start: number;
  end: number;
  /** A clip of its own from behind the net. Otherwise `id` is a film. */
  camera?: "net";
};
/** No signal, not loaded, taken away, or nothing this device can play. */
export type FilmTrouble = "signal" | "failed" | "gone" | "format";
/** A clip this device has no way to play. */
export class Undecodable extends Error {}
export type FilmState = DeckState & {
  /** Somebody asked for the film, so it may be loaded. */
  wanted: boolean;
  /** A picture of the film has been drawn. Until then the still stays. */
  shown: boolean;
  trouble?: FilmTrouble;
};
/** What a loaded film answers to. */
export type FilmEngine = {
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  /** That second can be shown without asking the network. */
  near(seconds: number): boolean;
  speed(rate: number): void;
};

/** Where a film stands. The picture, the ruler, the moments and the gap share
 * one, and it answers before any film is loaded. One plays at a time. */
export class Playhead {
  state: FilmState;
  rate = 1;
  private readonly listeners = new Set<() => void>();
  private engine?: FilmEngine;
  private attaching = false;
  /** A finger, or a drawing, has the film. */
  scrubbing = false;
  private resumes = false;
  private release?: () => void;

  constructor(
    readonly source: FilmSource,
    at = source.start,
  ) {
    this.state = {
      seconds: this.inside(at),
      playing: false,
      loading: false,
      ended: false,
      wanted: false,
      shown: false,
    };
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private inside(seconds: number) {
    const { start, end } = this.source;
    return Math.max(start, Math.min(end, seconds));
  }

  private set(change: Partial<FilmState>) {
    const next = { ...this.state, ...change };
    const keys = Object.keys(next) as (keyof FilmState)[];
    if (keys.every((key) => next[key] === this.state[key])) return;
    this.state = next;
    for (const listener of [...this.listeners]) listener();
  }

  private letGo() {
    const release = this.release;
    this.release = undefined;
    release?.();
  }

  /** Loads the film and shows where it stands, without playing it. */
  open() {
    const { wanted, trouble } = this.state;
    if (wanted && !trouble) return;
    this.set({ wanted: true, loading: true, trouble: undefined });
  }

  play() {
    if (this.state.playing) return;
    this.letGo();
    this.release = playExclusively(this.pause);
    const { ended } = this.state;
    this.set({
      playing: true,
      wanted: true,
      trouble: undefined,
      ended: false,
      ...(ended && { seconds: this.source.start }),
      ...(!this.engine && { loading: true }),
    });
    this.engine?.play();
  }

  readonly pause = () => {
    this.letGo();
    this.resumes = false;
    this.set({ playing: false });
    this.engine?.pause();
  };

  toggle() {
    if (this.state.playing) this.pause();
    else this.play();
  }

  seek(seconds: number) {
    this.open();
    this.set({ seconds: this.inside(seconds), ended: false });
    this.engine?.seek(this.state.seconds);
  }

  /** Follows a finger. The time is there at once, the picture as soon as it can be. */
  scrub(seconds: number) {
    if (!this.scrubbing) {
      const { playing } = this.state;
      this.pause();
      this.scrubbing = true;
      this.resumes = playing;
    }
    this.open();
    this.set({ seconds: this.inside(seconds), ended: false });
    if (this.engine?.near(this.state.seconds))
      this.engine.seek(this.state.seconds);
  }

  /** Ends a scrub where the film stands, without asking for that second again. */
  cancel() {
    this.scrubbing = false;
    this.resumes = false;
  }

  /** The finger let go. */
  drop() {
    if (!this.scrubbing) return;
    this.scrubbing = false;
    const { resumes } = this;
    this.resumes = false;
    this.engine?.seek(this.state.seconds);
    if (resumes) this.play();
  }

  speed(rate: number) {
    this.rate = rate;
    this.engine?.speed(rate);
  }

  retry() {
    this.set({ trouble: undefined });
    this.play();
  }

  attach(engine: FilmEngine) {
    const { playing } = this.state;
    this.attaching = true;
    this.engine = engine;
    engine.speed(this.rate);
    engine.seek(this.state.seconds);
    if (playing) engine.play();
    this.attaching = false;
    this.set({ playing });
  }

  detach() {
    this.engine = undefined;
    this.letGo();
    this.set({ playing: false, loading: false, shown: false, wanted: false });
  }

  drawn() {
    this.set({ shown: true });
  }

  report({ seconds, playing, loading, ended }: DeckState) {
    if (this.attaching) return this.set({ loading });
    this.set({
      playing,
      loading,
      ended,
      ...(!this.scrubbing && { seconds: this.inside(seconds) }),
    });
    if (!playing) this.letGo();
  }

  fail(trouble: FilmTrouble) {
    this.engine = undefined;
    this.scrubbing = false;
    this.letGo();
    this.set({ trouble, playing: false, loading: false, shown: false });
  }
}

/** What went wrong, from an answer of the server or a broken connection. */
export function troubleOf(error: unknown, online: boolean): FilmTrouble {
  if (error instanceof Undecodable) return "format";
  const status = (error as { status?: number } | null)?.status;
  if (status === 401 || status === 403 || status === 404 || status === 410)
    return "gone";
  return online ? "failed" : "signal";
}

/** The playhead of one stretch of film. Another stretch gets a new one. */
export function useFilm({ id, start, end, camera }: FilmSource, at?: number) {
  const film = useMemo(
    () => new Playhead({ id, start, end, camera }, at),
    [id, start, end, camera, at],
  );
  useEffect(() => () => film.pause(), [film]);
  return film;
}

/** One value of the playhead. Draws again only when that value changes. */
export function useFilmValue<T extends string | number | boolean | undefined>(
  film: Playhead,
  read: (state: FilmState) => T,
) {
  const get = () => read(film.state);
  return useSyncExternalStore(film.subscribe, get, get);
}
