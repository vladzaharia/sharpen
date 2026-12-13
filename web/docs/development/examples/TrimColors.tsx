import {
  type ColorOption,
  ColorSwatch,
  ColorSwatches,
  CopyButton,
  Inline,
  Stack,
} from "@sharpen/ui";
import { useState } from "react";

const trim: ColorOption[] = [
  { value: "ice", label: "Ice", color: "#f3f7f8" },
  { value: "ocean", label: "Ocean", color: "#169b88" },
  { value: "sand", label: "Sand", color: "#ffbc64" },
  { value: "ink", label: "Ink", color: "#101214", disabled: true },
];

export default function TrimColors() {
  const [choice, setChoice] = useState("ocean");
  const current = trim.find((item) => item.value === choice);
  return (
    <Stack>
      <ColorSwatches
        label="Sleeve trim"
        options={trim}
        value={choice}
        onValueChange={setChoice}
      />
      {current && (
        <Inline>
          <ColorSwatch value={current.color} label={current.label} />
          <output>{current.color}</output>
          <CopyButton text={current.color}>Copy hex</CopyButton>
        </Inline>
      )}
    </Stack>
  );
}
