import { useState } from "react";
import { Choice, ConfirmDialog } from "../../../../packages/ui/src";
import { STILL_IN } from "../../../../src/copy";
import type { AnswerStatus, PlayerGameRow } from "../api";
import { ANSWER_WORDS, type useAnswerer } from "../shared";
import { useHome } from "./context";
import { dayInWords } from "./words";

const VALUES = ["in", "maybe", "out"] as const;
const isAnswer = (value: string | null): value is AnswerStatus =>
  VALUES.some((one) => one === value);

/** In, Maybe or Out. Leaving a published lineup is asked about first, also without a signal. */
export function GameAnswer({
  row,
  answerer,
  full = false,
}: {
  row: PlayerGameRow;
  answerer: ReturnType<typeof useAnswerer>;
  /** Every seat is taken, so In is a place on the waitlist. */
  full?: boolean;
}) {
  const { now } = useHome();
  const { value, busy, pending, answer, stillIn, dialog } = answerer;
  const [leaving, setLeaving] = useState<AnswerStatus | null>(null);
  const again = answerer.row.reconfirm;
  const held = answerer.row.mine?.status;
  const day = dayInWords(row.startsAt, now, row.timeZone);
  const say = (status: AnswerStatus) => {
    if (again && status === held && status !== "out") return void stillIn();
    if (status !== "in" && held === "in" && row.spot) return setLeaving(status);
    void answer(status);
  };
  return (
    <div
      data-tour={
        again ? "player-reconfirm" : full ? "player-full" : "player-answer"
      }
      data-tour-control="button"
      className="stride-next__answer"
      data-waiting={!!answerer.row.waitlist || undefined}
    >
      <Choice
        answer
        label={`Your answer for ${day}`}
        options={VALUES.map((status) => ({
          value: status,
          label:
            again && status === held && status !== "out"
              ? status === "in"
                ? STILL_IN
                : "Still maybe"
              : ANSWER_WORDS[status],
        }))}
        value={again ? null : value}
        pending={isAnswer(busy) ? busy : pending ? value : null}
        onChange={say}
      />
      {leaving && (
        <ConfirmDialog
          title={`${ANSWER_WORDS[leaving]} ${day}?`}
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
