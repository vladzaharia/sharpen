import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FastForward,
  Map as MapIcon,
  Maximize,
  Minimize,
  Pause,
  Play,
  Rewind,
  RotateCcw,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  type ReactNode,
  type Ref,
  type RefObject,
  useId,
  useRef,
  useState,
} from "react";
import {
  Button,
  IconButton,
  Options,
  Segmented,
} from "../../../../packages/ui/src";
import type { DeckState } from "./deck";
import type { ReplaySurfaceHandle } from "./surface";

const views = [
  { value: "auto", label: "Auto" },
  { value: "pano", label: "Pano" },
];
const speeds = [0.25, 0.5, 1, 1.5, 2].map((s) => ({
  id: String(s),
  name: `${s}×`,
}));

type Props = {
  state: DeckState;
  first: number;
  last: number;
  go: (seconds: number, pause?: boolean) => void;
  playControl: Ref<HTMLButtonElement>;
  toggle: () => void;
  wide: boolean;
  fullscreen: () => void;
  rate: string;
  speed: (rate: string) => void;
  camera?: {
    view: string;
    angle: (view: string) => void;
    fixed: boolean;
    reset: boolean;
    image: RefObject<ReplaySurfaceHandle | null>;
  };
  playerView?: { active: boolean; toggle: () => void };
  children: ReactNode;
};

export function ReplayToolbar({
  state,
  first,
  last,
  go,
  toggle,
  playControl,
  wide,
  fullscreen,
  rate,
  speed,
  camera,
  playerView,
  children,
}: Props) {
  const [open, show] = useState(false);
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const atStart = state.seconds <= first;
  const atEnd = state.seconds >= last - 1 / 30;
  const locked = camera?.fixed || camera?.view === "pano";
  return (
    <fieldset
      className="rp-toolbar"
      aria-label="Playback"
      data-expanded={open || undefined}
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          e.stopPropagation();
          show(false);
          trigger.current?.focus({ preventScroll: true });
        }
      }}
    >
      <div className="rp-transport">
        <IconButton
          label="Back 5 seconds"
          variant="quiet"
          disabled={atStart}
          onClick={() => go(state.seconds - 5)}
        >
          <Rewind size={19} aria-hidden />
        </IconButton>
        <IconButton
          ref={playControl}
          label={state.playing ? "Pause" : state.ended ? "Replay" : "Play"}
          variant="primary"
          onClick={toggle}
        >
          {state.playing ? (
            <Pause size={20} aria-hidden />
          ) : state.ended ? (
            <RotateCcw size={20} aria-hidden />
          ) : (
            <Play size={20} aria-hidden />
          )}
        </IconButton>
        <IconButton
          label="Forward 5 seconds"
          variant="quiet"
          disabled={atEnd}
          onClick={() => go(state.seconds + 5)}
        >
          <FastForward size={19} aria-hidden />
        </IconButton>
      </div>
      {camera && (
        <div className="rp-camera">
          <Segmented
            label="Camera"
            hideLabel
            disabled={camera.fixed}
            options={views}
            value={camera.fixed ? "" : camera.view}
            onValueChange={camera.angle}
          />
        </div>
      )}
      <div className="rp-extras">
        {playerView && !wide && (
          <Button
            className="rp-show-player"
            aria-label="Player view"
            title="Player view"
            aria-pressed={playerView.active}
            variant="quiet"
            onClick={playerView.toggle}
          >
            <MapIcon size={19} aria-hidden />
            <span>Player view</span>
          </Button>
        )}
        <IconButton
          ref={trigger}
          variant="quiet"
          label="Replay settings"
          aria-controls={id}
          aria-expanded={open}
          onClick={() => show(!open)}
        >
          <SlidersHorizontal size={19} aria-hidden />
        </IconButton>
        <IconButton
          label={wide ? "Exit full screen" : "Full screen"}
          variant="quiet"
          onClick={fullscreen}
        >
          {wide ? (
            <Minimize size={19} aria-hidden />
          ) : (
            <Maximize size={19} aria-hidden />
          )}
        </IconButton>
      </div>
      <section
        id={id}
        className="rp-adjust"
        hidden={!open}
        aria-label="Replay settings"
      >
        <div className="rp-toolset">
          <label htmlFor={`${id}-rate`}>
            <span>Speed</span>
            <Options
              id={`${id}-rate`}
              aria-label="Playback speed"
              value={rate}
              options={speeds}
              onChange={(event) => speed(event.currentTarget.value)}
            />
          </label>
          <div className="rp-step">
            <span>
              <span>Step </span>0.2 s
            </span>
            <div className="rp-nudge">
              <IconButton
                label="Back 0.2 seconds"
                variant="quiet"
                disabled={atStart}
                onClick={() => go(state.seconds - 0.2, true)}
              >
                <ChevronLeft size={19} aria-hidden />
              </IconButton>
              <IconButton
                label="Forward 0.2 seconds"
                variant="quiet"
                disabled={atEnd}
                onClick={() => go(state.seconds + 0.2, true)}
              >
                <ChevronRight size={19} aria-hidden />
              </IconButton>
            </div>
          </div>
          {camera && (
            <div className="rp-zoom">
              <span>Zoom</span>
              <div className="rp-nudge">
                <IconButton
                  label="Zoom out"
                  variant="quiet"
                  disabled={locked}
                  onClick={() => camera.image.current?.zoom(-1)}
                >
                  <ZoomOut size={19} aria-hidden />
                </IconButton>
                <IconButton
                  label="Zoom in"
                  variant="quiet"
                  disabled={locked}
                  onClick={() => camera.image.current?.zoom(1)}
                >
                  <ZoomIn size={19} aria-hidden />
                </IconButton>
                <IconButton
                  label="Reset camera"
                  variant="quiet"
                  disabled={locked || !camera.reset}
                  onClick={() => camera.image.current?.reset()}
                >
                  <Crosshair size={19} aria-hidden />
                </IconButton>
              </div>
            </div>
          )}
        </div>
        {camera && <div className="rp-toolset">{children}</div>}
      </section>
    </fieldset>
  );
}
