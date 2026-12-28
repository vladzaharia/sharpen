import {
  EXEMPT,
  gamesForPlayoffs,
  SHORT_FOR_PLAYOFFS,
} from "../../../src/copy";
import { Styles } from "../../shell/styles";
import { Badge } from "../../ui";
import styles from "./contact.css?url";
import type { Person } from "./ops";

/** The playoff minimum in a player's sheet: the games still missing, "Exempt" when exempt, nothing once met. */
export function PlayoffLine({ playoff }: { playoff: Person["playoff"] }) {
  if (!playoff) return null;
  return (
    <p className="game-line rally-contact__playoff">
      <Styles href={styles} />
      {playoff === "exempt" ? (
        <>
          <span>{SHORT_FOR_PLAYOFFS}</span>
          <Badge tone="neutral">{EXEMPT}</Badge>
        </>
      ) : (
        <strong>{gamesForPlayoffs(playoff.minimum - playoff.games)}</strong>
      )}
    </p>
  );
}
