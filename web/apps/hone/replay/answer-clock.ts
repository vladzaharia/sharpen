import { playExclusively } from "../lesson/playback";

export type PlayTime = { seconds: number; playing: boolean; half: boolean };

/** The time of a drawn play. It is not React's, so that only the drawing moves
 * with each picture, not the page around it. */
export class PlayClock {
  state: PlayTime = { seconds: 0, playing: false, half: false };
  private listeners = new Set<() => void>();
  private stop?: () => void;

  /** `stops` are the seconds of the still pictures, the last one is the end. */
  constructor(private readonly stops: readonly number[]) {}

  get end() {
    return this.stops.at(-1) ?? 0;
  }
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private set(change: Partial<PlayTime>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }

  readonly pause = () => {
    this.stop?.();
    this.stop = undefined;
    if (this.state.playing) this.set({ playing: false });
  };
  seek(seconds: number) {
    this.set({ seconds: Math.min(this.end, Math.max(0, seconds)) });
  }
  slow(half: boolean) {
    this.set({ half });
  }
  toStep(index: number) {
    this.pause();
    this.seek(this.stops[index] ?? 0);
  }
  /** Before the first step stands the start. */
  move(by: -1 | 1) {
    const { seconds } = this.state;
    this.pause();
    this.seek(
      by > 0
        ? (this.stops.find((at) => at > seconds + 0.05) ?? this.end)
        : (this.stops.findLast((at) => at < seconds - 0.05) ?? 0),
    );
  }

  /** `still` shows one picture for each step in place of movement. */
  play(still = false) {
    if (this.state.playing) return;
    const release = playExclusively(this.pause);
    if (this.state.seconds >= this.end - 0.02) this.seek(0);
    this.set({ playing: true });
    const rate = () => (this.state.half ? 0.5 : 1);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    const hidden = () => {
      if (document.hidden) this.pause();
    };
    document.addEventListener("visibilitychange", hidden);
    this.stop = () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", hidden);
      release();
    };
    if (still) {
      const next = () => {
        const { seconds } = this.state;
        const to = this.stops.find((at) => at > seconds + 0.05) ?? this.end;
        timer = setTimeout(
          () => {
            this.seek(to);
            if (to >= this.end) this.pause();
            else next();
          },
          ((to - seconds) * 1000) / rate(),
        );
      };
      next();
      return;
    }
    let last = performance.now();
    const tick = (now: number) => {
      // A page that was held up goes on where it was, it does not jump.
      const past = Math.min(100, Math.max(0, now - last)) / 1000;
      last = now;
      this.seek(this.state.seconds + past * rate());
      if (this.state.seconds >= this.end) this.pause();
      else frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  }
  toggle(still?: boolean) {
    if (this.state.playing) this.pause();
    else this.play(still);
  }
}
