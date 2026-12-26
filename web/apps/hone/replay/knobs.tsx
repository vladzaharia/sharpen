import { ChevronRight, LocateFixed, Minus, Plus, X } from "lucide-react";
import { Options, Switch } from "../../../../packages/ui/src";
import { Slab } from "../../../../packages/ui/src/slab";
import { PICK_JERSEY, PUCK_UNSEEN } from "../../../../src/copy";
import { stamp } from "./clock";
import { controlLabels } from "./game-log";
import { speedNames } from "./keys";
import type { Desk } from "./use-desk";

/** The finer controls. They take the place of what is under the film, so the
 * picture stays in sight while they are turned. */
export function Knobs({
  desk,
  playerView,
}: {
  desk: Desk;
  playerView?: { on: boolean; toggle(): void };
}) {
  const { state, first, last, go, image, net, lockedCamera, own, nextPath } =
    desk;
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
        {playerView && (
          <div className="hone-knobs__nudge">
            <Switch
              label="Player view"
              checked={playerView.on}
              onCheckedChange={playerView.toggle}
            />
          </div>
        )}
        {desk.index.lens && (
          <div className="hone-knobs__nudge">
            <Switch
              label="Mark skaters"
              disabled={lockedCamera}
              checked={!lockedCamera && desk.overlay}
              onCheckedChange={desk.markSkaters}
            />
          </div>
        )}
        {own && desk.index.lens && <Follow desk={desk} />}
        {own && desk.index.lens && (
          <div className="hone-knobs__nudge">
            <Switch
              label="Skater trail"
              checked={desk.line && desk.overlay}
              disabled={lockedCamera || (!desk.line && !desk.canPick)}
              onCheckedChange={(on) => {
                desk.trail(on);
                if (on && !desk.following) desk.preparePick();
              }}
            />
          </div>
        )}
        {nextPath !== undefined && (
          <div className="hone-knobs__nudge">
            <Switch
              label="Puck trail"
              disabled={net?.netOnly}
              checked={desk.puck}
              onCheckedChange={desk.showPuck}
            />
            <button type="button" onClick={() => desk.findPuck(nextPath)}>
              Next path {stamp(nextPath, 1)}
            </button>
          </div>
        )}
        {!!desk.log.controls.length && (
          <div className="hone-knobs__nudge hone-knobs__nudge--puck">
            <b>Puck</b>
            <span>
              {!state.loading && desk.control
                ? controlLabels[desk.control.control]
                : PUCK_UNSEEN}
            </span>
          </div>
        )}
      </div>
    </section>
  );
}

/** Keeps the picture on one skater, picked by the number on the jersey. */
export function Follow({ desk }: { desk: Desk }) {
  const { net, overlay, paused, choices, following, readings, image } = desk;
  return (
    <div className="hone-knobs__nudge hone-knobs__nudge--follow">
      <b>Follow</b>
      {following && (
        <button type="button" onClick={() => image.current?.reset()}>
          <X aria-hidden />
          Stop
        </button>
      )}
      {overlay && paused ? (
        <Options
          // The choices belong to one paused picture.
          key={desk.state.seconds}
          ref={desk.picker}
          aria-label={PICK_JERSEY}
          title="Estimated jersey numbers and colors"
          empty={choices.length ? PICK_JERSEY : "No jersey seen"}
          value=""
          disabled={net?.netOnly || !choices.length}
          options={choices}
          onChange={(event) => {
            const { value } = event.currentTarget;
            const choice = choices.find((c) => c.id === value);
            if (!choice) return;
            if (choice.at !== undefined)
              desk.findJersey(choice.number, choice.at);
            else if (readings)
              image.current?.selectJersey(readings, choice.number);
          }}
        />
      ) : (
        <button
          type="button"
          disabled={net?.netOnly || !desk.canPick}
          onClick={() => {
            desk.focusPicker.current = true;
            desk.preparePick();
          }}
        >
          {PICK_JERSEY}
          <ChevronRight aria-hidden />
        </button>
      )}
    </div>
  );
}
