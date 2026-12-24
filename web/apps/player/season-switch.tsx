import type { ReactNode } from "react";
import { Slab } from "../../../packages/ui/src/slab";
import { Styles } from "../../shell/styles";
import styles from "./season-switch.css?url";

export type SeasonView = "upcoming" | "me" | "results" | "leaders" | "team";
export const VIEWS: { value: SeasonView; label: string }[] = [
  { value: "upcoming", label: "Upcoming" },
  { value: "me", label: "Me" },
  { value: "results", label: "Results" },
  { value: "leaders", label: "Leaders" },
  { value: "team", label: "Team" },
];

/** The five views of the season, and the line under them: the same size in the same place. */
export function SeasonSwitch({
  label,
  view,
  onChange,
  line,
  action,
}: {
  label: string;
  view: SeasonView;
  onChange: (next: SeasonView) => void;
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
        options={VIEWS}
        value={view}
        onChange={onChange}
      />
      <div className="stride-season-switch__row">
        {line}
        {action && <div className="stride-season-switch__action">{action}</div>}
      </div>
    </div>
  );
}
