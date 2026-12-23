import { Pending } from "../../../ui";
import { AppPreferences } from "../../device/app-preferences";
import { CreditsRow, useCreditsKnown } from "../../hone/credits";
import { RulebookLink } from "../../rulebook-link";
import { SettingsLayout } from "../../settings-layout";
import type { ViewProps } from "../gameday";

export const title = "Settings";

export default function Settings({ today, team, guild }: ViewProps) {
  const coached = team.coaching !== false;
  // The way to the credits stands above the account: both are drawn at once.
  const known = useCreditsKnown(
    { surface: "gameday", guild },
    coached ? [team] : [],
  );
  if (!known) return <Pending page />;
  return (
    <SettingsLayout tools={<RulebookLink team={team.id} />}>
      <AppPreferences app="gameday" canPlanTrips={today.canPlanTrips}>
        {coached && (
          <CreditsRow surface="gameday" teams={[team]} guild={guild} />
        )}
      </AppPreferences>
    </SettingsLayout>
  );
}
