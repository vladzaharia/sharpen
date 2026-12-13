import type { ReactNode } from "react";
import { Button } from "./buttons.js";
import { CheckboxGroup, type ChoiceOption, RadioGroup } from "./choices.js";
import { Empty, InFlight, Notice } from "./feedback.js";
import { TextArea } from "./input-fields.js";
import { Wizard } from "./wizard.js";

export function ApprovalCard({
  requestId,
  title,
  children,
  state,
  approveLabel = "Approve",
  declineLabel = "Decline",
  onDecision,
  error,
}: {
  requestId: string;
  title: string;
  children: ReactNode;
  state: "open" | "pending" | "approved" | "declined";
  approveLabel?: string;
  declineLabel?: string;
  onDecision: (id: string, approve: boolean) => void;
  error?: string | null;
}) {
  const open = state === "open";
  function decide(approve: boolean) {
    if (open) onDecision(requestId, approve);
  }
  return (
    <section className="ui-chat-approval" aria-label={title}>
      <h3>{title}</h3>
      <div>{children}</div>
      <div className="actions">
        <Button aria-disabled={!open} onClick={() => decide(false)}>
          {declineLabel}
        </Button>
        <Button
          aria-disabled={!open}
          onClick={() => decide(true)}
          variant="primary"
        >
          {approveLabel}
        </Button>
      </div>
      {state === "pending" ? (
        <InFlight>Saving…</InFlight>
      ) : open ? (
        error && <Notice tone="error">{error}</Notice>
      ) : (
        <Notice tone={state === "approved" ? "success" : "neutral"}>
          {state === "approved" ? "Approved." : "Declined."}
        </Notice>
      )}
    </section>
  );
}

export type Question = {
  id: string;
  label: string;
  prompt: string;
  required?: boolean;
} & (
  | { kind: "single" | "multiple"; options: readonly ChoiceOption[] }
  | { kind: "text"; maxLength?: number }
);

function prompt(question: Question, disabled: boolean) {
  const props = {
    name: question.id,
    label: question.prompt,
    required: question.required,
    disabled,
  };
  if (question.kind === "text")
    return (
      <TextArea
        {...props}
        grow
        rows={2}
        maxLength={question.maxLength}
        onChange={(event) => {
          const field = event.currentTarget;
          field.setCustomValidity(
            field.required && !field.value.trim() ? "Enter an answer." : "",
          );
        }}
      />
    );
  if (!question.options.length) return <Empty>No choices.</Empty>;
  return question.kind === "multiple" ? (
    <CheckboxGroup {...props} options={question.options} />
  ) : (
    <RadioGroup {...props} options={question.options} />
  );
}

export function Questionnaire({
  label,
  questions,
  finish = "Submit answers",
  onComplete,
  busy = false,
}: {
  label: string;
  questions: readonly Question[];
  finish?: string;
  onComplete: (answers: FormData) => void;
  busy?: boolean;
}) {
  if (!questions.length) return <Empty>No questions.</Empty>;
  return (
    <Wizard
      label={label}
      busy={busy}
      finish={finish}
      onComplete={onComplete}
      steps={questions.map((question) => ({
        id: question.id,
        label: question.label,
        disabled:
          question.kind !== "text" &&
          question.required &&
          !question.options.some((item) => !item.disabled),
        children: prompt(question, busy),
      }))}
    />
  );
}
