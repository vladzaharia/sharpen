import {
  ColorSwatch,
  CopyButton,
  formatColor,
  parseColor,
  RadioGroup,
} from "@sharpen/ui";
import { useState } from "react";

const trim = [
  { value: "ice", label: "Ice", color: "#f3f7f8" },
  { value: "ocean", label: "Ocean", color: "#169b88" },
  { value: "sand", label: "Sand", color: "#ffbc64" },
  { value: "ink", label: "Ink", color: "#101214" },
];

export default function TrimColors() {
  const [choice, setChoice] = useState("ocean");
  const current = trim.find((item) => item.value === choice);
  return (
    <div className="stack">
      <RadioGroup
        label="Sleeve trim"
        options={trim}
        value={choice}
        onValueChange={setChoice}
      />
      {current && (
        <div className="actions">
          <ColorSwatch value={current.color} label={current.label} />
          <output>{formatColor(parseColor(current.color))}</output>
          <CopyButton text={current.color}>Copy hex</CopyButton>
        </div>
      )}
    </div>
  );
}
