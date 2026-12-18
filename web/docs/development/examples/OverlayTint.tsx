import {
  ColorArea,
  type ColorChannel,
  ColorInput,
  ColorSlider,
  type ColorValue,
  ColorWheel,
  Grid,
  parseColor,
  Segmented,
  Stack,
} from "@sharpen/ui";
import { useState } from "react";

const channels: ColorChannel[] = ["saturation", "brightness"];
const options = [
  { value: "area", label: "Area" },
  { value: "sliders", label: "Sliders" },
];

export default function OverlayTint() {
  const [color, setColor] = useState<ColorValue>(() => parseColor("#ff941ab3"));
  const [mode, setMode] = useState("area");
  const control = { value: color, onValueChange: setColor };
  return (
    <Stack>
      <Grid columns={2} min="16rem" align="center">
        <ColorWheel {...control} />
        <Stack>
          <Segmented
            label="Channel controls"
            hideLabel
            options={options}
            value={mode}
            onValueChange={setMode}
          />
          {mode === "area" ? (
            <ColorArea {...control} hideLabel />
          ) : (
            channels.map((channel) => (
              <ColorSlider key={channel} channel={channel} {...control} />
            ))
          )}
        </Stack>
      </Grid>
      <Grid columns={2} min="16rem" align="start">
        <ColorSlider channel="alpha" {...control} />
        <ColorInput label="Hex with alpha" alpha {...control} />
      </Grid>
    </Stack>
  );
}
