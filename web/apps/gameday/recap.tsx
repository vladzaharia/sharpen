import { Share2 } from "lucide-react";
import { type CSSProperties, useRef, useState } from "react";
import { Crest, Plate, toast } from "../../../packages/ui/src";
import { NOBODY_NAMED } from "../../../src/copy";
import { Button, ConfirmDialog } from "../../ui";
import { isNamed } from "../player/game/goals";
import { theirCrest } from "./day/parts";
import { firstName } from "./day/words";
import type { DayGame } from "./jobs";
import { goalWords, type RecapStep } from "./recap-words";

/** The goals as they fell, ours by number and theirs by crest, over the score each one made. */
export function GoalStrip({
  steps,
  game,
  us,
  them,
}: {
  steps: RecapStep[];
  game: DayGame;
  us: string;
  them: string;
}) {
  if (!steps.length) return null;
  const team = theirCrest(game);
  return (
    <ol
      className="rally-wrap-up__goals"
      aria-label="Goals"
      style={{ "--goals": steps.length } as CSSProperties}
    >
      {steps.map((step) => {
        const { key, ours, score } = step;
        const words = score?.join("–");
        return (
          <li key={key} data-theirs={ours ? undefined : ""}>
            <span className="rally-wrap-up__puck" aria-hidden>
              {ours ? (
                <Plate
                  name={isNamed(ours.scorer) ? ours.scorer : undefined}
                  number={ours.numeral ?? null}
                />
              ) : (
                <Crest team={team} size={32} decorative />
              )}
            </span>
            {words && <b aria-hidden>{words}</b>}
            <small aria-hidden>
              {ours && isNamed(ours.scorer) && firstName(ours.scorer)}
            </small>
            {!!ours?.assists.length && (
              <small aria-hidden>
                {ours.assists.map(firstName).join(", ")}
              </small>
            )}
            <span className="sr-only">
              {[
                words,
                ours?.scorer === NOBODY_NAMED
                  ? NOBODY_NAMED
                  : goalWords(step, us, them),
              ]
                .filter(Boolean)
                .join(", ")}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** The night in words, by the phone's own share sheet. */
export function ShareRecap({ text }: { text: string }) {
  const [manual, setManual] = useState(false);
  const words = useRef<HTMLTextAreaElement>(null);
  const share = async () => {
    if (navigator.share)
      try {
        await navigator.share({ text });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError")
          return;
      }
    try {
      await navigator.clipboard.writeText(text);
      toast("Recap copied");
    } catch {
      setManual(true);
    }
  };
  return (
    <>
      <Button
        variant="primary"
        className="rally-roll__main"
        onClick={() => void share()}
      >
        <Share2 aria-hidden /> Share the recap
      </Button>
      {manual && (
        <ConfirmDialog
          title="Copy recap"
          confirm="Done"
          cancel={null}
          paint="snow"
          initialFocus={words}
          onConfirm={() => setManual(false)}
          onClose={() => setManual(false)}
        >
          <textarea
            ref={words}
            className="input"
            aria-label="Recap"
            rows={6}
            readOnly
            value={text}
            onFocus={(event) => event.currentTarget.select()}
          />
        </ConfirmDialog>
      )}
    </>
  );
}
