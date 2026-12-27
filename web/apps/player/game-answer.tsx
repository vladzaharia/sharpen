import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { Choice, ConfirmDialog } from "../../../packages/ui/src";
import type { AnswerStatus, PlayerGameRow } from "./api";
import {
  ANSWER_WORDS,
  answerWaits,
  dayInWords,
  type useAnswerer,
} from "./shared";

const VALUES = ["in", "maybe", "out"] as const;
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

/** What giving up a spot frees: "Your spot on Line 1 opens up." */
const spotOpens = (spot: string | null) => {
  const line = spot?.match(/(?:Line|Pair) \d+/)?.[0];
  return `Your spot${line ? ` on ${line}` : ""} opens up.`;
};

/** In, Maybe or Out; after a moved time none is chosen until one is said again. Leaving a published lineup is asked about first, also without a signal. */
export function GameAnswer({
  row,
  now,
  answerer,
  full = false,
  label,
}: {
  row: PlayerGameRow;
  now: number;
  answerer: ReturnType<typeof useAnswerer>;
  /** Every seat is taken, so In is a place on the waitlist. */
  full?: boolean;
  /** Names the game where several are answered on one page. */
  label?: string;
}) {
  const { value, busy, answering, answer, stillIn, dialog } = answerer;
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
      // At a full position the light is on "In": it joins the waitlist.
      data-tour-control={full && !again ? "button" : undefined}
      className="stride-next__answer"
      data-waiting={answerWaits(answerer.row)}
    >
      <Choice
        answer
        label={label ?? `Your answer for ${day}`}
        options={VALUES.map((status) => ({
          value: status,
          label:
            again && status === "in" && held === "in"
              ? "Still in"
              : ANSWER_WORDS[status],
        }))}
        value={again ? null : value}
        pending={isAnswer(busy) ? busy : answering ? value : null}
        onChange={say}
      />
      {leaving && (
        <ConfirmDialog
          title={`${ANSWER_WORDS[leaving]} ${day}?`}
          confirm={leaving === "out" ? "I’m out" : ANSWER_WORDS[leaving]}
          cancel="Keep spot"
          onClose={() => setLeaving(null)}
          onConfirm={() => {
            setLeaving(null);
            void answer(leaving, true);
          }}
        >
          <p>{spotOpens(row.spot)}</p>
        </ConfirmDialog>
      )}
      {dialog}
    </div>
  );
}
