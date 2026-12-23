import { useState } from "react";
import type { FilmSide } from "./sides";

/** The end kept is the one we defend: the one we shoot away from. */
export const endsPicked = (shoot: FilmSide): FilmSide =>
  shoot === "left" ? "right" : "left";

/** Which way the viewer's team shoots in the first period. Ends change between
 * periods and the film does not know where its periods start, so the answer
 * is never carried over to the rest of the rink. */
export function Ends({
  side,
  tall,
  ask,
}: {
  side?: FilmSide;
  /** The rink stands upright: its ends are up and down. */
  tall?: boolean;
  /** Keeps an answer. Without it, the viewer cannot give one. */
  ask?: (side: FilmSide) => void;
}) {
  const [again, setAgain] = useState(false);
  const words = tall
    ? { left: "Up", right: "Down" }
    : { left: "Left", right: "Right" };
  if (side && !again) {
    const said = `We shoot ${words[endsPicked(side)].toLowerCase()} in the first period`;
    return ask ? (
      <button
        type="button"
        className="button hone-rink__ends"
        onClick={() => setAgain(true)}
      >
        {said}
      </button>
    ) : (
      <p className="hone-rink__ends">{said}</p>
    );
  }
  if (!ask) return null;
  return (
    <fieldset className="hone-rink__ask">
      <legend>In the first period, we shoot this way</legend>
      {(["left", "right"] as const).map((shoot) => (
        <button
          key={shoot}
          type="button"
          className="button"
          onClick={() => {
            setAgain(false);
            ask(endsPicked(shoot));
          }}
        >
          {words[shoot]}
        </button>
      ))}
    </fieldset>
  );
}
