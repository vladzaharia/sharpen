import { type Question, Questionnaire } from "@sharpen/ui";
import { useState } from "react";

const questions: Question[] = [
  {
    id: "ride",
    kind: "single",
    label: "Ride",
    prompt: "How will you get there?",
    required: true,
    options: [
      { value: "Driving", label: "Driving" },
      { value: "Need a lift", label: "Need a lift" },
    ],
  },
  {
    id: "gear",
    kind: "multiple",
    label: "Gear",
    prompt: "What are you bringing?",
    options: [
      { value: "Sticks", label: "Sticks" },
      { value: "Bag", label: "Bag" },
    ],
  },
  {
    id: "stop",
    kind: "text",
    label: "Pickup",
    prompt: "Meeting point",
    maxLength: 64,
  },
];

export default function TravelQuestions() {
  const [answers, save] = useState("");
  return (
    <div className="stack">
      <Questionnaire
        label="Team travel"
        questions={questions}
        finish="Save trip"
        onComplete={(data) =>
          save(
            [data.get("ride"), ...data.getAll("gear"), data.get("stop")]
              .filter(Boolean)
              .join(" · "),
          )
        }
      />
      <output>{answers}</output>
    </div>
  );
}
