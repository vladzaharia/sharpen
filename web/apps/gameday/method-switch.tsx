import {
  LINEUP_METHOD_SWITCH_LABEL,
  LINEUP_METHODS,
  lineupMethodLine,
} from "../../../src/copy";

type Method = (typeof LINEUP_METHODS)[number]["value"];

const bar = (points: string, fill: string) => (
  <polygon
    points={points}
    fill={fill}
    stroke={fill}
    strokeWidth="0.5"
    strokeLinejoin="round"
  />
);

/** The brand's drawings of the two methods; the one place the app draws its own marks. */
function HoneMark() {
  return (
    <svg
      className="method-switch-mark"
      width="20"
      height="20"
      viewBox="0 0 15 15"
      aria-hidden="true"
      focusable="false"
    >
      {bar("6.1,2.25 14.4,2.25 11.9,4.75 3.6,4.75", "var(--ice)")}
      {bar("4.6,6.25 12.9,6.25 10.4,8.75 2.1,8.75", "var(--ice)")}
      {bar("3.1,10.25 11.4,10.25 8.9,12.75 0.6,12.75", "var(--brand)")}
    </svg>
  );
}

function TraditionalMark() {
  return (
    <svg
      className="method-switch-mark"
      width="18"
      height="18"
      viewBox="0 0 15 15"
      aria-hidden="true"
      focusable="false"
    >
      {bar("0.25,2.25 14.75,2.25 14.75,4.75 0.25,4.75", "currentColor")}
      {bar("0.25,6.25 10.75,6.25 10.75,8.75 0.25,8.75", "currentColor")}
      {bar("0.25,10.25 6.75,10.25 6.75,12.75 0.25,12.75", "currentColor")}
    </svg>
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
        aria-checked={hone}
        aria-disabled={held || undefined}
        aria-label={LINEUP_METHOD_SWITCH_LABEL}
        aria-describedby="method-switch-line"
        className="method-switch-control"
        data-side={hone ? "hone" : "traditional"}
        onClick={() => {
          if (!held) onChange(hone ? "traditional" : "smart");
        }}
      >
        <span className="method-switch-thumb" aria-hidden="true" />
        <span className="method-switch-side" data-on={hone ? "" : undefined}>
          <HoneMark />
          {LINEUP_METHODS[0].label}
        </span>
        <span className="method-switch-side" data-on={hone ? undefined : ""}>
          <TraditionalMark />
          {LINEUP_METHODS[1].label}
        </span>
      </button>
      <p id="method-switch-line" className="method-switch-line">
        {reason ?? lineupMethodLine(method, leagueLinked)}
      </p>
    </div>
  );
}
