import { AppPreferences } from "../../device/app-preferences";
import { SettingsLayout } from "../../settings-layout";
import type { ViewProps } from "../gameday";

export const title = "Settings";

export default function Settings({ today }: ViewProps) {
  return (
    <SettingsLayout>
      <AppPreferences app="gameday" canPlanTrips={today.canPlanTrips} />
    </SettingsLayout>
  );
}
