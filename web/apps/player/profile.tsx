import { useParams } from "@tanstack/react-router";
import { moduleOn } from "../../../src/core/module-registry";
import { playerPaths } from "../../routes";
import { useWorkspace, WorkspaceRedirect } from "../../workspace";
import { PersonPage } from "./person";
import { SeasonPage } from "./season";

export function ProfilePage() {
  const teamOn = moduleOn(useWorkspace(), "team");
  const { personId } = useParams({ strict: false }) as { personId?: string };
  const { guild } = useWorkspace();
  // Without the team module there is no season, only My profile.
  if (!teamOn) return <WorkspaceRedirect guild={guild} to={playerPaths.me} />;
  return personId ? <PersonPage id={personId} /> : <SeasonPage />;
}
