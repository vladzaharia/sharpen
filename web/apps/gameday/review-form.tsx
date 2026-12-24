import { Temporal } from "@js-temporal/polyfill";
import { useState } from "react";
import { Chips } from "../../../packages/ui/src/chips";
import { Slab } from "../../../packages/ui/src/slab";
import {
  DISC_ADD,
  DISC_DISMISS,
  DISC_GAMES,
  DISC_LENGTH,
  DISC_REASON,
  DISC_REASONS,
  DISC_TODAY,
  DISC_UNTIL_LEAGUE_UP,
  DISC_YESTERDAY,
  discLikelyGames,
} from "../../../src/copy";
import { dateLabel } from "../../../src/core/game-clock";
import { DEFAULT_TIMEZONE } from "../../../src/zones";
import { Task } from "../../shell/side";
import { Styles } from "../../shell/styles";
import { Button, Field, Form, SelectField } from "../../ui";
import type { AlertOp, Need, Snapshot } from "./alerts-model";
import { firstName } from "./day/words";
import { Jersey } from "./parts";
import styles from "./review-form.css?url";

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
        variant="secondary"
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
  at === 0
    ? DISC_TODAY
    : at === 1
      ? DISC_YESTERDAY
      : dateLabel(date, Temporal.Now.plainDateISO(DEFAULT_TIMEZONE));

type Length = "games" | "open";
const LENGTHS = [
  { value: "games", label: DISC_GAMES },
  { value: "open", label: DISC_UNTIL_LEAGUE_UP },
] satisfies { value: Length; label: string }[];
const REASONS = DISC_REASONS.map(([value, label]) => ({ value, label }));

export function ReviewSheet({
  game,
  need,
  decision,
  onSend,
  onClose,
}: {
  game: Snapshot;
  need: Need;
  decision: "apply" | "keep";
  onSend: (need: Need, payload: AlertOp) => void;
  onClose: () => void;
}) {
  const { review } = need;
  const dates = game.reviewDates ?? [];
  const [length, setLength] = useState<Length>("games");
  const [games, setGames] = useState(
    review?.minimum ? String(review.minimum) : "",
  );
  const [date, setDate] = useState(dates[0] ?? "");
  const [reason, setReason] = useState("");
  if (!review) return null;
  const add = decision === "apply";
  const about = game.reviews?.find(({ id }) => id === review.id);
  const name = firstName(about?.name ?? "");
  const number = game.people?.find(({ id }) => id === about?.personId)?.number;
  const likely =
    review.minimum && discLikelyGames(review.minimum, review.openEnded);
  const base = {
    action: "susp-review" as const,
    gameId: game.id,
    reviewId: review.id,
    decision,
  };
  return (
    <Task
      title={add ? DISC_ADD : DISC_DISMISS}
      paint={add ? "trouble" : "steel"}
      fact={[name, number].filter(Boolean).join(" ")}
      onClose={onClose}
      footer={
        <Button
          type="submit"
          form="review-form"
          variant="primary"
          className="rally-review-form__main"
          disabled={!add && !reason}
        >
          {add ? DISC_ADD : DISC_DISMISS}
        </Button>
      }
    >
      <Styles href={styles} />
      <div className="rally-review-form__who">
        <Jersey number={number} size={32} />
        <span>
          <strong>{about?.name}</strong>
          {likely && (
            <small>
              {likely.replace(/^./, (first) => first.toUpperCase())}
            </small>
          )}
        </span>
      </div>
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
            <div className="rally-review-form__field">
              <b aria-hidden>{DISC_LENGTH}</b>
              <Slab
                label={DISC_LENGTH}
                options={LENGTHS}
                value={length}
                onChange={setLength}
              />
            </div>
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
              label="From"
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
          <div className="rally-review-form__field">
            <b aria-hidden>{DISC_REASON}</b>
            <Chips
              single
              label={DISC_REASON}
              options={REASONS}
              value={REASONS.flatMap(({ value }) =>
                value === reason ? [value] : [],
              )}
              onChange={([next]) => setReason(next ?? "")}
            />
          </div>
        )}
      </Form>
    </Task>
  );
}
