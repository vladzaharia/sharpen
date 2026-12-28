import { Minus, Plus, X } from "lucide-react";
import {
  type RefObject,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { Slab } from "../../../../packages/ui/src/slab";
import { speedNames } from "./keys";
import type { Desk } from "./use-desk";
import type { RinkControls } from "./world/space";

/** Too narrow or too low for Settings to stand in the page. */
const small =
  "(max-width: 43.74em), (max-height: 500px) and (orientation: landscape)";

function changed(tell: () => void) {
  const media = matchMedia(small);
  media.addEventListener("change", tell);
  return () => media.removeEventListener("change", tell);
}

const useSmall = () =>
  useSyncExternalStore(
    changed,
    () => matchMedia(small).matches,
    () => false,
  );

/** The finer controls. The film and its keys stay in sight and in reach while
 * they are turned. */
export function Knobs({
  desk,
  covered,
  rink,
  close,
}: {
  desk: Desk;
  covered: boolean;
  rink?: RefObject<RinkControls | null>;
  close(): void;
}) {
  const { state, first, last, go, net, lockedCamera } = desk;
  const image = rink ?? desk.image;
  const over = useSmall() || desk.wide;
  const panel = useRef<HTMLElement>(null);
  // Above the page, its slanted edges and its menu. Full screen is such a layer
  // itself, so a change of it needs the panel laid on top again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useLayoutEffect(() => {
    const layer = panel.current;
    if (!over || !layer?.showPopover) return;
    layer.showPopover();
    return () => {
      if (layer.matches(":popover-open")) layer.hidePopover();
    };
  }, [over, desk.wide]);
  const both = net?.selected === "both";
  const still = !rink && (lockedCamera || desk.view === "pano");
  return (
    <section
      ref={panel}
      className="hone-knobs"
      aria-label="Settings"
      popover={over ? "manual" : undefined}
    >
      <div className="hone-knobs__head">
        <h3>Settings</h3>
        <button type="button" aria-label="Close" title="Close" onClick={close}>
          <X aria-hidden />
        </button>
      </div>
      <div className="hone-knobs__line">
        <b>Speed</b>
        <Slab
          label="Speed"
          options={speedNames}
          value={desk.rate}
          onChange={desk.speed}
        />
      </div>
      <div className="hone-knobs__line">
        <b>Step</b>
        <button
          type="button"
          aria-label="Back 0.2 seconds"
          title="Back 0.2 seconds"
          disabled={state.seconds <= first}
          onClick={() => go(state.seconds - 0.2, true)}
        >
          <Minus aria-hidden />
        </button>
        <span>0.2 s</span>
        <button
          type="button"
          aria-label="Forward 0.2 seconds"
          title="Forward 0.2 seconds"
          disabled={state.seconds >= last - 1 / 30}
          onClick={() => go(state.seconds + 0.2, true)}
        >
          <Plus aria-hidden />
        </button>
      </div>
      {(rink || (!covered && desk.index.lens)) && (
        <div className="hone-knobs__line">
          <b>Zoom</b>
          <button
            type="button"
            disabled={
              !rink && (lockedCamera || !(desk.manual || desk.following))
            }
            onClick={() => image.current?.reset()}
          >
            Reset
          </button>
          <button
            type="button"
            aria-label="Zoom out"
            title="Zoom out"
            disabled={still}
            onClick={() => image.current?.zoom(-1)}
          >
            <Minus aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            title="Zoom in"
            disabled={still}
            onClick={() => image.current?.zoom(1)}
          >
            <Plus aria-hidden />
          </button>
        </div>
      )}
      {!covered && desk.index.lens && (
        <div className="hone-knobs__line" data-off={!both || undefined}>
          <b>Rink camera</b>
          <Slab
            label="Rink camera"
            options={[
              { value: "auto", label: "Auto" },
              { value: "pano", label: "Pano" },
            ]}
            value={desk.fixed ? "pano" : desk.view}
            disabled={lockedCamera || !both}
            onChange={desk.angle}
          />
        </div>
      )}
    </section>
  );
}
