import { lazy } from "react";
import { MY_PROFILE } from "../../../src/copy";
import { moduleOn } from "../../../src/core/module-registry";
import { useWorkspace } from "../../workspace";
import { PlayerPage } from "./app";
import { MyProfile } from "./profile-sheet";

/** Without the team module there is no roster: the person's Sharpen profile is the page. */
const PersonalProfile = lazy(async () => ({
  default: (await import("../../staff-profile")).PlayerProfile,
}));

export function MePage() {
  const teamOn = moduleOn(useWorkspace(), "team");
  return (
    <PlayerPage title={MY_PROFILE} kind="own" className="app-content">
      {teamOn ? <MyProfile season /> : <PersonalProfile selfOnly memberApp />}
    </PlayerPage>
  );
}
