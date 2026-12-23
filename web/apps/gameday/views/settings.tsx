import { AppPreferences } from "../../device/app-preferences";
import { CreditsRow } from "../../hone/credits";
import { RulebookLink } from "../../rulebook-link";
import { SettingsLayout } from "../../settings-layout";
import type { ViewProps } from "../gameday";

export const title = "Settings";

export default function Settings({ today, team, guild }: ViewProps) {
  return (
    <SettingsLayout tools={<RulebookLink team={team.id} />}>
      <AppPreferences app="gameday" canPlanTrips={today.canPlanTrips}>
        {team.coaching !== false && (
          <CreditsRow surface="gameday" teams={[team]} guild={guild} />
        )}
      </AppPreferences>
    </SettingsLayout>
  );
}
