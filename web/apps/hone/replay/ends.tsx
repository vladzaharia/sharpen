import { useCallback, useContext, useId, useRef, useState } from "react";
import { type FilmSide, FilmSides } from "./sides";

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
  ask?: (side: FilmSide) => Promise<boolean> | void;
}) {
  const { busy } = useContext(FilmSides);
  const [again, setAgain] = useState(false);
  const asked = useId();
  // A press replaces the control under the finger: focus goes to what replaced it.
  const pressed = useRef(false);
  const follow = useCallback((at: HTMLButtonElement | null) => {
    if (!at || !pressed.current) return;
    pressed.current = false;
    at.focus();
  }, []);
  const words = tall
    ? { left: "Up", right: "Down" }
    : { left: "Left", right: "Right" };
  if (side && !again) {
    const said = `We shoot ${words[endsPicked(side)].toLowerCase()} in the first period`;
    return ask ? (
      <button
        ref={follow}
        type="button"
        className="button hone-rink__ends"
        onClick={() => {
          pressed.current = true;
          setAgain(true);
        }}
      >
        {said}
      </button>
    ) : (
      <p className="hone-rink__ends">{said}</p>
    );
  }
  if (!ask) return null;
  return (
    <fieldset className="hone-rink__ask" aria-labelledby={asked}>
      <span id={asked}>First period, we shoot</span>
      {(["left", "right"] as const).map((shoot) => (
        <button
          key={shoot}
          ref={shoot === "left" ? follow : undefined}
          type="button"
          className="button"
          disabled={busy}
          onClick={async () => {
            pressed.current = true;
            // The question stands until the answer is kept.
            if ((await ask(endsPicked(shoot))) !== false) setAgain(false);
          }}
        >
          {words[shoot]}
        </button>
      ))}
    </fieldset>
  );
}
