import { EXEMPT, gamesOfMinimum, SHORT_FOR_PLAYOFFS } from "../../../src/copy";
import { Styles } from "../../shell/styles";
import { Badge } from "../../ui";
import styles from "./contact.css?url";
import type { Person } from "./ops";

/** The playoff minimum in a player's sheet: the games counted while short of it, "Exempt" when exempt, nothing once met. */
export function PlayoffLine({ playoff }: { playoff: Person["playoff"] }) {
  if (!playoff) return null;
  return (
    <p className="game-line rally-contact__playoff">
      <Styles href={styles} />
      <span>{SHORT_FOR_PLAYOFFS}</span>
      {playoff === "exempt" ? (
        <Badge tone="neutral">{EXEMPT}</Badge>
      ) : (
        <strong>{gamesOfMinimum(playoff.games, playoff.minimum)}</strong>
      )}
    </p>
  );
}
