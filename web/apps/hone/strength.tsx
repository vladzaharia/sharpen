import { ChevronRight } from "lucide-react";
import type {
  StrengthBlock,
  StrengthRow,
} from "../../../src/team/strength/shown";
import { Styles } from "../../shell/styles";
import type { Visit } from "./data";
import css from "./strength.css?url";
import { coachingSetup } from "./training-choice";

/** The drill "Manage the gap". */
const CLOSE_GAP = 25;

/** The work on a row of our own. Only what exists: there is none against penalties. */
export const workOn =
  (leave: (visit: Visit) => void) =>
  ({ key, side }: StrengthRow) => {
    if (key === "goalsAgainst" && side === "high")
      return () => leave({ page: CLOSE_GAP, detail: coachingSetup(CLOSE_GAP) });
    if (key === "goalsFor" && side === "low")
      return () => leave({ page: "path", detail: "shooting" });
  };

/** What the division's scores say of a team, one line of strength and up to three figures. */
export function Strength({
  block,
  work,
}: {
  block: StrengthBlock;
  /** The way to work on a row, where there is one. */
  work?: (row: StrengthRow) => (() => void) | undefined;
}) {
  return (
    <div className="hone-strength">
      <Styles href={css} />
      {block.lead && (
        <p className="hone-strength__lead">
          <strong>{block.lead.word}</strong>
          <span>{block.lead.detail}</span>
        </p>
      )}
      {block.rows.length > 0 && (
        <ul>
          {block.rows.map((row) => {
            const go = work?.(row);
            const line = (
              <>
                <span className="hone-strength__name">{row.name}</span>
                <span className="hone-strength__figure">
                  <b>{row.value}</b>
                  <small>{row.usual}</small>
                </span>
              </>
            );
            return (
              <li key={row.key}>
                {go ? (
                  <button type="button" onClick={go}>
                    {line}
                    <ChevronRight size={18} aria-hidden />
                  </button>
                ) : (
                  <div>{line}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
