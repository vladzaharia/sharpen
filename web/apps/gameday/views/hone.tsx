import { levelOf, trainingName } from "../../../../src/shell/level";
import { Hone } from "../../hone";
import type { ViewProps } from "../gameday";
export const title = "Hone";
export default function TeamHone({ guild, team }: ViewProps) {
  const level = levelOf(team);
  return (
    <Hone
      team={team.id}
      guild={guild}
      staff
      name={level && trainingName(level)}
      color={team.color || undefined}
      logo={team.logo}
    />
  );
}
