import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { type Paint, paintProps } from "../../../packages/ui/src/paint";
import { Slab } from "../../../packages/ui/src/slab";
import { useFrame } from "../../shell/frame";
import { Styles } from "../../shell/styles";
import styles from "./season-switch.css?url";

/** Which views there are, which stands and what a press does. */
export type SeasonTabsProps<V extends string> = {
  label: string;
  options: { value: V; label: string }[];
  value: V;
  onChange: (next: V) => void;
};

/** The views of a season, and the line under them: the same size in the same place. */
export function SeasonSwitch<V extends string>({
  label,
  options,
  value,
  onChange,
  paint,
  line,
  action,
}: SeasonTabsProps<V> & {
  /** What the views lie on. None while the page waits. */
  paint?: Paint;
  /** Which season, at the start of the line. */
  line?: ReactNode;
  /** What this view can change, at the end of the line. */
  action?: ReactNode;
}) {
  const { views } = useFrame();
  const slab = (
    <Slab
      views
      label={label}
      options={options}
      value={value}
      onChange={onChange}
    />
  );
  return (
    <div className="parts-season-switch" data-quiet={!paint || undefined}>
      <Styles href={styles} />
      {views ? (
        <>
          <div className="parts-season-switch__place" />
          {createPortal(
            <div
              className="parts-season-switch parts-season-switch--across"
              data-quiet={!paint || undefined}
              {...(paint && paintProps(paint))}
            >
              {slab}
            </div>,
            views,
          )}
        </>
      ) : (
        slab
      )}
      <div className="parts-season-switch__row">
        {line}
        {action && <div className="parts-season-switch__action">{action}</div>}
      </div>
    </div>
  );
}
