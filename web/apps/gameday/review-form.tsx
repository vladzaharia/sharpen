import { useState } from "react";
import {
  CHOOSE_REASON,
  DISC_ADD,
  DISC_DATE,
  DISC_DISMISS,
  DISC_GAMES,
  DISC_LENGTH,
  DISC_REASON,
  DISC_REASONS,
  DISC_TODAY,
  DISC_UNTIL_LEAGUE_UP,
  DISC_YESTERDAY,
  dateLabel,
} from "../../../src/copy";
import { Button, Field, Form, SelectField, Sheet } from "../../ui";
import type { AlertOp, Need } from "./alerts-model";

/** Add suspension and Dismiss of an early warning, each with the questions the Discord form asks. */
export function ReviewButtons({
  disabled,
  onAsk,
}: {
  disabled: boolean;
  onAsk: (decision: "apply" | "keep") => void;
}) {
  return (
    <>
      <Button
        variant="primary"
        disabled={disabled}
        onClick={() => onAsk("apply")}
      >
        {DISC_ADD}
      </Button>
      <Button
        variant="secondary"
        disabled={disabled}
        onClick={() => onAsk("keep")}
      >
        {DISC_DISMISS}
      </Button>
    </>
  );
}

const dayLabel = (date: string, at: number) =>
  at === 0 ? DISC_TODAY : at === 1 ? DISC_YESTERDAY : dateLabel(date);

export function ReviewSheet({
  gameId,
  need,
  decision,
  dates,
  onSend,
  onClose,
}: {
  gameId: string;
  need: Need;
  decision: "apply" | "keep";
  dates: string[];
  onSend: (need: Need, payload: AlertOp) => void;
  onClose: () => void;
}) {
  const review = need.review;
  const [length, setLength] = useState("games");
  const [games, setGames] = useState(
    review?.minimum ? String(review.minimum) : "",
  );
  const [date, setDate] = useState(dates[0] ?? "");
  const [reason, setReason] = useState("");
  if (!review) return null;
  const add = decision === "apply";
  const base = {
    action: "susp-review" as const,
    gameId,
    reviewId: review.id,
    decision,
  };
  return (
    <Sheet
      title={add ? DISC_ADD : DISC_DISMISS}
      onClose={onClose}
      footer={
        <Button
          type="submit"
          form="review-form"
          variant={add ? "primary" : "secondary"}
        >
          {add ? DISC_ADD : DISC_DISMISS}
        </Button>
      }
    >
      <Form
        id="review-form"
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          onSend(
            need,
            add
              ? length === "open"
                ? { ...base, openEnded: true, date }
                : { ...base, games, date }
              : { ...base, target: reason, version: review.version },
          );
          onClose();
        }}
      >
        {add ? (
          <>
            <SelectField
              label={DISC_LENGTH}
              value={length}
              onValueChange={setLength}
              options={[
                { value: "games", label: DISC_GAMES },
                { value: "open", label: DISC_UNTIL_LEAGUE_UP },
              ]}
            />
            {length === "games" && (
              <Field label={DISC_GAMES}>
                <input
                  name="games"
                  type="number"
                  inputMode="numeric"
                  required
                  min={1}
                  max={99}
                  value={games}
                  onChange={(event) => setGames(event.target.value)}
                />
              </Field>
            )}
            <SelectField
              label={DISC_DATE}
              required
              value={date}
              onValueChange={setDate}
              options={dates.map((value, at) => ({
                value,
                label: dayLabel(value, at),
              }))}
            />
          </>
        ) : (
          <SelectField
            label={DISC_REASON}
            required
            value={reason}
            onValueChange={setReason}
            options={DISC_REASONS.map(([value, label]) => ({ value, label }))}
            empty={CHOOSE_REASON}
          />
        )}
      </Form>
    </Sheet>
  );
}
