import { hollowLabel } from "../../src/hollows";
import { Styles } from "../shell/styles";
import { isFire, rim } from "./blade";
import css from "./ring.css?url";

/** A hollow as its ring: the hollow's color round a dark face, a white one for FIRE. `figures`
 * writes the hollow on it, for where nothing beside it does. */
export function Ring({
  id,
  figures,
  small,
}: {
  id: string;
  figures?: boolean;
  /** In a line of words. */
  small?: boolean;
}) {
  const label = hollowLabel(id);
  const fire = isFire(label);
  const ink = fire ? "#15191b" : "#fff";
  const size = label.split(/["\s]/)[0] as string;
  return (
    <>
      <Styles href={css} />
      <svg
        className="grind-bench__ring"
        data-small={small || undefined}
        viewBox="0 0 100 100"
        aria-hidden="true"
      >
        <circle
          cx="50"
          cy="50"
          r="31"
          fill="none"
          stroke={fire ? "#fff" : "#15191b"}
          strokeWidth="32"
        />
        <circle
          cx="50"
          cy="50"
          r="43.5"
          fill="none"
          stroke={rim(size)}
          strokeWidth="8"
        />
        <circle
          cx="50"
          cy="50"
          r="48.5"
          fill="none"
          stroke="#0b0d0e"
          strokeWidth="3"
        />
        <circle
          cx="50"
          cy="50"
          r="21"
          fill="none"
          stroke={ink}
          strokeWidth="2.4"
          strokeDasharray="26 17.98"
          opacity=".7"
        />
        {figures && (
          <text x="50" y="86" textAnchor="middle" fill={ink}>
            {size}
          </text>
        )}
      </svg>
    </>
  );
}
