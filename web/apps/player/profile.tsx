import { useParams } from "@tanstack/react-router";
import { lazy } from "react";
import { MY_PROFILE } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { useWorkspace } from "../../workspace";
import { PlayerPage } from "./app";
import { PersonPage } from "./person";
import { SeasonPage } from "./season";

const PersonalProfile = lazy(async () => ({
  default: (await import("../../staff-profile")).PlayerProfile,
}));

export function ProfilePage() {
  const teamOn = moduleOn(useWorkspace(), "team");
  const { personId } = useParams({ strict: false }) as { personId?: string };
  if (!teamOn)
    return (
      <PlayerPage title={MY_PROFILE} kind="own" className="app-content">
        <PersonalProfile selfOnly memberApp />
      </PlayerPage>
    );
  return personId ? <PersonPage id={personId} /> : <SeasonPage />;
}
