import { hollowLabel } from "../../src/hollows";
import { Styles } from "../shell/styles";
import { isFire, rim } from "./blade";
import css from "./ring.css?url";

/** Where the grit sits on the rim, 273 round, in patches of unlike length. */
const PATCHES = [37, 22, 31, 18, 42, 26, 34, 20, 43];
const flakes = (left: number) => {
  const share = Math.max(0, left);
  return PATCHES.map(
    (patch) =>
      `${(patch * share).toFixed(1)} ${(patch * (1 - share)).toFixed(1)}`,
  ).join(" ");
};

/** A hollow as its ring: the hollow's color round a dark face, a white one for FIRE. `figures`
 * writes the hollow on it, for where nothing beside it does. `left` is the share of its life
 * that is left: the grit goes in flakes, and the bare rim shows. */
export function Ring({
  id,
  figures,
  left = 1,
  small,
}: {
  id: string;
  figures?: boolean;
  left?: number;
  /** In a line of words. */
  small?: boolean;
}) {
  const label = hollowLabel(id);
  const fire = isFire(label);
  const ink = fire ? "#15191b" : "#fff";
  const worn = left < 1;
  const size = label.split(/["\s]/)[0] as string;
  return (
    <>
      <Styles href={css} />
      <svg
        className="hollows-ring"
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
          opacity={worn ? 0.34 : undefined}
        />
        {worn && (
          <circle
            cx="50"
            cy="50"
            r="43.5"
            fill="none"
            stroke={rim(size)}
            strokeWidth="8"
            strokeDasharray={flakes(left)}
          />
        )}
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
