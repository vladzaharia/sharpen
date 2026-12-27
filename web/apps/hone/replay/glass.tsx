import { LocateFixed, Search, X } from "lucide-react";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { InFlight } from "../../../../packages/ui/src";
import {
  printKey,
  printLabel,
} from "../../../../src/team/coaching/replay-print";
import { useSignal } from "../../../offline/signal";
import { type FilmTrails, ReplaySurface } from "./surface";
import type { Desk } from "./use-desk";
import type { Kits } from "./world/load";
import type { FilmPuck } from "./world/puck";

const rest = 3000;

/** The picture and the little that may stand on it. Nothing does while it
 * plays, until somebody asks: a first tap wakes the glass, a second plays. */
export function Stage({
  desk,
  recenter,
  kits,
  puck,
  trails,
}: {
  desk: Desk;
  kits?: Kits;
  /** The puck of the game's record, where the film shows it. */
  puck?: FilmPuck;
  /** The lines on the ice. */
  trails?: FilmTrails;
  /** With the settings open a press only says where to look. */
  recenter: boolean;
}) {
  const { state, net, image, index, view, fixed, own, following, searching } =
    desk;
  const [awake, wake] = useState(false);
  const online = useSignal().on;
  const off =
    desk.lost || (!online && (state.loading || Boolean(net?.unavailable)));
  const picked = useRef(false);
  const pressed = useRef<[number, number]>(undefined);
  useEffect(() => {
    if (!awake || !state.playing) return;
    const sleep = setTimeout(() => wake(false), rest);
    return () => clearTimeout(sleep);
  }, [awake, state.playing]);
  const follows = following && !net?.netOnly && view === "auto";
  const tap = (event: MouseEvent) => {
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
    if (pointerType === "touch" && !awake) return wake(true);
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
      ref={desk.box}
      data-angle={
        net?.movie ? (net.selected === "both" ? "both" : "net") : undefined
      }
      data-whole={view !== "auto" || undefined}
      data-awake={awake || !state.playing || undefined}
      onPointerMove={(event) => {
        if (event.pointerType === "mouse" && !awake) wake(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") wake(false);
      }}
    >
      {/* The keyboard has its own button on the picture. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: see above */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: see above */}
      <div
        className="hone-glass__film"
        ref={desk.picture}
        hidden={net?.netOnly || undefined}
        onClick={tap}
        onPointerDownCapture={(event) => {
          pressed.current = [event.clientX, event.clientY];
        }}
      >
        <ReplaySurface
          ref={image}
          lens={index.lens}
          pano={fixed || view === "pano"}
          overlay={desk.overlay}
          skateLine={desk.line && desk.overlay}
          opening={desk.opening}
          puckPaths={desk.paths}
          showPuck={desk.showTrail}
          puckFocus={desk.puck ? desk.puckFocus : undefined}
          onManualChange={desk.aim}
          onFollowChange={desk.follow}
          onFollowed={own ? desk.followPath : undefined}
          onSearching={desk.search}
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
          focus={desk.step ?? desk.witness}
          kits={kits}
          // One puck: the trail that was asked for draws its own.
          recordPuck={desk.showTrail ? undefined : puck}
          // An open question has a drawing of its own.
          trails={desk.step || desk.witness ? undefined : trails}
          cited={
            desk.moment &&
            state.seconds >= desk.moment.start &&
            state.seconds <= desk.moment.end
              ? desk.moment.print &&
                printKey(desk.moment.print.number, desk.moment.print.color)
              : undefined
          }
        />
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
          aria-keyshortcuts="Space K J L , . A M S T P F + - 0"
          onClick={desk.toggle}
        />
        {!!desk.session && <Score desk={desk} />}
        <div className="hone-glass__foot">
          <p className="hone-glass__looking" role="status">
            {follows && searching !== undefined && (
              <>
                <Search aria-hidden />
                {searching === null
                  ? "Player out of view"
                  : `Looking for ${printLabel(searching)}`}
              </>
            )}
          </p>
          <button
            type="button"
            className="hone-glass__unfollow hone-glass__face"
            hidden={!follows}
            onClick={() => image.current?.reset()}
          >
            <X aria-hidden />
            Stop following
          </button>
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

function Score({ desk: { session, state } }: { desk: Desk }) {
  if (!session?.goals.length) return null;
  const before = session.goals.filter(
    (goal) => (goal.watchAt ?? goal.at) <= state.seconds,
  );
  const us = before.filter((goal) => goal.forTeam).length;
  return (
    <p className="hone-glass__bug hone-glass__face">
      <span className="hone-glass__bug-side" data-us>
        <small>Us</small> <b>{us}</b>
      </span>
      <span className="hone-glass__bug-side" data-them>
        <small>{session.opponent}</small> <b>{before.length - us}</b>
      </span>
    </p>
  );
}
