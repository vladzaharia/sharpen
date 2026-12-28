import { ChevronRight } from "lucide-react";
import { Group } from "../../../packages/ui/src";
import { STRENGTH } from "../../../src/copy";
import type {
  StrengthBlock,
  StrengthRow,
} from "../../../src/team/strength/shown";
import { Styles } from "../../shell/styles";
import css from "./strength.css?url";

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
    <Group name={STRENGTH.heading} className="hone-strength">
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
    </Group>
  );
}
