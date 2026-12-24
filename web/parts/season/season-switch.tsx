import type { ReactNode } from "react";
import { Slab } from "../../../packages/ui/src/slab";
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
  line,
  action,
}: SeasonTabsProps<V> & {
  /** Which season, at the start of the line. */
  line?: ReactNode;
  /** What this view can change, at the end of the line. */
  action?: ReactNode;
}) {
  return (
    <div className="stride-season-switch">
      <Styles href={styles} />
      <Slab
        views
        label={label}
        options={options}
        value={value}
        onChange={onChange}
      />
      <div className="stride-season-switch__row">
        {line}
        {action && <div className="stride-season-switch__action">{action}</div>}
      </div>
    </div>
  );
}
