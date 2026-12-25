import { Smartphone, Sun, Volume2 } from "lucide-react";
import { useState } from "react";
import { Switch } from "../../../packages/ui/src";
import { Styles } from "../../shell/styles";
import { feels } from "../device/bridge";
import css from "./runner-options.css?url";

export const SOUND_AND_VIBRATION = "Sound and vibration";

const KEY = "sharpen:hone:session-options";
const usual = { whistle: false, vibrate: true, awake: true };
export type SessionOptions = typeof usual;

/** What this device does while a session runs. It stays on the device. */
export function readOptions(): SessionOptions {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    const one = (name: keyof SessionOptions) =>
      typeof kept?.[name] === "boolean" ? kept[name] : usual[name];
    return {
      whistle: one("whistle"),
      vibrate: one("vibrate"),
      awake: one("awake"),
    };
  } catch {
    return usual;
  }
}

export function useSessionOptions() {
  const [options, set] = useState(readOptions);
  return [
    options,
    (part: Partial<SessionOptions>) => {
      const next = { ...options, ...part };
      set(next);
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // A private window keeps it until the page closes.
      }
    },
  ] as const;
}

/** A computer's browser has the call and nothing that moves. */
const shakes = () =>
  typeof navigator !== "undefined" &&
  "vibrate" in navigator &&
  matchMedia("(pointer: coarse)").matches;

export const canVibrate = () => feels() || shakes();

const rows = [
  { name: "whistle", label: "Whistle at the end", Sign: Volume2 },
  { name: "vibrate", label: "Vibrate", Sign: Smartphone },
  { name: "awake", label: "Keep the screen on", Sign: Sun },
] as const;

export function OptionRows({
  options,
  change,
}: {
  options: SessionOptions;
  change: (part: Partial<SessionOptions>) => void;
}) {
  return (
    <div className="hone-options">
      <Styles href={css} />
      {rows.map(
        ({ name, label, Sign }) =>
          (name !== "vibrate" || canVibrate()) && (
            <Switch
              key={name}
              label={
                <>
                  <Sign size={24} aria-hidden />
                  {label}
                </>
              }
              checked={options[name]}
              onCheckedChange={(on) => change({ [name]: on })}
            />
          ),
      )}
    </div>
  );
}

/** The same rows where no session runs yet. */
export function KeptOptions() {
  const [options, change] = useSessionOptions();
  return <OptionRows options={options} change={change} />;
}
