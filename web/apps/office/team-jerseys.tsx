import { useState } from "react";
import { InputGroup, Segmented, Sweater } from "../../../packages/ui/src";
import { interfaceMark } from "../../../src/core/app-icons";
import { APP_NAMES, type AppId } from "../../../src/core/app-names";
import {
  JERSEY_SIDES,
  type JerseySettings,
  SIGN_IN_JERSEYS,
} from "../../../src/core/jerseys";
import {
  contrastingInk,
  isColor,
  productPalette,
} from "../../../src/core/theme";
import { Button, Fieldset } from "../../ui";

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
    <section
      className="office-team-form__jerseys"
      aria-labelledby="jerseys-title"
    >
      <h3 id="jerseys-title">Jersey colors</h3>
      <div className="office-team-form__jerseys-pairs">
        {JERSEY_SIDES.map((side) => {
          const name = side === "home" ? "Home" : "Away";
          const kit = jerseyColors[side];
          return (
            <Fieldset key={side} label={name} disabled={disabled}>
              <Sweater colors={kit} />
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
      <div className="office-team-form__jerseys-themes">
        {(["team-dark", "team-light"] as const).map((mode) => {
          const colors = productPalette("dashboard", mode, value);
          return (
            <div
              key={mode}
              style={{
                backgroundColor: colors["--ground"],
                color: colors["--snow"],
              }}
            >
              <b>{mode === "team-dark" ? "Dark" : "Light"}</b>
              {(Object.keys(APP_NAMES) as AppId[]).map((app) => (
                <img
                  key={app}
                  src={interfaceMark(app, mode, value)}
                  alt={APP_NAMES[app]}
                  width="24"
                  height="24"
                />
              ))}
            </div>
          );
        })}
      </div>
      <Button variant="quiet" disabled={disabled} onClick={() => change()}>
        Remove jersey colors
      </Button>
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
        <p>Anyone with a server sign-in link can see these colors.</p>
      )}
    </section>
  );
}
