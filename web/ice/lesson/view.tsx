import { Crosshair } from "lucide-react";
import {
  type ReactNode,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Styles } from "../../shell/styles";
import { compactRink } from "../controls";
import type { Drawing } from "./picture";
import type { Lesson } from "./scene";
import css from "./view.css?url";

type Clock = {
  state: { seconds: number };
  subscribe(onTime: () => void): () => void;
};

/** Never create another playback loop. A drill pushes its own percent on
 * render. An answer publishes seconds outside React, including paused seeks. */
export function LessonView({
  lesson,
  clock,
  time = 0,
  guides = false,
  play,
  label,
  onShown,
  failure,
  children,
}: {
  lesson: Lesson;
  clock?: Clock;
  time?: number;
  guides?: boolean;
  play(): void;
  label: string;
  onShown(shown: boolean): void;
  failure?(): void;
  children: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const ink = useRef<HTMLCanvasElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const view = useRef<Drawing>(undefined);
  const scope = `${lesson.scene.asset.split("-")[0]}/${lesson.scene.turned ?? 0}`;
  const [active, show] = useState<string>();
  const [turned, turn] = useState(false);
  const shown = active === scope;
  const playing = useEffectEvent(() => {
    if (button.current && !compactRink(button.current)) play();
  });
  const read = useEffectEvent(() => ({
    percent: clock ? (100 * clock.state.seconds) / lesson.scene.duration : time,
    guides,
    lesson,
  }));
  const notify = useEffectEvent(onShown);
  const failed = useEffectEvent(() => failure?.());
  useLayoutEffect(() => {
    const surface = canvas.current;
    const marks = ink.current;
    const control = button.current;
    if (!surface || !marks || !control) return;
    const controller = new AbortController();
    const { signal } = controller;
    function close() {
      controller.abort();
      view.current = undefined;
      notify(false);
    }
    function fail() {
      if (signal.aborted) return;
      close();
      show(undefined);
      failed();
    }
    turn(false);
    import("./picture")
      .then(({ attach }) =>
        attach({
          canvas: surface,
          ink: marks,
          button: control,
          signal,
          read,
          play: playing,
          turned: () => turn(true),
          ready() {
            show(scope);
            notify(true);
          },
          fail,
        }),
      )
      .then((drawing) => {
        if (!drawing || signal.aborted) return;
        view.current = drawing;
      })
      .catch(fail);
    return close;
  }, [scope]);
  useLayoutEffect(() => clock?.subscribe(() => view.current?.draw()), [clock]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the drill's own clock and path switch trigger each paint.
  useLayoutEffect(() => {
    view.current?.draw();
  }, [time, guides, lesson, clock]);
  return (
    <>
      <Styles href={css} />
      {!shown && children}
      <div className="ice-view" data-shown={shown || undefined} inert={!shown}>
        <canvas key={scope} aria-hidden ref={canvas} />
        <canvas aria-hidden ref={ink} />
        <span className="ice-view__area" aria-hidden />
        <button
          type="button"
          className="ice-view__surface"
          ref={button}
          aria-label={label}
          onClick={(event) => {
            if (event.detail === 0) play();
          }}
        />
        {turned && (
          <button
            type="button"
            className="ice-view__reset"
            aria-label="Rink camera"
            onClick={() => {
              view.current?.reset();
              turn(false);
              button.current?.focus({ preventScroll: true });
            }}
          >
            <Crosshair aria-hidden size={19} />
          </button>
        )}
      </div>
    </>
  );
}
