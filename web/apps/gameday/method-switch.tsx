import { AlignLeft } from "lucide-react";
import {
  LINEUP_METHOD_HELD_SAVING,
  LINEUP_METHOD_SWITCH_LABEL,
  LINEUP_METHODS,
  lineupMethodLine,
} from "../../../src/copy";

type Method = (typeof LINEUP_METHODS)[number]["value"];

function HoneMark() {
  return (
    <img
      className="method-switch-mark"
      src="/app-icons/gameday/hone-mono.svg"
      width="20"
      height="20"
      alt=""
      aria-hidden="true"
    />
  );
}

/**
 * The lineup method as one sliding switch: Hone on, Traditional off.
 * `reason` is the sentence shown when the switch is held; a held switch stays focusable and does nothing.
 */
export function MethodSwitch({
  method,
  onChange,
  reason,
  queued,
  leagueLinked,
}: {
  method: Method;
  onChange: (method: Method) => void;
  reason: string | null;
  queued: boolean;
  leagueLinked: boolean;
}) {
  const hone = method === "smart";
  const held = reason !== null;
  return (
    <div className="method-switch" data-queued={queued ? "" : undefined}>
      <button
        type="button"
        role="switch"
        data-tour={hone ? "gd-line-method" : "gd-line-traditional"}
        data-tour-control=".method-switch-side[data-on] > span"
        aria-checked={hone}
        aria-disabled={held || undefined}
        aria-label={LINEUP_METHOD_SWITCH_LABEL}
        aria-description={
          held ? undefined : lineupMethodLine(method, leagueLinked)
        }
        aria-describedby={held ? "method-switch-line" : undefined}
        className="method-switch-control"
        data-side={hone ? "hone" : "traditional"}
        onClick={() => {
          if (!held) onChange(hone ? "traditional" : "smart");
        }}
      >
        <span className="method-switch-thumb" aria-hidden="true" />
        <span className="method-switch-side" data-on={hone ? "" : undefined}>
          <HoneMark />
          <span>{LINEUP_METHODS[0].label}</span>
        </span>
        <span className="method-switch-side" data-on={hone ? undefined : ""}>
          <AlignLeft size={18} className="method-switch-mark" aria-hidden />
          <span>{LINEUP_METHODS[1].label}</span>
        </span>
      </button>
      {/* Keep the filters in place even when the saving reason wraps. */}
      <p
        id="method-switch-line"
        className="method-switch-line"
        aria-hidden={!held}
      >
        {reason ?? LINEUP_METHOD_HELD_SAVING}
      </p>
    </div>
  );
}
