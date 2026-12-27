import {
  FastForward,
  Maximize,
  Play,
  Rewind,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
} from "lucide-react";
import { Ways } from "./ways";

const nothing = () => {};
const off = {
  film: true,
  question: true,
  line: true,
  heat: true,
  events: true,
};

/** The keys while there is no film: in their places, so nothing jumps. */
export function RestingKeys() {
  return (
    <div className="hone-keys__console" inert aria-hidden>
      <div className="hone-room__pictures">
        <button type="button" className="hone-room__pictures-full">
          <Maximize aria-hidden />
        </button>
      </div>
      <div className="hone-keys__tape" />
      <div className="hone-game-line__gamebar">
        <button type="button">
          <SkipBack aria-hidden />
        </button>
        <div className="hone-game-line" />
        <button type="button">
          <SkipForward aria-hidden />
        </button>
      </div>
      <div className="hone-keys">
        <button type="button" data-jump>
          <Rewind aria-hidden />
        </button>
        <button type="button" className="hone-keys__play">
          <Play aria-hidden />
        </button>
        <button type="button" data-jump>
          <FastForward aria-hidden />
        </button>
        <p className="hone-keys__clock">0:00</p>
        <span className="hone-keys__room" />
        <button type="button">
          <SlidersHorizontal aria-hidden />
        </button>
      </div>
    </div>
  );
}

export function RestingWays() {
  return <Ways way="film" set={nothing} off={off} />;
}
