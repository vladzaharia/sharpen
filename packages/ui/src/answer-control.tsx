import { Check } from "lucide-react";
import { Slab } from "./slab.js";

export type AnswerOption = { value: string; label: string };

/** `Choice` with `answer` replaces it. Here an arrow key changes the reply. */
export function AnswerControl({
  options,
  ...props
}: {
  label: string;
  options: readonly [AnswerOption, AnswerOption, AnswerOption?];
  value: string | null;
  pending?: string | null;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <Slab
      {...props}
      answer
      className="answer-control"
      options={options.flatMap((option) =>
        option ? [{ ...option, sign: <Check /> }] : [],
      )}
    />
  );
}
