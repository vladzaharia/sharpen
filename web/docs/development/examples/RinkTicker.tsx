import { Segmented, Stack, Ticker, type TickerItem } from "@sharpen/ui";
import { useState } from "react";

const stages = [
  { value: "first", label: "After one" },
  { value: "second", label: "After two" },
];
const games = [
  {
    id: "west",
    label: "North vs Foxes",
    first: "1–0",
    second: "2–1",
    detail: "West rink",
  },
  {
    id: "east",
    label: "Owls vs Lake",
    first: "2–2",
    second: "2–2",
    detail: "East rink",
  },
  {
    id: "park",
    label: "Bears vs Jets",
    first: "0–1",
    second: "1–3",
    detail: "Park arena",
  },
  {
    id: "harbor",
    label: "Seals vs Rays",
    first: "2–0",
    second: "3–1",
    detail: "Harbor ice",
  },
];
export default function RinkTicker() {
  const [stage, setStage] = useState("first");
  const scores: TickerItem[] = games.map(
    ({ id, label, detail, first, second }) => ({
      id,
      label,
      detail,
      value: stage === "first" ? first : second,
    }),
  );
  return (
    <Stack>
      <Segmented
        label="Period"
        hideLabel
        value={stage}
        onValueChange={setStage}
        options={stages}
      />
      <Ticker label="Saturday scores" items={scores} />
    </Stack>
  );
}
