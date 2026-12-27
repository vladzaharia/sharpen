import { Check, WifiOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { type Motion, move } from "../../packages/ui/src";
import { feel } from "../../packages/ui/src/feel";
import { signalWords } from "./signal-words";

/** What `useSignal()` of `web/offline` answers. */
export type Signal = {
  on: boolean;
  /** Epoch ms of the oldest read in view. */
  savedAt?: number;
  /** Changes that wait to be sent. */
  waiting: number;
  /** The strip leaves without a word when the signal is back. */
  quiet?: boolean;
  retry(): Promise<boolean>;
};

/** Milliseconds "Back" stays, and "Still no signal". */
const STAYS = { back: 1500, still: 2200 };

/** The one line that says the signal is gone, until it is back. Its live region stands all the
 * time, empty while there is nothing to say: one that comes with its words may stay silent. */
export function SignalStrip({
  signal: { on, savedAt, waiting, quiet = false, retry },
  shown,
  where,
  raised,
  onLeft,
}: {
  signal: Signal;
  shown: boolean;
  where: "head" | "side";
  /** On a black field it is lifted, or nobody would see where it ends. */
  raised: boolean;
  onLeft(): void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [trying, setTrying] = useState(false);
  const [still, setStill] = useState(false);
  const most = useRef(0);
  if (!shown) most.current = 0;
  if (!on) most.current = Math.max(most.current, waiting);
  const sent = most.current - waiting;
  const left = useRef(onLeft);
  left.current = onLeft;

  useEffect(() => {
    if (!on || !shown) return;
    if (sent > 0) feel("light");
    let gone = false;
    let leaving: Motion | undefined;
    const timer = setTimeout(
      () => {
        const element = root.current;
        if (!element) return;
        const { offsetWidth } = element;
        const tan =
          Number.parseFloat(
            getComputedStyle(element).getPropertyValue("--tan"),
          ) || 0;
        leaving = move(
          element,
          { translate: `104% ${-offsetWidth * 1.04 * tan}px` },
          { ms: 240 },
        );
        void leaving.finished.then(() => !gone && left.current());
      },
      quiet ? 0 : STAYS.back,
    );
    return () => {
      gone = true;
      clearTimeout(timer);
      // Gone again while it left: back in its place.
      if (leaving)
        for (const run of root.current?.getAnimations() ?? []) run.cancel();
    };
  }, [on, shown, sent, quiet]);

  useEffect(() => {
    if (!still) return;
    const timer = setTimeout(() => setStill(false), STAYS.still);
    return () => clearTimeout(timer);
  }, [still]);

  const back = on && !quiet;
  const [first, second] = signalWords({
    on: back,
    savedAt,
    waiting,
    sent,
    still,
  });
  return (
    <div
      ref={root}
      className={shown ? "shell-signal" : "sr-only"}
      data-where={shown ? where : undefined}
      // Slanted beside a level app too, so it is one thing everywhere.
      data-volume={shown && where === "side" ? "loud" : undefined}
      data-night={shown ? "" : undefined}
      data-raised={(shown && raised) || undefined}
      data-back={(shown && back) || undefined}
      data-trying={(shown && trying) || undefined}
    >
      {shown &&
        (back ? <Check aria-hidden="true" /> : <WifiOff aria-hidden="true" />)}
      <p role="status">
        {shown && (
          <>
            <b>{first}</b> {second && <span>{second}</span>}
          </>
        )}
      </p>
      {shown && !on && (
        <button
          type="button"
          aria-disabled={trying || undefined}
          onClick={async () => {
            if (trying) return;
            setTrying(true);
            const answered = await retry().catch(() => false);
            setTrying(false);
            setStill(!answered);
          }}
        >
          Try again
        </button>
      )}
    </div>
  );
}
