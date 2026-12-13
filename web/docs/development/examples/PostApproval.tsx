import { ApprovalCard, RadioGroup } from "@sharpen/ui";
import { useState } from "react";

type Answers = Record<string, "approved" | "declined">;

export default function PostApproval() {
  const [day, choose] = useState("Tuesday");
  const [answers, save] = useState<Answers>({});
  return (
    <div className="stack">
      <RadioGroup
        label="Practice"
        value={day}
        onValueChange={choose}
        options={["Tuesday", "Friday"].map((label) => ({
          label,
          value: label,
        }))}
      />
      <ApprovalCard
        title={`Move ${day} practice?`}
        requestId={day}
        state={answers[day] ?? "open"}
        approveLabel="Approve move"
        declineLabel="Keep time"
        onDecision={(id, yes) =>
          save({ ...answers, [id]: yes ? "approved" : "declined" })
        }
      >
        Change the draft from 7 pm to 8 pm.
      </ApprovalCard>
    </div>
  );
}
