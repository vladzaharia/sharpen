import { type ComponentProps, useLayoutEffect, useState } from "react";
import { Button } from "./buttons.js";
import {
  type ColorOption,
  ColorSwatch,
  ColorSwatches,
} from "./color-swatch.js";
import { contrast, isColor, palette } from "./palette.js";
import { FloatingPanel } from "./panel.js";

export function ThemePicker({
  label = "Theme",
  appColor,
  teamColor,
  options = [],
  value,
  onValueChange,
  ...trigger
}: Omit<
  ComponentProps<typeof Button>,
  "value" | "children" | "onClick" | "type"
> & {
  label?: string;
  appColor: string;
  teamColor?: string | null;
  options?: readonly ColorOption[];
  value: string;
  onValueChange: (choice: string, tokens: ReturnType<typeof palette>) => void;
}) {
  const [edit, setEdit] = useState<{ base: string; draft: string }>();
  const open = !!edit && edit.base === value && !trigger.disabled;
  useLayoutEffect(() => {
    if (edit && !open) setEdit(undefined);
  }, [edit, open]);
  const choices = [
    { value: "app", label: "App color", color: appColor },
    {
      value: "team",
      label: "Team color",
      color: isColor(teamColor) ? teamColor : appColor,
    },
    ...options,
  ];
  const current = choices.find((option) => option.value === value);
  const draft = choices.find(
    (option) => option.value === edit?.draft && !option.disabled,
  );
  const tokens = palette(draft?.color ?? appColor);
  const ink = tokens["--primary-ink"] === "#fff" ? "#ffffff" : "#000000";
  const ratio = contrast(tokens["--primary"], ink);
  return (
    <FloatingPanel
      title={label}
      open={open}
      onOpenChange={(open) =>
        setEdit(open ? { base: value, draft: value } : undefined)
      }
      align="start"
      side="bottom"
      trigger={
        <Button {...trigger}>
          <ColorSwatch value={current?.color ?? appColor} aria-hidden />
          {label}
        </Button>
      }
    >
      <div className="ui-theme-picker stack" style={tokens}>
        <ColorSwatches
          layout="list"
          label="Accent"
          hideLabel
          options={choices}
          value={draft?.value ?? ""}
          onValueChange={(next) => setEdit({ base: value, draft: next })}
        />
        <output>Text contrast {ratio.toFixed(1)}:1</output>
        <div className="actions">
          <Button onClick={() => setEdit(undefined)}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!draft}
            onClick={() => {
              if (!draft) return;
              setEdit(undefined);
              onValueChange(draft.value, tokens);
            }}
          >
            Apply theme
          </Button>
        </div>
      </div>
    </FloatingPanel>
  );
}
