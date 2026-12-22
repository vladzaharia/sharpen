import { Check, WifiOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { move } from "../../packages/ui/src";
import { feel } from "../../packages/ui/src/feel";
import { signalWords } from "./signal-words";

/** What `useSignal()` of `web/offline` answers. */
export type Signal = {
  on: boolean;
  /** Epoch ms of the oldest read in view. */
  savedAt?: number;
  /** Changes that wait to be sent. */
  waiting: number;
  retry(): Promise<boolean>;
};

/** Milliseconds "Back" stays, and "Still no signal". */
const STAYS = { back: 1500, still: 2200 };

/** The one line that says the signal is gone, until it is back. */
export function SignalStrip({
  signal: { on, savedAt, waiting, retry },
  where,
  raised,
  onLeft,
}: {
  signal: Signal;
  where: "head" | "side";
  /** On a black field it is lifted, or nobody would see where it ends. */
  raised: boolean;
  onLeft(): void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [trying, setTrying] = useState(false);
  const [still, setStill] = useState(false);
  const most = useRef(0);
  if (!on) most.current = Math.max(most.current, waiting);
  const sent = most.current - waiting;
  const left = useRef(onLeft);
  left.current = onLeft;

  useEffect(() => {
    if (!on) return;
    if (sent > 0) feel("light");
    let gone = false;
    const timer = setTimeout(() => {
      const element = root.current;
      if (!element) return;
      const { offsetWidth } = element;
      const tan =
        Number.parseFloat(
          getComputedStyle(element).getPropertyValue("--tan"),
        ) || 0;
      void move(
        element,
        { translate: `104% ${-offsetWidth * 1.04 * tan}px` },
        { ms: 240 },
      ).finished.then(() => !gone && left.current());
    }, STAYS.back);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [on, sent]);

  useEffect(() => {
    if (!still) return;
    const timer = setTimeout(() => setStill(false), STAYS.still);
    return () => clearTimeout(timer);
  }, [still]);

  const [first, second] = signalWords({ on, savedAt, waiting, sent, still });
  return (
    <div
      ref={root}
      className="shell-signal"
      data-where={where}
      data-raised={raised || undefined}
      data-back={on || undefined}
      data-trying={trying || undefined}
    >
      {on ? <Check aria-hidden="true" /> : <WifiOff aria-hidden="true" />}
      <p role="status">
        <b>{first}</b> {second && <span>{second}</span>}
      </p>
      {!on && (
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
