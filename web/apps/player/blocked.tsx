import { BLOCKED_PEOPLE } from "../../../src/copy";
import { BlockedPeople, useBlockedCount } from "../../shell/account/block";
import { useWorkspace } from "../../workspace";
import { PlayerPage } from "./app";

export function BlockedPage() {
  const { guild } = useWorkspace();
  return (
    <PlayerPage
      title={BLOCKED_PEOPLE}
      sign="blocked"
      paint="steel"
      wide
      fact={useBlockedCount(guild)}
    >
      <BlockedPeople key={guild} guild={guild} />
    </PlayerPage>
  );
}
