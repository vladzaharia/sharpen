import { useState } from "react";
import { InputGroup, Segmented } from "../packages/ui/src";
import { interfaceMark } from "../src/core/app-icons";
import { APP_NAMES, type AppId } from "../src/core/app-names";
import {
  JERSEY_SIDES,
  type JerseySettings,
  SIGN_IN_JERSEYS,
} from "../src/core/jerseys";
import {
  contrastingInk,
  isColor,
  productPalette,
  THEMES,
} from "../src/core/theme";
import { HockeySweater } from "./entry-sweater";
import { Button, Fieldset } from "./ui";

function JerseyColor({
  side,
  label,
  color,
  disabled,
  onChange,
}: {
  side: string;
  label: string;
  color: string;
  disabled: boolean;
  onChange: (color: string) => void;
}) {
  const [input, setInput] = useState<{ text: string; source: string }>();
  const name = `${side} ${label.toLowerCase()}`;
  return (
    <InputGroup
      label={label}
      start={
        <input
          type="color"
          aria-label={`Pick ${name}`}
          value={color}
          disabled={disabled}
          onChange={(e) => {
            setInput(undefined);
            onChange(e.target.value);
          }}
        />
      }
    >
      <input
        type="text"
        aria-label={name}
        spellCheck={false}
        autoComplete="off"
        required
        disabled={disabled}
        value={input?.source === color ? input.text : color}
        pattern="#?[0-9a-fA-F]{6}"
        data-invalid="Enter a six-digit hex color."
        onChange={(e) => {
          const text = e.currentTarget.value;
          const hex = (text.startsWith("#") ? text : `#${text}`).toLowerCase();
          if (isColor(hex)) onChange(hex);
          setInput({ text, source: isColor(hex) ? hex : color });
        }}
        onBlur={(e) => {
          if (e.currentTarget.validity.valid) setInput(undefined);
        }}
      />
    </InputGroup>
  );
}

export function JerseyEditor({
  value,
  labelColor,
  disabled,
  change,
}: {
  value?: JerseySettings;
  labelColor: string;
  disabled: boolean;
  change: (value?: JerseySettings) => void;
}) {
  if (!value)
    return (
      <Button
        disabled={disabled}
        onClick={() => {
          const contrast =
            contrastingInk(labelColor) === "#fff" ? "#ffffff" : "#101214";
          change({
            jerseyColors: {
              home: { primary: labelColor, secondary: contrast },
              away: { primary: contrast, secondary: labelColor },
            },
            loginJersey: "app",
          });
        }}
      >
        Add jersey colors
      </Button>
    );
  const { jerseyColors, loginJersey } = value;
  return (
    <section className="jersey-editor stack">
      <div className="spread">
        <h3>Jersey colors</h3>
        <Button
          variant="quiet"
          disabled={disabled}
          aria-label="Remove jersey colors"
          onClick={() => change()}
        >
          Remove
        </Button>
      </div>
      <div className="jersey-pairs">
        {JERSEY_SIDES.map((side) => {
          const name = side === "home" ? "Home" : "Away";
          const kit = jerseyColors[side];
          return (
            <Fieldset key={side} label={name} disabled={disabled}>
              <HockeySweater jersey={kit} />
              {(["primary", "secondary"] as const).map((key) => (
                <JerseyColor
                  key={key}
                  side={name}
                  label={key === "primary" ? "Primary" : "Secondary"}
                  color={kit[key]}
                  disabled={disabled}
                  onChange={(color) =>
                    change({
                      ...value,
                      jerseyColors: {
                        ...jerseyColors,
                        [side]: { ...kit, [key]: color },
                      },
                    })
                  }
                />
              ))}
            </Fieldset>
          );
        })}
      </div>
      <div className="jersey-themes">
        {(["team-light", "team-dark"] as const).map((mode) => {
          const colors = productPalette("dashboard", mode, value);
          return (
            <div
              key={mode}
              style={{
                backgroundColor: colors["--ground"],
                color: colors["--snow"],
              }}
            >
              <strong>{THEMES[mode]}</strong>
              <span className="jersey-icons">
                {(Object.keys(APP_NAMES) as AppId[]).map((app) => (
                  <img
                    key={app}
                    src={interfaceMark(app, mode, value)}
                    alt={APP_NAMES[app]}
                    width="32"
                    height="32"
                  />
                ))}
              </span>
            </div>
          );
        })}
      </div>
      <Segmented
        label="Sign-in jersey"
        value={loginJersey}
        options={Object.entries(SIGN_IN_JERSEYS).map(([value, label]) => ({
          value,
          label,
        }))}
        onValueChange={(mode) => {
          if (Object.hasOwn(SIGN_IN_JERSEYS, mode))
            change({
              ...value,
              loginJersey: mode as JerseySettings["loginJersey"],
            });
        }}
        disabled={disabled}
      />
      {loginJersey !== "app" && (
        <p className="muted">
          Anyone with a server sign-in link can see these colors.
        </p>
      )}
    </section>
  );
}
