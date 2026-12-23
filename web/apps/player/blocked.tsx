import { BLOCKED_PEOPLE } from "../../../src/copy";
import { BlockedPeople, useBlockedCount } from "../../shell/account/block";
import type { SideProps } from "../../shell/area";
import { Task } from "../../shell/side";
import { useWorkspace } from "../../workspace";
import styles from "./settings.css?url";
import { useSidePage } from "./sides";

/** The old address: the same list, beside the first page. */
export function BlockedPage() {
  return useSidePage((search) => ({ ...search, side: "blocked" }));
}

export function BlockedSide({ onClose }: SideProps) {
  const { guild } = useWorkspace();
  return (
    <Task
      title={BLOCKED_PEOPLE}
      paint="steel"
      className="stride-settings__sheet"
      fact={useBlockedCount(guild)}
      onClose={onClose}
    >
      <link rel="stylesheet" href={styles} precedence="player" />
      <div className="stride-settings" data-volume="calm">
        <BlockedPeople key={guild} guild={guild} />
      </div>
    </Task>
  );
}
