import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { Button, Choice, ConfirmDialog } from "../../../packages/ui/src";
import { CONFIRM_IN } from "../../../src/copy";
import type { AnswerStatus, PlayerGameRow } from "./api";
import { dayInWords } from "./next/words";
import {
  ANSWER_WORDS,
  answerWaits,
  dateShort,
  type useAnswerer,
} from "./shared";

const VALUES = ["in", "maybe", "out"] as const;
/** After a moved time the two that matter; Maybe stays under them, as wide as both. */
const AGAIN = ["in", "out"] as const;
const isAnswer = (value: string | null): value is AnswerStatus =>
  VALUES.some((one) => one === value);

/** What an answer brings can stand above it (a place on the waitlist). Where the page scrolls,
 * the answer stays under the finger that pressed it, until the person moves on. */
function useStaysPut() {
  const place = useRef<HTMLDivElement>(null);
  const top = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (top.current === null || !place.current) return;
    const by = place.current.getBoundingClientRect().top - top.current;
    if (by) window.scrollBy({ top: by, behavior: "instant" });
  });
  useEffect(() => {
    const moveOn = () => {
      top.current = null;
    };
    const signs = ["pointerdown", "wheel", "keydown"] as const;
    for (const sign of signs)
      window.addEventListener(sign, moveOn, { capture: true, passive: true });
    return () => {
      for (const sign of signs)
        window.removeEventListener(sign, moveOn, { capture: true });
    };
  }, []);
  const hold = () => {
    top.current = place.current?.getBoundingClientRect().top ?? null;
  };
  return { place, hold };
}

/** In, Maybe or Out; after a moved time, confirm or out. Leaving a published lineup is asked about first, also without a signal. */
export function GameAnswer({
  row,
  now,
  answerer,
  full = false,
}: {
  row: PlayerGameRow;
  now: number;
  answerer: ReturnType<typeof useAnswerer>;
  /** Every seat is taken, so In is a place on the waitlist. */
  full?: boolean;
}) {
  const { value, busy, pending, answer, stillIn, dialog } = answerer;
  const [leaving, setLeaving] = useState<AnswerStatus | null>(null);
  const again = answerer.row.reconfirm;
  const held = answerer.row.mine?.status;
  const stays = useStaysPut();
  const day = dayInWords(row.startsAt, now, row.timeZone);
  const say = (status: AnswerStatus) => {
    stays.hold();
    if (again && status === held && status !== "out") return void stillIn();
    if (status !== "in" && held === "in" && row.spot) return setLeaving(status);
    void answer(status);
  };
  return (
    <div
      ref={stays.place}
      data-tour={
        again ? "player-reconfirm" : full ? "player-full" : "player-answer"
      }
      data-tour-control="button"
      className="stride-next__answer"
      data-waiting={answerWaits(answerer.row)}
    >
      <Choice
        answer
        label={`Your answer for ${day}`}
        options={(again ? AGAIN : VALUES).map((status) => ({
          value: status,
          label:
            again && status === "in"
              ? held === "maybe"
                ? "I’m in"
                : CONFIRM_IN
              : ANSWER_WORDS[status],
        }))}
        value={again ? null : value}
        pending={isAnswer(busy) ? busy : pending ? value : null}
        onChange={say}
      />
      {again && (
        <Button
          wide
          disabled={busy === "maybe" || (pending && value === "maybe")}
          onClick={() => say("maybe")}
        >
          {held === "maybe" ? "Still maybe" : ANSWER_WORDS.maybe}
        </Button>
      )}
      {leaving && (
        <ConfirmDialog
          title={`${ANSWER_WORDS[leaving]} ${dateShort(row.startsAt, row.timeZone)}?`}
          confirm={leaving === "out" ? "I’m out" : ANSWER_WORDS[leaving]}
          cancel="Stay in"
          onClose={() => setLeaving(null)}
          onConfirm={() => {
            setLeaving(null);
            void answer(leaving, true);
          }}
        >
          <p>Your spot opens up: {row.spot}.</p>
        </ConfirmDialog>
      )}
      {dialog}
    </div>
  );
}
