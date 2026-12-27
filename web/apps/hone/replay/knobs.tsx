import { LocateFixed, Minus, Plus } from "lucide-react";
import { Slab } from "../../../../packages/ui/src/slab";
import { speedNames } from "./keys";
import type { Desk } from "./use-desk";

/** The finer controls. They take the place of what is under the film, so the
 * picture stays in sight while they are turned. */
export function Knobs({ desk }: { desk: Desk }) {
  const { state, first, last, go, image, net, lockedCamera } = desk;
  return (
    <section className="hone-room__panel hone-knobs" aria-label="Settings">
      <h3 className="hone-knobs__name">Settings</h3>
      <div className="hone-knobs__set">
        <Slab
          label="Speed"
          options={speedNames}
          value={desk.rate}
          onChange={(rate) => {
            desk.speed(rate);
            desk.deck.current?.speed(Number(rate));
          }}
        />
        <div className="hone-knobs__nudge">
          <b>Step</b>
          <div>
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
        </div>
        {desk.index.lens && (
          <div className="hone-knobs__nudge">
            <b>Zoom</b>
            <button
              type="button"
              disabled={lockedCamera || !(desk.manual || desk.following)}
              onClick={() => image.current?.reset()}
            >
              <LocateFixed aria-hidden />
              Reset
            </button>
            <div>
              <button
                type="button"
                aria-label="Zoom out"
                title="Zoom out"
                disabled={lockedCamera || desk.view === "pano"}
                onClick={() => image.current?.zoom(-1)}
              >
                <Minus aria-hidden />
              </button>
              {/* Keeps the signs under those of Step. */}
              <span />
              <button
                type="button"
                aria-label="Zoom in"
                title="Zoom in"
                disabled={lockedCamera || desk.view === "pano"}
                onClick={() => image.current?.zoom(1)}
              >
                <Plus aria-hidden />
              </button>
            </div>
          </div>
        )}
        {net?.selected === "both" && (
          <div className="hone-knobs__nudge">
            <b>Rink camera</b>
            <Slab
              label="Rink camera"
              options={[
                { value: "auto", label: "Auto" },
                { value: "pano", label: "Pano" },
              ]}
              value={desk.fixed ? "pano" : desk.view}
              disabled={lockedCamera}
              onChange={desk.angle}
            />
          </div>
        )}
      </div>
    </section>
  );
}
