import { CopyButton, Inline, palette, ThemePicker } from "@sharpen/ui";
import { useState } from "react";

const appColor = "#14d6ff";
const options = [
  { value: "lime", label: "Lime", color: "#c9fa3d" },
  { value: "teal", label: "Teal", color: "#12e8ca" },
];

export default function ClubTheme() {
  const [choice, setChoice] = useState("app");
  const [tokens, setTokens] = useState(() => palette(appColor));
  const css = Object.entries(tokens)
    .map(([key, value]) => `${key}: ${value};`)
    .join("\n");
  return (
    <Inline style={tokens}>
      <ThemePicker
        appColor={appColor}
        teamColor="#123664"
        options={options}
        value={choice}
        onValueChange={(next, colors) => {
          setChoice(next);
          setTokens(colors);
        }}
      />
      <output>{tokens["--primary"]}</output>
      <CopyButton variant="primary" text={css}>
        Copy tokens
      </CopyButton>
    </Inline>
  );
}
