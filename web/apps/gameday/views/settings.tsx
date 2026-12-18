import { AppPreferences } from "../../device/app-preferences";
import { SettingsHeading } from "../../shell";

export const title = "Settings";

export default function Settings() {
  return (
    <>
      <SettingsHeading />
      <AppPreferences app="gameday" />
    </>
  );
}
