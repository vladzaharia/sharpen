import { ArrowLeft } from "lucide-react";
import { BLOCKED_PEOPLE } from "../../../src/copy";
import { BlockedPeople, useBlockedCount } from "../../shell/account/block";
import { type SideProps, useSide } from "../../shell/area";
import { Task } from "../../shell/side";
import { Button } from "../../ui";
import { useWorkspace } from "../../workspace";
import styles from "./settings.css?url";
import { useReturnFocus } from "./side-return";
import { useSidePage } from "./sides";

/** The old address: the same list, beside the first page. */
export function BlockedPage() {
  return useSidePage((search) => ({ ...search, side: "blocked" }));
}

export function BlockedSide({ onClose }: SideProps) {
  const { guild } = useWorkspace();
  const side = useSide();
  useReturnFocus();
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
        <Button
          className="stride-settings__back"
          onClick={() => side.replace("settings")}
        >
          <ArrowLeft aria-hidden />
          Settings
        </Button>
        <BlockedPeople key={guild} guild={guild} />
      </div>
    </Task>
  );
}
