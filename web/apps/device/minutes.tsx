import { Minus, Plus } from "lucide-react";
import { useState } from "react";
import { InputGroup } from "../../../packages/ui/src";
import { Button } from "../../ui";

/** The shortcuts move five minutes. Native one-minute validation keeps a
 * typed 17 or an estimate of 33 valid. */
export function MinuteField({
  label,
  name,
  value,
  min = 0,
  max,
  onValue,
}: {
  label: string;
  name: string;
  value: number;
  min?: number;
  max: number;
  onValue?: (amount: number | undefined) => void;
}) {
  const [raw, update] = useState(String(value));
  const number = Number(raw);
  const valid =
    !!raw && Number.isInteger(number) && number >= min && number <= max;
  const set = (text: string) => {
    update(text);
    const n = Number(text);
    onValue?.(
      text && Number.isInteger(n) && n >= min && n <= max ? n : undefined,
    );
  };
  const step = (delta: number) => {
    const n = valid ? number : value;
    const next = Math.min(max, Math.max(min, n + delta));
    const amount = Math.abs(next - n);
    const less = delta < 0;
    return (
      <Button
        aria-label={`${less ? "Decrease" : "Increase"} ${label} by ${amount || 5} min`}
        disabled={valid && (less ? number <= min : number >= max)}
        onClick={() => set(String(next))}
      >
        {less ? <Minus aria-hidden /> : <Plus aria-hidden />}
      </Button>
    );
  };
  return (
    <InputGroup
      label={label}
      className="trip-minutes"
      start={step(-5)}
      end={step(5)}
    >
      <input
        name={name}
        type="number"
        min={min}
        max={max}
        step={1}
        inputMode="numeric"
        required
        aria-valuetext={raw ? `${raw} min` : undefined}
        value={raw}
        onChange={(e) => set(e.currentTarget.value)}
      />
    </InputGroup>
  );
}
