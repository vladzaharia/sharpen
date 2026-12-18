import { Hone } from "../../hone";
import type { ViewProps } from "../gameday";
export const title = "Hone";
export default function TeamHone({ guild, team }: ViewProps) {
  return <Hone team={team.id} guild={guild} staff />;
}
