import { LocateFixed } from "lucide-react";
import { type MouseEvent, useMemo, useRef } from "react";
import { InFlight } from "../../../../packages/ui/src";
import type { ReplaySpot } from "../../../../src/team/coaching/replay-format";
import { printKey } from "../../../../src/team/coaching/replay-print";
import { useSignal } from "../../../offline/signal";
import type { Chase } from "./chase";
import { together } from "./eye";
import type { Pause } from "./pause";
import { OnFilm, useOnFilm } from "./pause-film";
import { lensOf } from "./picture";
import { type FilmPause, type FilmTrails, ReplaySurface } from "./surface";
import type { Desk } from "./use-desk";
import type { Kits } from "./world/load";
import type { FilmPuck } from "./world/puck";

/** The picture and the little that may stand on it. Nothing does while it
 * plays, until somebody asks: a first tap wakes the glass, a second plays. */
export function Stage({
  desk,
  covered,
  recenter,
  awake,
  kits,
  puck,
  trails,
  pause,
  chase,
  choose,
  eye,
}: {
  desk: Desk;
  /** A complete picture stands in front of the film. */
  covered?: boolean;
  /** Whether what stands on the picture is seen. */
  awake: boolean;
  kits?: Kits;
  /** The puck of the game's record, where the film shows it. */
  puck?: FilmPuck;
  /** The lines on the ice. */
  trails?: FilmTrails;
  /** Whom a press on the film measures from, while it stands still. */
  pause?: Pause;
  /** Whom the picture stays on. */
  chase?: Chase;
  /** Somebody in the picture was pressed. Whether there is somebody to choose. */
  choose?(spot: ReplaySpot): boolean;
  /** Who else is told where the ice lies: a drawing. */
  eye?: FilmPause;
  /** With the settings open a press only says where to look. */
  recenter: boolean;
}) {
  const { state, net, image, index, view, fixed, own, following } = desk;
  const online = useSignal().on;
  const off =
    desk.lost || (!online && (state.loading || Boolean(net?.unavailable)));
  const picked = useRef(false);
  const pressed = useRef<[number, number]>(undefined);
  const follows = following && !net?.netOnly && view === "auto";
  // With the settings open a press is for them, and a question has its own marks.
  const film = useOnFilm(
    recenter || covered || desk.step || desk.witness ? undefined : pause,
    awake,
  );
  const told = useMemo(() => together(film.surface, eye), [film.surface, eye]);
  const tap = (event: MouseEvent, onFilm = false) => {
    const { pointerType } = event.nativeEvent as PointerEvent;
    if (picked.current) {
      picked.current = false;
      return;
    }
    // A drag looks around the picture, and the keyboard zooms it: neither is
    // a tap. The same four pixels as the picture's own drag.
    const from = pressed.current;
    if (
      !event.detail ||
      (from &&
        Math.hypot(event.clientX - from[0], event.clientY - from[1]) >= 4)
    )
      return;
    if (recenter || state.loading) return;
    // The room wakes on every press; this one was only for that.
    if (pointerType === "touch" && !awake) return;
    if (onFilm && film.press(event)) return;
    desk.toggle();
  };
  return (
    // The film and the goalie clip each take a tap; the keyboard has a button.
    // biome-ignore lint/a11y/noStaticElementInteractions: see above
    // biome-ignore lint/a11y/useKeyWithClickEvents: see above
    <div
      className="hone-glass__stage"
      onClick={(event) => {
        if ((event.target as Element).matches("video.hone-glass__net"))
          tap(event);
      }}
      onPointerDownCapture={(event) => {
        pressed.current = [event.clientX, event.clientY];
      }}
      ref={desk.box}
      data-angle={
        net?.movie ? (net.selected === "both" ? "both" : "net") : undefined
      }
      data-whole={view !== "auto" || undefined}
    >
      {/* The keyboard has its own button on the picture. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: see above */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: see above */}
      <div
        className="hone-glass__film"
        ref={desk.picture}
        hidden={net?.netOnly || undefined}
        onClick={(event) => tap(event, true)}
      >
        <ReplaySurface
          ref={image}
          covered={covered}
          inset={desk.inset}
          lens={lensOf(index)}
          pano={fixed || view === "pano"}
          overlay={desk.overlay}
          opening={desk.opening}
          puckPaths={desk.paths}
          puckFocus={desk.puckFocus}
          onManualChange={desk.aim}
          onFollowChange={desk.follow}
          onFollowed={own ? desk.followPath : undefined}
          onViewChange={desk.paused ? desk.angle : undefined}
          onJerseys={own ? desk.setJerseys : undefined}
          onJerseyPick={
            own
              ? (...pick) => {
                  picked.current = true;
                  desk.pickJersey(...pick);
                }
              : undefined
          }
          onPress={
            choose &&
            ((spot) => {
              if (choose(spot)) picked.current = true;
            })
          }
          focus={desk.step ?? desk.witness}
          kits={kits}
          recordPuck={puck}
          // An open question has a drawing of its own.
          trails={desk.step || desk.witness ? undefined : trails}
          pause={told}
          chase={desk.step || desk.witness ? undefined : chase}
          cited={
            desk.moment &&
            state.seconds >= desk.moment.start &&
            state.seconds <= desk.moment.end
              ? desk.moment.print &&
                printKey(desk.moment.print.number, desk.moment.print.color)
              : undefined
          }
        />
        <OnFilm film={film} />
      </div>
      {net?.movie}
      {off && (
        <div className="hone-glass__wait">
          <p role="status">Film needs a signal</p>
        </div>
      )}
      {!off && net?.unavailable && (
        <div className="hone-glass__wait" role="alert">
          <p>Goalie clip unavailable</p>
          <button type="button" className="button" onClick={net.retry}>
            Try again
          </button>
        </div>
      )}
      {!off &&
        state.loading &&
        !net?.unavailable &&
        (!net?.netOnly || state.playing) && (
          <div className="hone-glass__wait">
            <InFlight>Loading video</InFlight>
          </div>
        )}
      <div className="hone-glass">
        <button
          type="button"
          className="hone-room__pane"
          aria-label={state.playing ? "Pause the picture" : "Play the picture"}
          aria-keyshortcuts="Space K J L , . PageUp PageDown A D S T P R H F + - 0 1 2 3 4 5 6"
          onClick={desk.toggle}
        />
        <div className="hone-glass__foot">
          <button
            type="button"
            className="hone-glass__backto"
            hidden={!desk.manual || follows || desk.lockedCamera}
            onClick={() => image.current?.reset()}
          >
            <LocateFixed aria-hidden />
            Back to the play
          </button>
        </div>
      </div>
    </div>
  );
}

/** The score at the moment the film shows. */
export function Score({ desk: { session, state } }: { desk: Desk }) {
  if (!session?.goals.length) return null;
  const before = session.goals.filter(
    (goal) => (goal.watchAt ?? goal.at) <= state.seconds,
  );
  const us = before.filter((goal) => goal.forTeam).length;
  return (
    <div className="hone-glass">
      <p className="hone-glass__bug hone-glass__face">
        <span className="hone-glass__bug-side" data-us>
          <small>Us</small> <b>{us}</b>
        </span>
        <span className="hone-glass__bug-side" data-them>
          <small>{session.opponent}</small> <b>{before.length - us}</b>
        </span>
      </p>
    </div>
  );
}
