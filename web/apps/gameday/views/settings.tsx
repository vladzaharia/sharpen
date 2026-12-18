import { AppPreferences } from "../../device/app-preferences";
import { SettingsHeading } from "../../shell";
import type { ViewProps } from "../gameday";

export const title = "Settings";

export default function Settings({ today }: ViewProps) {
  return (
    <>
      <SettingsHeading />
      <AppPreferences app="gameday" canPlanTrips={today.canPlanTrips} />
    </>
  );
}
